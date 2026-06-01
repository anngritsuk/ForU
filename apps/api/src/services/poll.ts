// =====================================================================
// services/poll.ts — периодический пулл источников.
//
// ─────────────────────────────────────────────────────────────────────
//  ЗАЧЕМ ЭТО
// ─────────────────────────────────────────────────────────────────────
//
// Без периодического пулла лента «живёт» только когда пользователь сам
// ткнёт «Обновить» на каждом источнике. Это:
//   1) Не масштабируется (10 источников × ручной клик = маразм).
//   2) Ломает академический сюжет «новые статьи → ранжирование → веса
//      меняются → следующий запрос ленты отдаёт другой порядок».
//
// Этот модуль регистрирует cron'ом обход всех активных Source у всех
// пользователей: дёргает ML-парсер, пишет новые статьи через upsert,
// помечает статус источника. По сути — это та же логика, что у ручного
// POST /sources/:id/refresh, но (а) обобщённая через refreshOneSource(),
// (б) гоняется по всему массиву источников с изоляцией ошибок и (в)
// защищена локом от пересекающихся прогонов.
//
// ─────────────────────────────────────────────────────────────────────
//  АРХИТЕКТУРНЫЕ РЕШЕНИЯ
// ─────────────────────────────────────────────────────────────────────
//
// 1. Cron в API (Node), НЕ в ML-сервисе.
//    ML — stateless: у него нет доступа к Mongo и не должно быть.
//    Бизнес-логика «какие источники у каких пользователей» живёт
//    только в API. Альтернатива «cron в Python + поход в Node за
//    списком источников» — лишний сетевой круг и инверсия зависимости.
//
// 2. Последовательный обход, без параллелизма.
//    ML-сервис держит ОДНУ модель в памяти; параллельные /parse
//    встанут в очередь у uvicorn. С последовательным обходом 1 RPS
//    к ML, понятный backpressure, никакого риска OOM при разгоне
//    моделей. Если фид у одного пользователя дойдёт до сотен
//    источников — добавим concurrency-лимит (например, через
//    p-limit), сейчас это преждевременная оптимизация.
//
// 3. Изоляция ошибок per-source.
//    Один битый RSS не должен валить весь прогон. Каждый источник в
//    отдельный try/catch; на ошибке — status='error', counter++,
//    идём дальше.
//
// 4. Лок против пересекающихся прогонов.
//    Если в очередной :00 прошлый тик ещё крутится (например,
//    застрял на медленном источнике), модульный флаг isRunning
//    отбрасывает новый запуск. Это in-memory лок — годится для
//    single-instance API. При горизонтальном масштабировании сюда
//    нужен будет распределённый лок (Redis SETNX или Mongo
//    findOneAndUpdate с TTL-полем).
// =====================================================================

import { Source, type ISource } from '../models/Source.js';
import { Article } from '../models/Article.js';
import { parseSource } from './mlClient.js';

/**
 * Результат прогона поллера — для логов и для ручного POST /admin/poll.
 */
export interface PollResult {
  /** Сколько активных источников было выбрано в обход. */
  scannedSources: number;
  /** Сколько источников успешно обновилось (без ошибок ML/парсера). */
  refreshed: number;
  /** Сколько источников упали с ошибкой. */
  failed: number;
  /** Сколько НОВЫХ статей вставлено суммарно по всем источникам. */
  inserted: number;
  /** Длительность прогона в миллисекундах. */
  elapsedMs: number;
  /** ISO-метка старта прогона. */
  startedAt: string;
  /** true, если прогон был отброшен из-за работающего предыдущего. */
  skipped?: boolean;
}

/**
 * In-memory лок: пока он true, новые запуски отбрасываются.
 * Это защита от наслоения cron-тиков при медленных источниках.
 */
let isRunning = false;

/**
 * Обновляет ОДИН источник: дёргает ML-парсер, делает upsert новых
 * статей по уникальной паре (sourceId, externalId), обновляет
 * status/lastFetchedAt самого источника. Возвращает число РЕАЛЬНО
 * вставленных статей (а не размер выкачанного фида).
 *
 * Этот же helper использует ручной POST /sources/:id/refresh, поэтому
 * логика парсинга и записи живёт в одном месте.
 *
 * Бросает ошибку, если ML-парсер вернул не-2xx или сеть упала — её
 * ловит вызывающая сторона и решает, как помечать источник.
 *
 * @param source — документ Mongoose; функция модифицирует и сохраняет его.
 * @returns число вставленных НОВЫХ статей.
 */
export async function refreshOneSource(source: ISource): Promise<number> {
  // 0. Помечаем источник как «обновляется». Если пользователь откроет
  //    SourcesPage в момент работы cron'а или ручного refresh — увидит
  //    бейдж «обновляется», а не старый «активен» / «ошибка».
  //    Сохраняется отдельным апдейтом, чтобы не зависеть от итогового
  //    source.save() в конце (если он упадёт — статус всё равно сменится
  //    на 'error' в вызывающем коде).
  source.status = 'updating';
  await source.save();

  // 1. Парсинг + эмбеддинги (на стороне ML).
  const parsed = await parseSource(source.url, source.kind);

  // 2. Upsert каждой статьи по (sourceId, externalId) — уникальный
  //    индекс на этой паре гарантирует идемпотентность повторов.
  //
  //    Эмбеддинг кладём в $setOnInsert: он не зависит от поведения
  //    пользователя (только от title+snippet), и однажды посчитанный
  //    вектор не должен перезаписываться при повторном парсинге —
  //    так бэкфилл и периодический пулл не «дёргают» одно и то же поле.
  let inserted = 0;
  for (const p of parsed) {
    const setOnInsert: Record<string, unknown> = {
      sourceId: source._id,
      externalId: p.externalId,
      title: p.title,
      snippet: p.snippet,
      url: p.url,
      publishedAt: new Date(p.publishedAt),
      topics: p.topics,
      readingTimeMin: p.readingTimeMin,
    };
    if (Array.isArray(p.embedding) && p.embedding.length > 0) {
      setOnInsert.embedding = p.embedding;
    }

    const result = await Article.updateOne(
      { sourceId: source._id, externalId: p.externalId },
      { $setOnInsert: setOnInsert },
      { upsert: true }
    );
    if (result.upsertedCount > 0) inserted++;
  }

  // 3. Метаданные источника. status='ok' даже если новых статей 0 —
  //    это значит «источник доступен, просто без свежих материалов».
  source.status = 'ok';
  source.lastFetchedAt = new Date();
  await source.save();

  return inserted;
}

/**
 * Главная функция поллера: проходит по всем активным Source у всех
 * пользователей и обновляет каждый. Изолирует ошибки per-source.
 *
 * Защищена in-memory локом — если предыдущий тик ещё работает (например,
 * один из источников надолго залип у ML), новый вызов вернётся с
 * `skipped: true` без побочных эффектов.
 *
 * Вызывается:
 *   - cron'ом `0 * * * *` в index.ts (раз в час, минута :00)
 *   - вручную POST /admin/poll для демонстрации
 */
export async function pollAllSources(): Promise<PollResult> {
  const startedAt = new Date();

  if (isRunning) {
    console.warn('[poll] previous run still in progress — skipping this tick');
    return {
      scannedSources: 0,
      refreshed: 0,
      failed: 0,
      inserted: 0,
      elapsedMs: 0,
      startedAt: startedAt.toISOString(),
      skipped: true,
    };
  }

  isRunning = true;
  const t0 = Date.now();

  try {
    // Выбираем все активные источники сразу. Сортировки нет —
    // порядок прогонов не важен, потому что upsert идемпотентен,
    // а ленты разных пользователей независимы.
    const sources = await Source.find({ active: true });

    let refreshed = 0;
    let failed = 0;
    let inserted = 0;

    for (const source of sources) {
      try {
        const ins = await refreshOneSource(source);
        inserted += ins;
        refreshed++;
      } catch (err) {
        failed++;
        console.error(
          `[poll] source ${source._id} (${source.url}) failed:`,
          err instanceof Error ? err.message : err
        );
        // Помечаем источник как сломанный, чтобы UI на SourcesPage
        // показал бейдж «ошибка». Сохранение в отдельном try — если
        // даже это упадёт (например, на время прогона удалили
        // источник), не валим весь обход.
        try {
          source.status = 'error';
          await source.save();
        } catch {
          /* источник, возможно, удалён в параллели — это не критично */
        }
      }
    }

    const elapsedMs = Date.now() - t0;
    console.log(
      `[poll] done: scanned=${sources.length}, refreshed=${refreshed}, ` +
        `failed=${failed}, inserted=${inserted}, elapsed=${elapsedMs}ms`
    );

    return {
      scannedSources: sources.length,
      refreshed,
      failed,
      inserted,
      elapsedMs,
      startedAt: startedAt.toISOString(),
    };
  } finally {
    // ВАЖНО: лок сбрасываем в finally — иначе любой throw из find()
    // оставит флаг навсегда, и весь поллинг встанет до перезапуска API.
    isRunning = false;
  }
}
