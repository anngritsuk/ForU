// =====================================================================
// Модель Article — отдельный материал, выкачанный из источника.
//
// В Mongo это документ в коллекции `articles`. Создаётся при парсинге
// (ingestion.ts), используется при построении ленты (routes/feed.ts).
//
// Поле topics хранит распознанные темы статьи. На предзащите это
// просто теги из RSS; после защиты — результат классификации
// эмбеддингами в Python-сервисе.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

export interface IArticle extends Document {
  /** Источник, из которого выкачана статья. */
  sourceId: mongoose.Types.ObjectId;
  /** Уникальный идентификатор статьи в источнике (GUID из RSS). */
  externalId: string;
  /** Заголовок. */
  title: string;
  /** Короткий сниппет — первый абзац описания. */
  snippet: string;
  /** Полный URL оригинала. */
  url: string;
  /** Когда статья была опубликована (по данным источника). */
  publishedAt: Date;
  /** Распознанные темы. */
  topics: string[];
  /** Расчётное время чтения в минутах (≈250 слов/мин). */
  readingTimeMin?: number;
  /**
   * Эмбеддинг статьи — вектор фиксированной размерности.
   * Будет заполняться Python-сервисом после защиты.
   * На предзащите остаётся пустым.
   */
  embedding?: number[];
  createdAt: Date;
  updatedAt: Date;
}

const ArticleSchema = new Schema<IArticle>(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true, index: true },
    externalId: { type: String, required: true },
    title: { type: String, required: true },
    snippet: { type: String, default: '' },
    url: { type: String, required: true },
    publishedAt: { type: Date, required: true, index: true },
    topics: { type: [String], default: [] },
    readingTimeMin: { type: Number },
    embedding: { type: [Number], default: undefined },
  },
  { timestamps: true }
);

// Уникальность (sourceId, externalId) — не дублируем статьи при повторном парсинге.
ArticleSchema.index({ sourceId: 1, externalId: 1 }, { unique: true });

export const Article = mongoose.model<IArticle>('Article', ArticleSchema);
