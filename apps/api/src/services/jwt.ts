// =====================================================================
// JWT — выпуск и проверка access-токенов. HS256 (HMAC-SHA256), вручную.
//
// Почему вручную, а не через `jsonwebtoken`:
//   - npm-registry в этой среде блокирует пакет `jsonwebtoken`
//     (см. /apps/api/src/services/password.ts — та же история).
//   - Для дипломного проекта это даже плюс: на защите можно показать,
//     как JWT устроен изнутри, а не «вызвали библиотеку».
//
// Формат JWT:
//   header.payload.signature
//   header = base64url({ alg: 'HS256', typ: 'JWT' })
//   payload = base64url({ sub, sid, iat, exp })
//   signature = base64url(HMAC_SHA256(header + '.' + payload, secret))
//
// base64url = обычный base64, в котором `+` → `-`, `/` → `_`,
// и удалены завершающие `=`. Это «URL-safe» вариант, и именно его
// требует RFC 7515 для JWS.
//
// Секрет берётся из config.jwtSecret (env JWT_SECRET). В dev есть дефолт
// 'foru-dev-secret-change-me'; в продакшене обязателен реальный.
//
// Изменение по сравнению с прошлой версией:
//   До: один JWT на 30 дней без серверной части. Логаут стирал cookie у
//   клиента, но токен оставался валидным до exp — если его перехватили,
//   доступ держался до месяца.
//   После: access-токен короткоживущий (15 минут) + claim `sid` со
//   ссылкой на серверный документ Session. requireAuth кроме подписи
//   проверяет, существует ли сессия. POST /auth/logout удаляет Session —
//   токен мгновенно становится бесполезным, даже если до exp ещё 14 минут.
//   Долгоживущий refresh-токен (30 дней) выдаётся отдельно — см.
//   services/session.ts → createSession() и POST /auth/refresh.
// =====================================================================

import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

/**
 * Срок жизни access-токена — 15 минут.
 *
 * Раньше токен жил 30 дней. Сейчас:
 *   - При истечении фронт-клиент молча дёргает POST /auth/refresh и
 *     получает новый access. Пользователь ничего не замечает.
 *   - При компрометации access злоумышленник имеет максимум 15 минут
 *     активности — после этого без refresh-токена выписать новый он не
 *     сможет, а refresh лежит в другой HttpOnly cookie и в БД хешируется.
 *
 * 15 минут — компромисс: достаточно коротко, чтобы серверный отзыв
 * сессии (logout) проявлялся почти мгновенно (макс. задержка = время
 * до истечения текущего access); достаточно длинно, чтобы /auth/refresh
 * не дёргался на каждый клик.
 */
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/**
 * Срок жизни refresh-токена — 30 суток. Совпадает с прежним сроком
 * жизни JWT, чтобы пользователь по-прежнему мог не логиниться месяц.
 */
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Полезная нагрузка нашего JWT. `sub` — id пользователя; `sid` — id серверной Session. */
export interface JwtPayload {
  /** Subject — id пользователя в Mongo, в виде строки. */
  sub: string;
  /** Session id — ссылка на документ в коллекции `sessions`. */
  sid: string;
  /** Issued at — Unix-секунды. */
  iat: number;
  /** Expires — Unix-секунды. */
  exp: number;
}

/** Кодирование Buffer/string в base64url (URL-safe без `=`). */
function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf-8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/** Декодирование base64url обратно в Buffer. */
function base64UrlDecode(input: string): Buffer {
  // Восстанавливаем стандартный base64: меняем символы и добиваем «=» до длины,
  // кратной 4. Без этого Buffer.from(..., 'base64') иногда возвращает мусор.
  let s = input.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  return Buffer.from(s, 'base64');
}

/** Вычислить подпись для пары "header.payload". */
function sign(headerAndPayload: string, secret: string): string {
  return base64UrlEncode(createHmac('sha256', secret).update(headerAndPayload).digest());
}

/**
 * Выпустить access-JWT для пользователя в рамках конкретной сессии.
 *
 * @param userId    — id пользователя в Mongo (как строка)
 * @param sessionId — id серверного документа Session (как строка)
 * @returns подписанный JWT-токен на 15 минут
 */
export function issueAccessToken(userId: string, sessionId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: JwtPayload = {
    sub: userId,
    sid: sessionId,
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SECONDS,
  };

  const h = base64UrlEncode(JSON.stringify(header));
  const p = base64UrlEncode(JSON.stringify(payload));
  const s = sign(`${h}.${p}`, config.jwtSecret);
  return `${h}.${p}.${s}`;
}

/**
 * Проверить JWT-токен и вернуть payload, либо null, если токен невалиден
 * или истёк.
 *
 * Внутри:
 *   1. Разбираем на 3 части.
 *   2. Пересчитываем подпись и сравниваем побайтово (timingSafeEqual).
 *   3. Парсим payload и проверяем exp.
 *   4. Проверяем, что присутствуют sub и sid — токены старого формата
 *      (без sid) отвергаются: пользователь перелогинится один раз.
 *
 * Любая ошибка на любом шаге — возвращаем null (ничего не пробрасываем
 * наружу: middleware просто отдаст 401, не нагружая клиента деталями).
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;

    // 1. Пересчитываем подпись и сверяем.
    const expected = sign(`${h}.${p}`, config.jwtSecret);
    const a = Buffer.from(s);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return null;
    if (!timingSafeEqual(a, b)) return null;

    // 2. Парсим payload.
    const payload = JSON.parse(base64UrlDecode(p).toString('utf-8')) as Partial<JwtPayload>;

    // 3. Проверяем exp — токен мог истечь.
    if (typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;

    // 4. Без sub или sid токен невалиден для текущей схемы. Так мы
    //    отвергаем старые токены, выписанные до перехода на сессии —
    //    пользователь увидит 401 и перелогинится. Бессрочной валидности
    //    старого формата быть не должно: смысл перехода — именно
    //    серверный отзыв.
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;

    return payload as JwtPayload;
  } catch {
    // JSON.parse, Buffer.from могут бросить — это всё равно «невалидный токен».
    return null;
  }
}

/** Срок жизни access-токена в секундах — экспортируем для Set-Cookie Max-Age. */
export const ACCESS_TOKEN_TTL_SEC = ACCESS_TOKEN_TTL_SECONDS;
/** Срок жизни refresh-токена в секундах — для Set-Cookie Max-Age и Session.expiresAt. */
export const REFRESH_TOKEN_TTL_SEC = REFRESH_TOKEN_TTL_SECONDS;
