// =====================================================================
// EmailChangeToken — одноразовый токен для подтверждения смены email.
//
// Flow (CLAUDE.md 6.8, таб «Аккаунт»):
//   1. Пользователь авторизован, вводит новый email в табе «Аккаунт» →
//      POST /auth/email/change-request { newEmail }. Бэк проверяет, что
//      этот email никем не занят, генерирует токен (64 hex, 32 байта
//      энтропии), пишет сюда документ { userId, newEmail, token,
//      expiresAt = now + 1h }. Письмо с ссылкой логируется через
//      console.log (та же email-заглушка, что в notifications.ts и
//      PasswordResetToken).
//   2. Пользователь открывает почту, переходит по /confirm-email?token=...
//      ConfirmEmailPage сразу шлёт POST /auth/email/confirm { token }.
//   3. Бэк проверяет токен на существование и срок, повторно проверяет,
//      что newEmail всё ещё свободен (с момента запроса кто-то мог
//      успеть зарегистрироваться), обновляет User.email, стирает все
//      токены этого пользователя.
//
// Безопасность:
//   - Токен — cryptographic random длиной 64 hex. Brute-force невыполним.
//   - TTL 1 час — компромисс «успей дойти до письма» vs «не висит вечно».
//   - Mongo TTL-индекс автоматически удаляет истёкшие документы
//     (expireAfterSeconds: 0 на expiresAt). Cron не нужен.
//   - Поле `token` — уникальный индекс. Защита даже от астрономически
//     маловероятной коллизии.
//   - newEmail хранится отдельно от token и в нижнем регистре — чтобы
//     повторная проверка «не занят ли» совпадала с уникальным индексом
//     User.email.
//   - На подтверждении делаем ВТОРУЮ проверку занятости newEmail. Если
//     между запросом и подтверждением кто-то другой зарегистрировался с
//     этим адресом — отказ. Это закрывает race condition «два пользователя
//     одновременно запросили смену на один и тот же email».
//
// Отзыв старых токенов:
//   - При успешном confirm удаляем ВСЕ токены пользователя — старая
//     ссылка из почты не должна сработать повторно (даже на старый
//     адрес или на ещё не подтверждённый промежуточный).
//   - При новом change-request тоже удаляем все предыдущие токены того
//     же пользователя — иначе у него могло бы накопиться несколько
//     валидных ссылок на разные адреса.
//   - При удалении аккаунта (DELETE /auth/me) — токены тоже стираем
//     (TTL добил бы за час, но честнее без задержки).
//   - При forgot-password reset (POST /auth/password/reset) — стираем
//     тоже: смена пароля по почте означает, что атакующий мог иметь
//     доступ к старому ящику, любые «висящие» change-requests от его
//     имени надо погасить.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

export interface IEmailChangeToken extends Document {
  userId: mongoose.Types.ObjectId;
  /** Новый email, на который хотим переехать. Хранится в нижнем регистре. */
  newEmail: string;
  token: string;
  expiresAt: Date;
  createdAt: Date;
}

const EmailChangeTokenSchema = new Schema<IEmailChangeToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    newEmail: { type: String, required: true },
    token: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// TTL-индекс: Mongo сам удаляет документы, когда `expiresAt` в прошлом.
// expireAfterSeconds: 0 = «удалять сразу после момента expiresAt». Фоновый
// процесс Mongo проходит раз в 60 сек, поэтому фактическое удаление может
// задержаться до минуты — для безопасности это норма.
EmailChangeTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const EmailChangeToken = mongoose.model<IEmailChangeToken>(
  'EmailChangeToken',
  EmailChangeTokenSchema
);
