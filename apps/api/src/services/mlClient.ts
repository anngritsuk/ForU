// =====================================================================
// HTTP-клиент для общения с Python ML-сервисом (apps/ml).
//
// Python-сервис отвечает за:
//   1. Парсинг RSS / Reddit / Mastodon → структурированные статьи
//   2. Расчёт эмбеддингов статей (sentence-transformers)
//
// Node-API дёргает Python через HTTP, потому что:
//   - Можно отлаживать каждую часть независимо
//   - Можно перезапускать Python без перезапуска API
//   - Комиссии легко объяснить «трёхслойную архитектуру»
// =====================================================================

import { config } from '../config.js';

/**
 * Таймауты для запросов к ML-сервису. У Node.js fetch (undici) по умолчанию
 * НЕТ таймаута — fetch ждёт ответа бесконечно. Если ML по любой причине
 * подвиснет (deadlock asyncio loop, потеря пакетов, OOM-стопор), API-процесс
 * без таймаута тоже встанет колом: пользовательский запрос остаётся открытым,
 * Express не отвечает, браузер ловит ERR_EMPTY_RESPONSE.
 *
 * Каждое значение подобрано с запасом под «нормальный худший случай»:
 *   - PARSE: парсер качает фид + считает эмбеддинги (батч до 30-50 статей).
 *   - EMBED: одиночный батч, без сети — но прогрев модели при первом обращении
 *            к sentence-transformers занимает ~15-25 секунд.
 *   - EXTRACT: trafilatura качает страницу с 20-секундным httpx-таймаутом
 *              на ML-стороне + парсинг 1-3с.
 *   - DISCOVER: httpx с 10-секундным таймаутом на ML-стороне + regex.
 *
 * Если ML действительно зависнет — fetch aborts с AbortError, в catch-блоках
 * это превращается в человекочитаемое 502 для фронта.
 */
const ML_TIMEOUT_MS = {
  parse: 90_000,
  embed: 60_000,
  extract: 30_000,
  discover: 15_000,
} as const;

/**
 * Обёртка над AbortSignal.timeout для совместимости со старыми Node-runtime'ами.
 * AbortSignal.timeout доступен с Node 17.3 — в нашем Docker-образе Node 20.
 */
function withTimeout(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

/** Структура одной выкачанной статьи — то, что отдаёт Python-парсер. */
export interface ParsedArticle {
  externalId: string;
  title: string;
  snippet: string;
  url: string;
  publishedAt: string; // ISO-строка
  topics: string[];
  readingTimeMin?: number;
  /**
   * Эмбеддинг статьи — вектор фиксированной размерности.
   * Может быть `null`, если у статьи нет текста для кодирования
   * или модель эмбеддингов временно недоступна. Это не ошибка —
   * формула ранжирования отрабатывает и без эмбеддинга, просто без
   * семантического boost'а.
   */
  embedding?: number[] | null;
}

/**
 * Парсит указанный URL через Python-сервис.
 *
 * @param url   — URL фида / страницы
 * @param kind  — тип источника, определяет парсер на стороне Python
 * @param embed — считать ли эмбеддинги (по умолчанию true)
 * @returns массив распознанных статей с опциональным `embedding`
 */
export async function parseSource(
  url: string,
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram',
  embed = true
): Promise<ParsedArticle[]> {
  let response: Response;
  try {
    response = await fetch(`${config.mlServiceUrl}/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, kind, embed }),
      signal: withTimeout(ML_TIMEOUT_MS.parse),
    });
  } catch (err) {
    // AbortError / TypeError (network) / etc — нормализуем в Error,
    // вызывающая сторона (pollAllSources, sources/:id/refresh) сама
    // решит, как пометить источник (обычно — status='error').
    throw new Error(
      `ML /parse недоступен или превысил таймаут: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`ML /parse failed (${response.status}): ${text}`);
  }

  const data = (await response.json()) as { articles: ParsedArticle[] };
  return data.articles;
}

/**
 * Запрашивает у Python-сервиса батчевый расчёт эмбеддингов.
 * Используется бэкфиллом (POST /admin/backfill-embeddings), чтобы
 * добавить эмбеддинги к статьям, которые были выкачаны до включения
 * ML-обогащения.
 *
 * @param items — массив `{ title, snippet }` для кодирования
 * @returns массив векторов того же размера; для статей без полезного
 *          текста (или ошибок) на месте будет `null`.
 */
export async function embedArticles(
  items: Array<{ title: string; snippet: string }>
): Promise<Array<number[] | null>> {
  if (items.length === 0) return [];

  let response: Response;
  try {
    response = await fetch(`${config.mlServiceUrl}/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
      signal: withTimeout(ML_TIMEOUT_MS.embed),
    });
  } catch (err) {
    throw new Error(
      `ML /embed недоступен или превысил таймаут: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`ML /embed failed (${response.status}): ${text}`);
  }

  const data = (await response.json()) as { embeddings: Array<number[] | null> };
  return data.embeddings;
}

/** Результат извлечения полного текста статьи (под Reading pane). */
export interface ExtractedContent {
  html: string;
  textLength: number;
  readingTimeMin: number;
  lang: string | null;
}

/**
 * Ошибка извлечения контента, у которой сохранён HTTP-статус ML-сервиса.
 * Роут `GET /articles/:id/content` различает 422 («страница не парсится»)
 * и 5xx («ML лежит / упал»), чтобы отдать правильный код на фронт.
 */
export class ExtractError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ExtractError';
  }
}

/**
 * Просит у Python-сервиса «читабельный» HTML статьи по её URL.
 *
 * Используется Reading pane: при первом открытии статьи API дёргает этот
 * метод и кеширует результат в Article.contentHtml. ML-сервис на своей
 * стороне использует trafilatura (см. analyzers/extractor.py) и
 * возвращает уже очищенный HTML без скриптов / инлайн-стилей.
 *
 * При неуспехе бросаем ExtractError со статусом, чтобы вызывающий роут
 * мог отдать пользователю осмысленную причину.
 */
export async function extractContent(url: string): Promise<ExtractedContent> {
  let response: Response;
  try {
    response = await fetch(`${config.mlServiceUrl}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: withTimeout(ML_TIMEOUT_MS.extract),
    });
  } catch (err) {
    // AbortError при превышении таймаута / сетевая ошибка / ML лежит.
    // Заворачиваем в ExtractError со статусом 502 — для articles.ts это
    // «инфра-проблема» и она отдаёт 502 фронту с подсказкой «попробуйте позже».
    throw new ExtractError(
      502,
      `ML /extract недоступен или превысил таймаут: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (!response.ok) {
    const text = await response.text();
    throw new ExtractError(
      response.status,
      `ML /extract failed (${response.status}): ${text}`
    );
  }

  return (await response.json()) as ExtractedContent;
}

/** Один кандидат, найденный auto-discovery RSS по URL сайта. */
export interface DiscoveredFeed {
  url: string;
  title: string;
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram';
}

/**
 * Ошибка discovery с HTTP-статусом ML — чтобы вызывающий роут различил
 * 422 («страница не загрузилась») и 5xx («ML лежит») и отдал понятный
 * код фронту.
 */
export class DiscoverError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'DiscoverError';
  }
}

/**
 * Просит у Python-сервиса найти RSS-фиды по URL сайта (auto-discovery).
 *
 * Используется AddSourceModal: пользователь вводит «https://habr.com»,
 * ML-сервис парсит HTML и возвращает все объявленные `<link rel="alternate">`.
 * Пустой список — НЕ ошибка (страница загрузилась, просто фидов нет).
 */
export async function discoverRss(siteUrl: string): Promise<DiscoveredFeed[]> {
  let response: Response;
  try {
    response = await fetch(`${config.mlServiceUrl}/discover-rss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: siteUrl }),
      signal: withTimeout(ML_TIMEOUT_MS.discover),
    });
  } catch (err) {
    // То же поведение, что у extractContent — нормализуем сетевые и
    // timeout-ошибки в DiscoverError со статусом 502, чтобы вызывающий
    // sources.ts отдал понятный код фронту.
    throw new DiscoverError(
      502,
      `ML /discover-rss недоступен или превысил таймаут: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (!response.ok) {
    const text = await response.text();
    throw new DiscoverError(
      response.status,
      `ML /discover-rss failed (${response.status}): ${text}`
    );
  }

  const data = (await response.json()) as { candidates: DiscoveredFeed[] };
  return data.candidates;
}
