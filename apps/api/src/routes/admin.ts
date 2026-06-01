// =====================================================================
// Роут /admin — служебные операции для демонстрации и отладки.
//
//   POST /admin/decay                — вручную прогнать ежедневное затухание весов.
//   POST /admin/backfill-embeddings  — посчитать эмбеддинги для статей,
//                                      которые лежат в Mongo без поля embedding
//                                      (выкачаны до включения ML-обогащения).
//   POST /admin/snapshot             — вручную зафиксировать снимок весов
//                                      (источники + темы) в WeightSnapshot.
//                                      Полезно на демо: ткнули, новая точка
//                                      сразу появилась в line-chart.
//   POST /admin/poll                 — вручную прогнать обход всех активных
//                                      источников (cron делает то же раз в час).
//                                      Полезно на демо: ткнул — лента наполнилась
//                                      без ожидания :00.
//
// БЕЗОПАСНОСТЬ: двухступенчатая. requireAuth проверяет JWT, requireAdmin
// (см. middleware/admin.ts) дополнительно требует role='admin' в БД. Кто
// становится админом — описано в services/adminBootstrap.ts: при старте API
// пользователи из .env.ADMIN_EMAILS получают role='admin'. При пустом
// списке /admin/* для всех закрыт (defaults secure).
// =====================================================================

import { Router } from 'express';
import { Article } from '../models/Article.js';
import { applyDailyDecay } from '../services/decay.js';
import { captureWeightSnapshot } from '../services/snapshot.js';
import { pollAllSources } from '../services/poll.js';
import { embedArticles } from '../services/mlClient.js';
import {
  runDailySummaries,
  runWeeklyDigests,
  checkSourceProblems,
  checkWeightChanges,
  runAllGenerators,
} from '../services/notifications.js';

const router = Router();

/**
 * POST /admin/decay
 * Ручной триггер для applyDailyDecay().
 * Тело не нужно. Ответ — DecayResult.
 */
router.post('/decay', async (_req, res) => {
  try {
    const result = await applyDailyDecay();
    res.json(result);
  } catch (err) {
    console.error('[POST /admin/decay]', err);
    res.status(500).json({ error: 'Не удалось применить затухание' });
  }
});

/**
 * POST /admin/snapshot
 * Ручной триггер для captureWeightSnapshot().
 * Тело не нужно. Ответ — SnapshotResult.
 *
 * Cron уже бьёт раз в час, но на демо удобно ткнуть и сразу увидеть
 * новую точку в line-chart «эволюция весов». Также этот эндпоинт
 * нужен для первого запуска: пока cron не сработал, коллекция
 * WeightSnapshot пустая, и /analytics/weight-history отдаёт `[]`.
 */
router.post('/snapshot', async (_req, res) => {
  try {
    const result = await captureWeightSnapshot();
    res.json(result);
  } catch (err) {
    console.error('[POST /admin/snapshot]', err);
    res.status(500).json({ error: 'Не удалось сохранить снимок весов' });
  }
});

/**
 * POST /admin/poll
 * Ручной триггер для pollAllSources() — обхода всех активных источников.
 * Тело не нужно. Ответ — PollResult.
 *
 * Cron сам бьёт раз в час в :00, но на демо неудобно ждать минут до
 * следующей черты. Ткнул — за условные 30 секунд вся лента подтянулась.
 *
 * Если предыдущий прогон ещё работает (например, упёрся в медленный
 * источник), функция вернёт `{ skipped: true }` без побочных эффектов —
 * это защита от наслоения параллельных обходов.
 */
router.post('/poll', async (_req, res) => {
  try {
    const result = await pollAllSources();
    res.json(result);
  } catch (err) {
    console.error('[POST /admin/poll]', err);
    res.status(500).json({ error: 'Не удалось обойти источники' });
  }
});

/**
 * POST /admin/backfill-embeddings
 *
 * Идёт по статьям, у которых поле `embedding` ещё не заполнено, и
 * допросчитывает векторы через ML-сервис. Это нужно один раз — при
 * первом включении ML-обогащения, чтобы накопленный фид не оказался
 * «слепым» для нового семантического boost'а.
 *
 * Body (опционально):
 *   { batchSize?: number, maxArticles?: number }
 *
 *   batchSize    — сколько статей слать в /embed за один HTTP-запрос
 *                  (по умолчанию 32 — компромисс памяти и пропускной
 *                  способности модели).
 *   maxArticles  — верхняя граница на этот вызов (по умолчанию 500).
 *                  Защищает от случайного «прокрутил весь корпус в
 *                  один запрос» — лучше много маленьких вызовов.
 *
 * Ответ:
 *   { scanned, embedded, skipped }
 *     scanned  — сколько статей было выбрано
 *     embedded — сколько реально получили вектор
 *     skipped  — сколько пропущено (пустой текст или ошибка модели)
 */
router.post('/backfill-embeddings', async (req, res) => {
  try {
    const batchSize = Math.max(1, Math.min(Number(req.body?.batchSize ?? 32), 128));
    const maxArticles = Math.max(1, Math.min(Number(req.body?.maxArticles ?? 500), 5000));

    // Выбираем статьи, у которых embedding ещё нет.
    // Условие $exists:false ловит и старые документы без поля, и записи,
    // где явно стоит null (нельзя $exists:true с null'ом).
    const candidates = await Article.find({
      $or: [{ embedding: { $exists: false } }, { embedding: null }, { embedding: { $size: 0 } }],
    })
      .select({ _id: 1, title: 1, snippet: 1 })
      .limit(maxArticles)
      .lean();

    let embedded = 0;
    let skipped = 0;

    // Идём батчами: один HTTP-запрос /embed за батч, потом массовая
    // запись через bulkWrite. Это значительно быстрее, чем поштучные
    // updateOne, и не нагружает event loop Node долгим циклом.
    for (let i = 0; i < candidates.length; i += batchSize) {
      const slice = candidates.slice(i, i + batchSize);
      const vectors = await embedArticles(
        slice.map((a) => ({ title: a.title, snippet: a.snippet ?? '' }))
      );

      const ops = slice
        .map((article, idx) => {
          const vec = vectors[idx];
          if (!Array.isArray(vec) || vec.length === 0) {
            skipped++;
            return null;
          }
          embedded++;
          return {
            updateOne: {
              filter: { _id: article._id },
              update: { $set: { embedding: vec } },
            },
          };
        })
        .filter((op): op is NonNullable<typeof op> => op !== null);

      if (ops.length > 0) {
        await Article.bulkWrite(ops, { ordered: false });
      }
    }

    res.json({ scanned: candidates.length, embedded, skipped });
  } catch (err: any) {
    console.error('[POST /admin/backfill-embeddings]', err);
    res.status(500).json({ error: err?.message ?? 'Не удалось посчитать эмбеддинги' });
  }
});

/**
 * POST /admin/notifications
 * Body: { kind?: 'daily'|'weekly'|'source-problems'|'weight-changes'|'all' }
 *
 * Ручной триггер генераторов уведомлений. По умолчанию kind='all' —
 * прогоняет все четыре подряд. Удобно на демо: тыкнул, у пользователя
 * сразу появилось «утренняя сводка» в bell-dropdown без ожидания
 * до 08:00 UTC.
 *
 * Дедупликация внутри генераторов работает — повторный запуск в тот же
 * день вернёт `skipped` без создания дублей.
 */
router.post('/notifications', async (req, res) => {
  try {
    const kind = String(req.body?.kind ?? 'all');
    switch (kind) {
      case 'daily':
        return res.json(await runDailySummaries());
      case 'weekly':
        return res.json(await runWeeklyDigests());
      case 'source-problems':
        return res.json(await checkSourceProblems());
      case 'weight-changes':
        return res.json(await checkWeightChanges());
      case 'all':
        return res.json(await runAllGenerators());
      default:
        return res.status(400).json({
          error: 'kind должен быть daily | weekly | source-problems | weight-changes | all',
        });
    }
  } catch (err) {
    console.error('[POST /admin/notifications]', err);
    res.status(500).json({ error: 'Не удалось прогнать генераторы' });
  }
});

export default router;
