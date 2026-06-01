// =====================================================================
// 2FA challenge-токен — короткий JWT между «пароль принят» и «TOTP-код
// введён» в login-flow.
//
// Проблема, которую решает:
//   Если у пользователя включён 2FA, нельзя сразу после правильного
//   пароля создавать сессию (cookie с access JWT) — пользователь ещё не
//   подтвердил, что у него есть второй фактор. Но и информацию «пароль
//   правильный, ждём код» нужно как-то донести до /auth/2fa/verify, чтобы
//   тот не требовал пароль повторно.
//
//   Состояние «пароль принят, жду TOTP» — это короткоживущее in-flight
//   состояние. Серверной коллекции под него не делаем (overkill для
//   5-минутного окна): подписываем компактный JWT, держим у фронта в
//   памяти, фронт пришлёт его обратно в /auth/2fa/verify.
//
// Почему отдельный токен, а не access:
//   1. Access-JWT даёт доступ к /auth/me и всем защищённым ручкам.
//      Challenge-токен не должен — пользователь ещё не аутентифицирован
//      полностью. Заводим отдельный claim `typ: '2fa_challenge'` и в
//      requireAuth проверяем, что это access-токен (см. ниже).
//   2. TTL: 5 минут вместо 15 — challenge не должен висеть. За 5 минут
//      пользователь либо введёт код, либо начнёт login заново.
//
// Защита от подмены:
//   Подписываем тем же jwtSecret, но добавляем claim `typ`. verifyToken
//   в services/jwt.ts проверяет наличие `sub` и `sid` (которых у нас
//   нет — мы кладём только `sub` и `typ`) — поэтому challenge-токен не
//   пройдёт обычный requireAuth. И наоборот, verifyChallengeToken проверит
//   `typ === '2fa_challenge'` — обычный access-токен (без `typ`) не
//   подойдёт как challenge.
//
// Что НЕ кладём в challenge:
//   - Хеш пароля, открытый пароль. Если фронт перехватит challenge,
//     злоумышленник всё равно должен иметь второй фактор.
//   - sessionId. Сессия ещё не создана — создаём её только после
//     успешной проверки TOTP в /auth/2fa/verify.
// =====================================================================

import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

/** Срок жизни challenge-токена. 5 минут — пользователь должен успеть открыть приложение. */
const CHALLENGE_TTL_SECONDS = 5 * 60;
/** Маркер типа токена. Используется и в claim, и в проверке. */
const CHALLENGE_TYP = '2fa_challenge';

/** Payload challenge-токена — минимальный набор для верификации. */
export interface ChallengePayload {
  /** userId — кому принадлежит in-flight login. */
  sub: string;
  /** Маркер типа: '2fa_challenge'. Отличает от access-JWT. */
  typ: '2fa_challenge';
  /** Issued at, Unix-секунды. */
  iat: number;
  /** Expires, Unix-секунды. */
  exp: number;
}

// ─────────────────────────────────────────────────────────────────────
// base64url — копия из services/jwt.ts. Не вынесли в общий модуль
// специально: jwt.ts автономен, не зависит от других сервисов. Цена
// дублирования — 15 строк, читаемость каждого файла отдельно — важнее.
// ─────────────────────────────────────────────────────────────────────

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf-8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  let s = input.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  return Buffer.from(s, 'base64');
}

function sign(headerAndPayload: string, secret: string): string {
  return base64UrlEncode(createHmac('sha256', secret).update(headerAndPayload).digest());
}

/**
 * Выпустить challenge-токен на 5 минут.
 *
 * @param userId — id пользователя, чей пароль только что прошёл проверку
 */
export function issueChallengeToken(userId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: ChallengePayload = {
    sub: userId,
    typ: CHALLENGE_TYP,
    iat: now,
    exp: now + CHALLENGE_TTL_SECONDS,
  };
  const h = base64UrlEncode(JSON.stringify(header));
  const p = base64UrlEncode(JSON.stringify(payload));
  const s = sign(`${h}.${p}`, config.jwtSecret);
  return `${h}.${p}.${s}`;
}

/**
 * Проверить challenge-токен и вернуть payload. null — если токен
 * невалиден, истёк, подделан или это access-JWT не того типа.
 *
 * Та же сигнатурная защита, что в verifyToken (services/jwt.ts):
 *   - timingSafeEqual для подписи (постоянное время);
 *   - явная проверка exp;
 *   - явная проверка typ — это и есть «другой класс токена».
 */
export function verifyChallengeToken(token: string): ChallengePayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;

    const expected = sign(`${h}.${p}`, config.jwtSecret);
    const a = Buffer.from(s);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return null;
    if (!timingSafeEqual(a, b)) return null;

    const payload = JSON.parse(base64UrlDecode(p).toString('utf-8')) as Partial<ChallengePayload>;

    if (typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (typeof payload.sub !== 'string') return null;
    if (payload.typ !== CHALLENGE_TYP) return null;

    return payload as ChallengePayload;
  } catch {
    return null;
  }
}
