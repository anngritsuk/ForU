// =====================================================================
// Модель TopicWeight — вес отдельной темы для конкретного пользователя.
//
// В отличие от Source.weight (вес источника), это вес ТЕМЫ —
// например, «машинное обучение» = 0.85 для Анны.
//
// Веса меняются по тем же правилам, что и веса источников
// (см. services/ranking.ts → updateWeights).
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

export interface ITopicWeight extends Document {
  userId: mongoose.Types.ObjectId;
  /** Название темы — нормализованная строка («машинное обучение», не «МО»). */
  topic: string;
  /** Вес [0..1]. */
  weight: number;
  /** Была ли тема выбрана пользователем явно при регистрации. */
  explicit: boolean;
  /**
   * «Тихая» (заглушённая) тема: пользователь удалил её из профиля интересов
   * через крестик в InterestsPage. Soft-delete вместо физического удаления,
   * чтобы автомат в applyDelta() не возвращал её обратно при следующем
   * click/save/read по статье с этой темой.
   *
   * Восстановление: пока не реализовано, но при «расширении интересов»
   * через POST /interests/explicit мы сбрасываем muted в false — так что
   * пользователь может «вернуть» тему, повторно её выбрав.
   */
  muted: boolean;
  updatedAt: Date;
}

const TopicWeightSchema = new Schema<ITopicWeight>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    topic: { type: String, required: true },
    weight: { type: Number, default: 0.5, min: 0, max: 1 },
    explicit: { type: Boolean, default: false },
    muted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Одна тема существует ровно одна для каждого пользователя.
TopicWeightSchema.index({ userId: 1, topic: 1 }, { unique: true });

export const TopicWeight = mongoose.model<ITopicWeight>('TopicWeight', TopicWeightSchema);
