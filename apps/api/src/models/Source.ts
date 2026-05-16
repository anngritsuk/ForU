// =====================================================================
// Модель Source — источник информации (RSS-фид, Reddit-сабреддит и т.п.)
//
// В Mongo это документ в коллекции `sources`. Принадлежит пользователю
// (поле userId). Содержит URL, тип, и поведенческий вес от 0 до 1.
//
// Вес обновляется на основе кликов и сохранений пользователя,
// и используется в формуле ранжирования (services/ranking.ts).
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

/** Тип источника — определяет, какой парсер вызывается в Python-сервисе. */
export type SourceKind = 'rss' | 'reddit' | 'mastodon' | 'telegram';

/** Статус последней проверки источника. */
export type SourceStatus = 'ok' | 'error' | 'pending';

/** TypeScript-интерфейс документа Source. */
export interface ISource extends Document {
  /** Пользователь, добавивший источник. */
  userId: mongoose.Types.ObjectId;
  /** Человекочитаемое имя — «Habr · Лучшее», «r/MachineLearning». */
  name: string;
  /** URL фида или страницы. */
  url: string;
  /** Тип источника — определяет парсер. */
  kind: SourceKind;
  /** Вес [0..1] — растёт от взаимодействий пользователя со статьями этого источника. */
  weight: number;
  /** Активен ли источник (пользователь может временно отключить, не удаляя). */
  active: boolean;
  /** Статус последней проверки. */
  status: SourceStatus;
  /** Время последней успешной загрузки. */
  lastFetchedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SourceSchema = new Schema<ISource>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true },
    url: { type: String, required: true },
    kind: {
      type: String,
      enum: ['rss', 'reddit', 'mastodon', 'telegram'],
      default: 'rss',
    },
    // Начальный вес 0.5 — нейтральный, пока у нас нет данных о поведении.
    weight: { type: Number, default: 0.5, min: 0, max: 1 },
    active: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ['ok', 'error', 'pending'],
      default: 'pending',
    },
    lastFetchedAt: { type: Date },
  },
  { timestamps: true } // автоматически добавляет createdAt и updatedAt
);

// Уникальность пары (userId, url) — один пользователь не добавит один и тот же фид дважды.
SourceSchema.index({ userId: 1, url: 1 }, { unique: true });

export const Source = mongoose.model<ISource>('Source', SourceSchema);
