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

/**
 * Статус последней проверки источника.
 *  - `pending`  — только что добавлен, ещё не парсился
 *  - `updating` — прямо сейчас идёт refreshOneSource() (cron или ручной /refresh).
 *                 Выставляется в начале операции, чтобы при открытии SourcesPage
 *                 во время поллинга пользователь видел бейдж «обновляется».
 *  - `ok`       — последняя проверка прошла успешно
 *  - `error`    — последняя проверка упала (ML недоступен, RSS битый, и т.п.)
 */
export type SourceStatus = 'ok' | 'error' | 'pending' | 'updating';

/**
 * Категория источника — используется для фильтрации на SourcesPage.
 * Значения сознательно крупные: tech / science / culture / news / other.
 * При добавлении пользователем — выбирается вручную, default 'other'.
 * Для обратной совместимости со старыми документами без поля действует тот же default.
 */
export type SourceCategory = 'tech' | 'science' | 'culture' | 'news' | 'other';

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
  /** Категория источника — для фильтров на SourcesPage. */
  category: SourceCategory;
  /** Вес [0..1] — растёт от взаимодействий пользователя со статьями этого источника. */
  weight: number;
  /** Активен ли источник (пользователь может временно отключить, не удаляя). */
  active: boolean;
  /** Статус последней проверки. */
  status: SourceStatus;
  /** Время последней успешной загрузки. */
  lastFetchedAt?: Date;
  /**
   * Сортировочный ключ для drag-and-drop в SourcesPage.
   * Меньшее значение → выше в списке. По умолчанию `-Date.now()` —
   * только что созданный источник получает большое отрицательное число
   * и оказывается на самом верху (поверх уже отсортированных вручную).
   * При drag-and-drop POST /sources/reorder перезаписывает order у ВСЕХ
   * источников пользователя последовательными целыми (0, 1, 2, ...).
   */
  order: number;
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
    category: {
      type: String,
      enum: ['tech', 'science', 'culture', 'news', 'other'],
      default: 'other',
    },
    // Начальный вес 0.5 — нейтральный, пока у нас нет данных о поведении.
    weight: { type: Number, default: 0.5, min: 0, max: 1 },
    active: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ['ok', 'error', 'pending', 'updating'],
      default: 'pending',
    },
    lastFetchedAt: { type: Date },
    // Сортировочный ключ для drag-and-drop. Default — `-Date.now()`: новые
    // источники получают большое отрицательное число и оказываются на самом
    // верху, поверх уже отсортированных вручную (которые сидят на 0..N-1
    // после POST /sources/reorder). Тип Number — Mongo нативно сортирует
    // целые/дробные одинаково, а отрицательная шкала «новое наверху»
    // дешевле, чем переписывать у всех при каждом insert. Backfill для
    // старых документов без поля делает services/sourceMigration.ts.
    order: { type: Number, default: () => -Date.now() },
  },
  { timestamps: true } // автоматически добавляет createdAt и updatedAt
);

// Уникальность пары (userId, url) — один пользователь не добавит один и тот же фид дважды.
SourceSchema.index({ userId: 1, url: 1 }, { unique: true });

export const Source = mongoose.model<ISource>('Source', SourceSchema);
