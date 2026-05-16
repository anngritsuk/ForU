// =====================================================================
// HTTP-клиент для общения с Python ML-сервисом (apps/ml).
//
// Python-сервис отвечает за:
//   1. Парсинг RSS / Reddit / Mastodon → структурированные статьи
//   2. (после защиты) Классификацию тем и эмбеддинги
//
// Node-API дёргает Python через HTTP, потому что:
//   - Можно отлаживать каждую часть независимо
//   - Можно перезапускать Python без перезапуска API
//   - Комиссии легко объяснить «трёхслойную архитектуру»
// =====================================================================

import { config } from '../config.js';

/** Структура одной выкачанной статьи — то, что отдаёт Python-парсер. */
export interface ParsedArticle {
  externalId: string;
  title: string;
  snippet: string;
  url: string;
  publishedAt: string; // ISO-строка
  topics: string[];
  readingTimeMin?: number;
}

/**
 * Парсит указанный URL через Python-сервис.
 *
 * @param url  — URL фида / страницы
 * @param kind — тип источника, определяет парсер на стороне Python
 * @returns массив распознанных статей
 */
export async function parseSource(
  url: string,
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram'
): Promise<ParsedArticle[]> {
  const response = await fetch(`${config.mlServiceUrl}/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, kind }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`ML /parse failed (${response.status}): ${text}`);
  }

  const data = (await response.json()) as { articles: ParsedArticle[] };
  return data.articles;
}
