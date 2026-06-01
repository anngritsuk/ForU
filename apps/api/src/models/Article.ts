// =====================================================================
// Модель Article — отдельный материал, выкачанный из источника.
//
// В Mongo это документ в коллекции `articles`. Создаётся при парсинге
// (ingestion.ts), используется при построении ленты (routes/feed.ts).
//
// Поле topics хранит распознанные темы статьи. На текущем этапе это
// просто теги из RSS; в полной реализации — результат классификации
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
   * Заполняется Python-сервисом при включении ML-обогащения.
   * Пока не используется — поле зарезервировано в схеме.
   */
  embedding?: number[];
  /**
   * Полный «читабельный» HTML статьи для Reading pane.
   *
   * Не заполняется при парсинге источника (для большинства материалов
   * лента отрисуется и без него — нужны только title + snippet, а полный
   * текст утяжелил бы коллекцию articles на порядок). Заполняется
   * лениво: при первом открытии статьи в Reading pane роут
   * `GET /articles/:id/content` дёргает ML `/extract` и кеширует
   * результат сюда. Последующие открытия — мгновенные.
   *
   * `select: false` исключает поле из обычных find'ов (лента, аналитика
   * и т.п. не должны его таскать) — нужно явно запрашивать через
   * `.select('+contentHtml')`.
   */
  contentHtml?: string;
  /** Когда был выполнен последний успешный extract. Для отладки и TTL. */
  contentFetchedAt?: Date;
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
    // Полный текст исключаем из обычных выборок — слишком тяжёлое поле.
    // Запрашивается явно через .select('+contentHtml') в роуте Reading pane.
    contentHtml: { type: String, select: false },
    contentFetchedAt: { type: Date },
  },
  { timestamps: true }
);

// Уникальность (sourceId, externalId) — не дублируем статьи при повторном парсинге.
ArticleSchema.index({ sourceId: 1, externalId: 1 }, { unique: true });

export const Article = mongoose.model<IArticle>('Article', ArticleSchema);
