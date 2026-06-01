// =====================================================================
// Модель Session — серверная запись об активной сессии пользователя.
//
// Зачем нужна:
//   Раньше JWT жил сам по себе, 30 дней. POST /auth/logout стирал cookie
//   у клиента, но сам токен оставался валидным до exp — если кто-то
//   успел перехватить заголовок Cookie до выхода, он мог пользоваться
//   аккаунтом до месяца. Это и есть TBD «refresh-token-flow и серверный
//   отзыв токенов» из CLAUDE.md §7.
//
//   Решение: каждый успешный login/register создаёт документ Session,
//   и в JWT-payload кладётся ссылка `sid` на этот документ. Middleware
//   requireAuth кроме подписи проверяет, существует ли соответствующая
//   запись в коллекции. Logout — удаляет запись. Токен мгновенно
//   становится бесполезным, даже если до exp ещё 14 минут.
//
// Архитектура двух токенов:
//   - access token (JWT, 15 минут, cookie `token`) — на каждый запрос.
//   - refresh token (opaque hex, 30 дней, cookie `refresh_token`) — только
//     для POST /auth/refresh. Хранится не сам, а sha256-хеш, чтобы при
//     утечке снапшота БД нельзя было выписать себе свежий access.
//
// Поля документа:
//   _id              — sid, строковый случайный id (24 hex). Используется
//                      в JWT-payload как `sid`. Строка, а не ObjectId —
//                      чтобы можно было ходить по нему вне Mongoose.
//   userId           — кому принадлежит сессия.
//   refreshTokenHash — sha256-hex от опакового refresh-токена. Уникальный
//                      индекс — два разных токена с одинаковым хешем
//                      невозможны (sha256 коллизия), но индекс защитит от
//                      теоретических багов в генераторе.
//   userAgent        — User-Agent из заголовка при создании. Для будущего
//                      UI «активные сессии» (CLAUDE.md 6.8). Пока чисто
//                      информативно.
//   ip               — IP-адрес при создании.
//   lastSeenAt       — последний раз, когда middleware видел эту сессию.
//                      Throttled — апдейт не чаще чем раз в 60 сек (см.
//                      services/session.ts → touchSession).
//   createdAt        — момент логина.
//   expiresAt        — createdAt + REFRESH_TTL. TTL-индекс автоматически
//                      удалит истёкшие документы — никакого cron'а.
//
// Почему отдельная коллекция, а не массив в User:
//   - Пользователь может иметь много сессий (десктоп + телефон + работа).
//   - $push/$pull по массиву сессий — большой документ, лишний трафик.
//   - TTL-индекс работает только по полям документа, не по массиву.
//   - В будущем для «активных сессий» удобнее findByUserId + sort.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

/**
 * TypeScript-интерфейс документа Session.
 * Document<string> — переопределяем тип _id с дефолтного ObjectId на
 * string, потому что sid у нас — случайный hex, а не ObjectId.
 */
export interface ISession extends Document<string> {
  _id: string;
  /** Кому принадлежит сессия. */
  userId: mongoose.Types.ObjectId;
  /** sha256-hex от refresh-токена. Сам токен в БД не лежит. */
  refreshTokenHash: string;
  /** User-Agent при создании сессии. Информативно, для будущего UI «активные сессии». */
  userAgent: string;
  /** IP при создании. Информативно. */
  ip: string;
  /** Когда сессию видели последний раз (throttled до 60 сек). */
  lastSeenAt: Date;
  /** Когда сессия истечёт. TTL-индекс автоматически удалит документ. */
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SessionSchema = new Schema<ISession>(
  {
    // _id — строка, а не ObjectId. Так удобнее передавать sid в JWT
    // (string-claim) и сравнивать без преобразований.
    _id: { type: String, required: true },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      // Индекс нужен для будущего эндпоинта «активные сессии» (выборка
      // всех сессий пользователя) и для каскадного отзыва при смене
      // пароля / удалении аккаунта.
      index: true,
    },
    refreshTokenHash: {
      type: String,
      required: true,
      // Уникальность — теоретически избыточная (sha256 коллизия невозможна
      // в обозримое время), но защищает от багов в генераторе. Запросы
      // в /auth/refresh идут по этому полю — индекс ускоряет.
      unique: true,
    },
    userAgent: { type: String, default: '' },
    ip: { type: String, default: '' },
    lastSeenAt: { type: Date, default: () => new Date() },
    expiresAt: {
      type: Date,
      required: true,
      // TTL-индекс: Mongo сам удалит документ, когда expiresAt < now.
      // expireAfterSeconds: 0 — это маркер «удалять, когда поле в прошлом»,
      // не «удалить через 0 секунд после expiresAt».
      index: { expireAfterSeconds: 0 },
    },
  },
  { timestamps: true, _id: false }
);

export const Session = mongoose.model<ISession>('Session', SessionSchema);
