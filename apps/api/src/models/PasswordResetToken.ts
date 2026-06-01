// =====================================================================
// PasswordResetToken — одноразовый токен для восстановления пароля.
//
// Flow (CLAUDE.md 6.2):
//   1. POST /auth/password/forgot { email } — генерируем токен (64 hex-символа,
//      32 байта энтропии из crypto.randomBytes), пишем сюда документ
//      { userId, token, expiresAt = now + 1h }. На фронт ссылку отдаём
//      через email-заглушку (console.log на бэке).
//   2. Пользователь переходит по /reset-password?token=... — фронт сразу
//      шлёт POST /auth/password/reset { token, newPassword }.
//   3. Бэк проверяет, что токен существует, не истёк и не использован
//      (удаление документа после успешной смены — он одноразовый).
//
// Безопасность:
//   - Токен — cryptographic random, длина 64 hex (32 байта энтропии).
//     Brute-force невыполним даже без rate-limit'а.
//   - TTL 1 час — компромисс «успей дойти до письма» vs «не висит вечно».
//   - Mongo TTL-индекс автоматически удаляет истёкшие документы
//     (expireAfterSeconds: 0 + поле expiresAt). Бэку не нужен отдельный
//     cron для cleanup.
//   - Поле `token` — уникальный индекс. Коллизия 64-hex случайных строк
//     астрономически маловероятна, но индекс защитит даже в этом случае.
//   - userId хранится отдельно от token — на случай атаки «угадал email,
//     запросил восстановление, перехватил письмо»: токен сам по себе
//     не раскрывает, для кого он.
//
// Отзыв старых токенов:
//   - При успешном reset удаляем ВСЕ токены пользователя — чтобы старая
//     ссылка из почты не сработала повторно.
//   - При новом forgot-запросе тоже удаляем все предыдущие токены того же
//     пользователя — иначе у пользователя могло бы накопиться 10 валидных
//     ссылок в почте, что снижает безопасность.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

export interface IPasswordResetToken extends Document {
  userId: mongoose.Types.ObjectId;
  token: string;
  expiresAt: Date;
  createdAt: Date;
}

const PasswordResetTokenSchema = new Schema<IPasswordResetToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    token: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// TTL-индекс: Mongo сам удаляет документы, когда `expiresAt` в прошлом.
// expireAfterSeconds: 0 = «удалять сразу после момента expiresAt». Фоновый
// процесс Mongo проходит раз в 60 сек, так что фактически удаление с
// задержкой до минуты — для безопасности это норма.
PasswordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PasswordResetToken = mongoose.model<IPasswordResetToken>(
  'PasswordResetToken',
  PasswordResetTokenSchema
);
