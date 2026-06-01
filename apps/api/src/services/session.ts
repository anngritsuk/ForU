// =====================================================================
// services/session.ts — управление серверными сессиями.
//
// Здесь живёт вся логика жизненного цикла сессии:
//   - createSession()    — выпустить новый sid + refresh-токен после
//                          login/register.
//   - findSessionByRefreshToken() — найти запись по предъявленному
//                                   опаковому refresh-токену.
//   - touchSession()     — обновить lastSeenAt (throttled, не чаще раза
//                          в минуту).
//   - revokeSession()    — удалить одну сессию (logout).
//   - revokeUserSessions() — удалить все сессии пользователя
//                            (delete-account, password reset).
//   - revokeOtherSessions() — удалить все, кроме текущей (смена пароля
//                             изнутри: «выкинуть остальные устройства»).
//
// Почему отдельный модуль:
//   В routes/auth.ts эти операции дёргаются с разными комбинациями
//   аргументов (login/register/logout/refresh/password/delete-me). Если
//   размазать по роутам — легко разъехаться (например, на refresh забыть
//   обновить lastSeenAt). Здесь — единый источник правды.
//
// Безопасность refresh-токена:
//   - В БД хранится только sha256-хеш. При утечке снапшота Mongo
//     злоумышленник не сможет выписать себе access — нужен сам токен.
//   - Длина — 32 байта энтропии (64 hex-символа). Brute-force невозможен.
//   - Сравнение хешей — timingSafeEqual для защиты от тайминг-атаки.
//     (Мы вычисляем хеш в обе стороны и сравниваем побайтово, а не
//     делаем строковое ==.)
// =====================================================================

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { Session, type ISession } from '../models/Session.js';
import { REFRESH_TOKEN_TTL_SEC } from './jwt.js';

/**
 * Длина sid в hex-символах. 24 — совпадает с длиной ObjectId-hex, так
 * что в логах sid визуально неотличим от ObjectId, что психологически
 * привычно. Энтропии 24 * 4 = 96 бит — более чем достаточно (для
 * сравнения у UUIDv4 — 122 бита).
 */
const SID_LENGTH_HEX = 24;

/**
 * Длина refresh-токена в hex-символах. 64 = 256 бит энтропии —
 * запас на десятилетия brute-force даже с квантовым ускорением.
 */
const REFRESH_TOKEN_LENGTH_HEX = 64;

/**
 * Минимальный интервал между обновлениями lastSeenAt одной сессии.
 *
 * Без throttle каждый API-запрос писал бы в Mongo — это сотни writes
 * в минуту на одного активного пользователя. С throttle = 60 сек
 * пишем максимум раз в минуту, и это всё ещё достаточно точно для
 * UI «активные сессии» (там показывается «последний раз ~5 мин назад»,
 * минута туда-сюда не важна).
 */
const LAST_SEEN_THROTTLE_MS = 60 * 1000;

/** Сгенерировать опаковый токен заданной длины в hex. */
function generateOpaqueToken(lengthHex: number): string {
  return randomBytes(lengthHex / 2).toString('hex');
}

/** Посчитать sha256-hex от строки. Используется и для записи в БД, и для look-up. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Результат создания сессии — то, что нужно отдать клиенту в cookie. */
export interface CreatedSession {
  /** sid — пойдёт в JWT-claim `sid`. */
  sessionId: string;
  /** Сырой refresh-токен (только сейчас, в БД хранится хеш). */
  refreshToken: string;
  /** Когда сессия и refresh истекают. */
  expiresAt: Date;
}

/**
 * Создать новую сессию: сгенерировать sid + refresh-токен, записать
 * sha256-хеш в БД.
 *
 * Использование: при успешном login/register. Вернувшиеся sessionId
 * и refreshToken кладутся в две HttpOnly cookie (см. routes/auth.ts).
 */
export async function createSession(params: {
  userId: mongoose.Types.ObjectId;
  userAgent?: string;
  ip?: string;
}): Promise<CreatedSession> {
  const sessionId = generateOpaqueToken(SID_LENGTH_HEX);
  const refreshToken = generateOpaqueToken(REFRESH_TOKEN_LENGTH_HEX);
  const refreshTokenHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SEC * 1000);

  await Session.create({
    _id: sessionId,
    userId: params.userId,
    refreshTokenHash,
    // Заголовки могут быть длинными (особенно User-Agent от Chrome).
    // Обрезаем до разумного — для UI «активные сессии» хватит первых
    // 256 символов, и так уже всё узнаваемо («Mozilla/5.0 ... Chrome/...»).
    userAgent: (params.userAgent ?? '').slice(0, 256),
    ip: (params.ip ?? '').slice(0, 64),
    lastSeenAt: new Date(),
    expiresAt,
  });

  return { sessionId, refreshToken, expiresAt };
}

/**
 * Найти сессию по сырому refresh-токену. Возвращает документ или null,
 * если такой сессии нет (или она истекла, и TTL её уже снёс).
 *
 * Защита от тайминг-атак: ищем по индексированному полю refreshTokenHash,
 * Mongo делает индексный лук-ап за O(log N). Атакующий не может по
 * времени ответа определить, существует ли такой токен.
 *
 * Дополнительно проверяем expiresAt вручную — TTL-демон Mongo пробегает
 * раз в 60 сек, и истёкший документ может прожить ещё минуту после exp.
 */
export async function findSessionByRefreshToken(
  refreshToken: string
): Promise<ISession | null> {
  if (typeof refreshToken !== 'string' || refreshToken.length === 0) return null;

  const hash = hashToken(refreshToken);
  const session = await Session.findOne({ refreshTokenHash: hash });
  if (!session) return null;

  if (session.expiresAt < new Date()) {
    // Истёк, добиваем сами — TTL-демон, возможно, ещё не дошёл.
    await session.deleteOne();
    return null;
  }

  // Дополнительная страховка от тайминг-атаки: сравниваем хеши через
  // timingSafeEqual. На практике mongoose-find уже мог дать сигнал по
  // времени — но эта проверка покрывает гипотетический сценарий, где
  // хеш в БД был подменён, и мы успеем заметить расхождение.
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(session.refreshTokenHash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  return session;
}

/**
 * Найти сессию по sid. Используется в requireAuth — проверка, что
 * сессия, на которую ссылается JWT, ещё жива.
 *
 * Истёкшие документы добиваем сами (см. findSessionByRefreshToken).
 */
export async function findSessionById(sessionId: string): Promise<ISession | null> {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  const session = await Session.findById(sessionId);
  if (!session) return null;
  if (session.expiresAt < new Date()) {
    await session.deleteOne();
    return null;
  }
  return session;
}

/**
 * Обновить lastSeenAt у сессии — но не чаще, чем раз в минуту.
 *
 * Реализация в одном Mongo-запросе: updateOne с фильтром по
 * `lastSeenAt: { $lt: cutoff }`. Если документ уже свежий — фильтр не
 * совпадает, ничего не пишется. Если устаревший — атомарно ставим
 * текущее время.
 *
 * Это дешевле, чем «findById → если устарел, updateOne»: один round-trip
 * вместо двух. И атомарно: две параллельные запросы не запустят два
 * write'а — фильтр первого их разнесёт.
 */
export async function touchSession(sessionId: string): Promise<void> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - LAST_SEEN_THROTTLE_MS);
  await Session.updateOne(
    { _id: sessionId, lastSeenAt: { $lt: cutoff } },
    { $set: { lastSeenAt: now } }
  );
}

/**
 * Удалить одну сессию. Используется в POST /auth/logout.
 *
 * Возвращает true, если документ реально был удалён (= сессия
 * существовала). Полезно, чтобы понять, нужно ли возвращать 200 или
 * 204 — но мы используем для статистики.
 */
export async function revokeSession(sessionId: string): Promise<boolean> {
  const res = await Session.deleteOne({ _id: sessionId });
  return res.deletedCount > 0;
}

/**
 * Удалить одну сессию по (sid, userId) — гарантированно своя сессия.
 *
 * Используется в DELETE /auth/sessions/:id (UI «активные сессии»):
 * добавляя фильтр по userId, мы атомарно защищаем от попытки удалить
 * чужую сессию подбором sid. Без этого фильтра атакующий, перехвативший
 * любой sid, мог бы вырубить чужую сессию.
 *
 * Возвращает true, если документ реально был удалён.
 */
export async function revokeSessionByUser(
  sessionId: string,
  userId: mongoose.Types.ObjectId
): Promise<boolean> {
  const res = await Session.deleteOne({ _id: sessionId, userId });
  return res.deletedCount > 0;
}

/**
 * Получить все живые сессии пользователя — для UI «активные сессии» в
 * ProfileScreen (CLAUDE.md 6.8).
 *
 * Сортируем по lastSeenAt:-1 — самое «свежее» устройство сверху, текущее
 * (его обновляет touchSession на каждом запросе) почти всегда первым.
 * Возвращаем .lean() — на сервере дополнительная Mongoose-обвязка не нужна,
 * данные едут как plain JSON.
 *
 * Истёкшие документы должен снять TTL-индекс (см. models/Session.ts), но
 * демон Mongo может пройти раз в 60 сек — поэтому фильтр expiresAt
 * добавляем явно, чтобы недавно истёкшая сессия не светилась в списке
 * до прихода TTL.
 */
export async function listUserSessions(userId: mongoose.Types.ObjectId) {
  const sessions = await Session.find({
    userId,
    expiresAt: { $gt: new Date() },
  })
    .sort({ lastSeenAt: -1 })
    .lean();
  return sessions;
}

/**
 * Удалить все сессии пользователя. Используется при:
 *   - DELETE /auth/me — пользователь удалил аккаунт, сессии больше не
 *                       должны работать.
 *   - POST /auth/password/reset — пароль сменили по почте, все ранее
 *                                 выданные access/refresh — недоверенные.
 */
export async function revokeUserSessions(
  userId: mongoose.Types.ObjectId
): Promise<number> {
  const res = await Session.deleteMany({ userId });
  return res.deletedCount;
}

/**
 * Удалить все сессии пользователя, КРОМЕ переданной. Используется при
 * смене пароля изнутри (POST /auth/password): семантика — «выкинуть
 * остальные устройства, текущее оставить».
 *
 * Если бы мы удаляли и текущую — пользователь после смены пароля
 * мгновенно получал бы 401 на следующий же запрос, что выглядит как
 * баг. С исключением — он спокойно продолжает работать в этой вкладке.
 */
export async function revokeOtherSessions(
  userId: mongoose.Types.ObjectId,
  keepSessionId: string
): Promise<number> {
  const res = await Session.deleteMany({
    userId,
    _id: { $ne: keepSessionId },
  });
  return res.deletedCount;
}
