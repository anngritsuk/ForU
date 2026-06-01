// =====================================================================
// Middleware авторизации.
//
// Что делает:
//   1. Парсит заголовок Cookie из запроса (без пакета cookie-parser).
//   2. Достаёт JWT из cookie с именем `token` (access-токен, 15 мин).
//   3. Проверяет подпись и срок действия через services/jwt.verifyToken.
//   4. Проверяет, что серверная Session, на которую ссылается claim `sid`,
//      ещё существует. Если её удалили (logout, смена пароля, удаление
//      аккаунта) — токен невалиден, даже если по подписи и exp ещё ок.
//      Это и есть серверный отзыв токенов: logout мгновенно вырубает
//      доступ, не дожидаясь exp.
//   5. Throttled-обновление lastSeenAt сессии (раз в 60 сек) — для UI
//      «активные сессии» в будущем.
//   6. Если всё ок — кладёт ObjectId пользователя и sid в req.user и
//      req.sessionId, пропускает дальше.
//   7. Если что-то не так — возвращает 401 без подробностей (security
//      best practice; фронт-клиент на 401 тихо дёрнет /auth/refresh).
//
// Использование:
//   import { requireAuth } from './middleware/auth.js';
//   app.use('/sources', requireAuth, sourcesRoutes);
//
// Альтернативный вариант — навешивать middleware внутри router'а.
// Мы выбрали навеску на уровне `app.use(...)` в index.ts — так в одном
// месте видно, какие группы маршрутов защищены, а какие открыты.
// =====================================================================

import type { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { verifyToken } from '../services/jwt.js';
import { findSessionById, touchSession } from '../services/session.js';

/**
 * Парсер заголовка Cookie — без зависимости от cookie-parser.
 *
 * Формат заголовка по RFC 6265: `key1=value1; key2=value2; ...`
 * Простая реализация: разделяем по `; `, потом каждую пару по первому `=`.
 *
 * Значения могут быть URL-encoded (например, токен с `+` или `=`).
 * decodeURIComponent на «обычных» JWT не вредит — там только base64url.
 */
function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const pair of header.split(';')) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      // Некорректный %XX — оставляем как есть.
      out[key] = value;
    }
  }
  return out;
}

/**
 * Расширяем тип Request: после requireAuth у нас гарантирован req.user
 * и req.sessionId. Без `@types/jsonwebtoken` мы не зависим ни от какой
 * внешней декларации.
 */
declare module 'express-serve-static-core' {
  interface Request {
    user?: {
      id: mongoose.Types.ObjectId;
    };
    /**
     * sid — id серверной Session, на которую ссылается JWT. Нужен в
     * /auth/logout (удалить конкретную сессию) и /auth/password
     * (исключить текущую сессию из revokeOtherSessions).
     */
    sessionId?: string;
  }
}

/**
 * Middleware: пропускает только запросы с валидным JWT + живой Session.
 * Кладёт ObjectId пользователя в req.user.id и sid в req.sessionId для
 * последующих хендлеров.
 *
 * async — потому что мы делаем round-trip в Mongo за документом Session.
 * Это +1 запрос на каждый защищённый endpoint, но альтернатива — JWT-
 * only с denylist — даёт ещё больший трафик (запрос denylist на каждый
 * вызов + рост коллекции отозванных jti'шек). Sessions компактнее:
 * O(активных пользователей), а не O(всех когда-либо отозванных).
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.token;
  if (!token) {
    return res.status(401).json({ error: 'Не авторизован' });
  }

  const payload = verifyToken(token);
  if (!payload) {
    // Подпись не сходится, exp истёк, или это старый токен без sid.
    // Фронт-клиент по 401 дёрнет /auth/refresh — если refresh жив,
    // получит новый access и повторит запрос.
    return res.status(401).json({ error: 'Сессия истекла или токен невалиден' });
  }

  if (!mongoose.isValidObjectId(payload.sub)) {
    return res.status(401).json({ error: 'Токен указывает на несуществующего пользователя' });
  }

  // Проверяем, что серверная сессия ещё жива. Это ключ к мгновенному
  // отзыву: даже если access JWT по подписи и exp ок, отсутствующая
  // сессия означает «logout/удаление аккаунта/смена пароля произошли,
  // токен больше не доверенный».
  try {
    const session = await findSessionById(payload.sid);
    if (!session) {
      return res.status(401).json({ error: 'Сессия отозвана' });
    }
    // Доп. защита от мисматча: sub в JWT должен совпадать с userId
    // сессии. Один и тот же sid не должен внезапно «переехать» к
    // другому пользователю — это говорило бы о баге или о подмене.
    if (session.userId.toString() !== payload.sub) {
      return res.status(401).json({ error: 'Сессия не соответствует пользователю' });
    }

    // Throttled-обновление lastSeenAt. Не ждём — пускай идёт в фоне,
    // ошибка тут не должна валить запрос. Если Mongo на 1 мс недоступен,
    // /feed не должен из-за этого 500-ть.
    touchSession(payload.sid).catch((err) => {
      console.error('[requireAuth] touchSession failed:', err);
    });
  } catch (err) {
    console.error('[requireAuth] session lookup failed:', err);
    return res.status(500).json({ error: 'Ошибка проверки сессии' });
  }

  req.user = { id: new mongoose.Types.ObjectId(payload.sub) };
  req.sessionId = payload.sid;
  next();
}

/** Экспорт парсера cookie — пригодится, например, в /auth/refresh для чтения refresh-токена. */
export { parseCookies };
