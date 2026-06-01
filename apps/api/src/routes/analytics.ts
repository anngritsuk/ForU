// =====================================================================
// Роут /analytics — данные для экрана «Аналитика».
//
// Все эндпоинты ЧИТАЮТ ИЗ events и связанных коллекций. Это академически
// важный момент: журнал поведенческих событий — единственный «правдивый»
// источник истории. Веса и закладки — производные состояния, которые
// можно восстановить из этого журнала (с учётом decay).
//
// Эндпоинты:
//   GET /analytics/source-weights      — снимок текущих весов источников
//   GET /analytics/topic-distribution  — распределение «времени чтения» по темам
//   GET /analytics/top-week            — топ источников и тем за последние 7 дней
//   GET /analytics/activity            — события по часам и дням недели (heatmap)
//
// Все эндпоинты возвращают пустые массивы / нули, если истории нет —
// AnalyticsPage сам отрисует пустые состояния.
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { Source } from '../models/Source.js';
import { Event } from '../models/Event.js';
import { WeightSnapshot } from '../models/WeightSnapshot.js';
import { User, DEFAULT_PREFERENCES } from '../models/User.js';

const router = Router();

/** Окно для «недельной» статистики. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Окно для месячной статистики (топик-распределение, heatmap). */
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
/** Окно «сутки» — для эволюции весов с высокой детализацией. */
const DAY_MS = 24 * 60 * 60 * 1000;

// ─────────────────────────────────────────────────────────────────────
// GET /analytics/hero?period=7d|30d|all
//
//   Сводный «hero» для шапки AnalyticsPage. Возвращает 4 KPI + bar-chart
//   «минуты по дням недели за 7 дней» одним ответом. Один эндпоинт, а не
//   четыре отдельных, потому что hero перерисовывается атомарно при
//   смене period — лесенка спиннеров на четырёх плашках выглядела бы
//   неаккуратно.
//
//   ── Параметр ──
//   period — '7d' (по умолчанию) / '30d' / 'all'.
//
//   ── Поля ответа ──
//   articlesRead      — уникальных статей с положительными событиями
//                       (click / save / read) в окне. Уник. по articleId:
//                       один сильно прокликанный материал не множится.
//   readingMinutes    — сумма Article.readingTimeMin для тех же статей.
//                       Если у статьи нет readingTimeMin (старый RSS-
//                       парсер не считал) — считаем 1 минуту, как в
//                       /analytics/topic-distribution (тот же подход).
//   avgMinutesPerDay  — readingMinutes / periodDays. Для 'all' periodDays =
//                       daysActive (от User.createdAt). round до целого.
//   trendPercent      — изменение readingMinutes текущего окна vs
//                       предыдущего такого же окна, в процентах. null для
//                       'all' (нет «прошлого периода»). null при делении
//                       на 0 (предыдущее окно пустое, но текущее нет —
//                       рост из нуля не определён, не врём).
//   weeklyBars        — массив 7 чисел: минуты по дням недели за последние
//                       7 дней. 0 = понедельник, 6 = воскресенье — та же
//                       нормализация, что в /analytics/activity. Bar-chart
//                       всегда за последние 7 дней независимо от period —
//                       это «паттерн недели», смысл от периода не зависит.
// ─────────────────────────────────────────────────────────────────────
router.get('/hero', async (req, res) => {
  try {
    const userId = req.user!.id;
    const periodParam = String(req.query.period ?? '7d');

    // Какое окно используем для KPI.
    const now = Date.now();
    let since: Date;
    let previousSince: Date | null = null;
    let periodDays: number;
    let normalizedPeriod: '7d' | '30d' | 'all';

    if (periodParam === '30d') {
      since = new Date(now - 30 * DAY_MS);
      previousSince = new Date(now - 60 * DAY_MS);
      periodDays = 30;
      normalizedPeriod = '30d';
    } else if (periodParam === 'all') {
      const user = await User.findById(userId).select('createdAt').lean();
      if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
      since = user.createdAt;
      // previousSince остаётся null — для 'all' нет «прошлого» окна.
      periodDays = Math.max(
        1,
        Math.floor((now - since.getTime()) / DAY_MS)
      );
      normalizedPeriod = 'all';
    } else {
      since = new Date(now - WEEK_MS);
      previousSince = new Date(now - 2 * WEEK_MS);
      periodDays = 7;
      normalizedPeriod = '7d';
    }

    // ── Уникальные статьи + reading time за текущее окно ──────────
    // Один пайплайн на ETL: фильтр события → join с articles →
    // group по articleId (берём MAX readingTimeMin, чтобы одна статья
    // считалась один раз, даже если у неё есть и click, и save).
    // На выходе — массив уникальных статей с одной reading time каждая.
    const currentRows = await Event.aggregate<{
      _id: mongoose.Types.ObjectId;
      minutes: number;
    }>([
      {
        $match: {
          userId,
          kind: { $in: ['click', 'save', 'read'] },
          at: { $gte: since },
        },
      },
      {
        $lookup: {
          from: 'articles',
          localField: 'articleId',
          foreignField: '_id',
          as: 'article',
        },
      },
      { $unwind: { path: '$article', preserveNullAndEmptyArrays: false } },
      {
        $group: {
          _id: '$articleId',
          minutes: { $max: { $ifNull: ['$article.readingTimeMin', 1] } },
        },
      },
    ]);

    const articlesRead = currentRows.length;
    const readingMinutes = currentRows.reduce((sum, r) => sum + r.minutes, 0);
    const avgMinutesPerDay = Math.round(readingMinutes / Math.max(1, periodDays));

    // ── Тренд: текущий vs предыдущий период ──────────────────────
    let trendPercent: number | null = null;
    if (previousSince) {
      // Сразу одним пайплайном: уникальные статьи в предыдущем окне →
      // сумма reading time. На выходе — один документ {minutes}.
      const prevAgg = await Event.aggregate<{ minutes: number }>([
        {
          $match: {
            userId,
            kind: { $in: ['click', 'save', 'read'] },
            at: { $gte: previousSince, $lt: since },
          },
        },
        {
          $lookup: {
            from: 'articles',
            localField: 'articleId',
            foreignField: '_id',
            as: 'article',
          },
        },
        { $unwind: { path: '$article', preserveNullAndEmptyArrays: false } },
        {
          $group: {
            _id: '$articleId',
            minutes: { $max: { $ifNull: ['$article.readingTimeMin', 1] } },
          },
        },
        { $group: { _id: null, minutes: { $sum: '$minutes' } } },
      ]);
      const prevMinutes = prevAgg[0]?.minutes ?? 0;
      if (prevMinutes > 0) {
        trendPercent = Math.round(((readingMinutes - prevMinutes) / prevMinutes) * 100);
      } else if (readingMinutes === 0) {
        // Оба окна нулевые — честнее показать 0%, чем «—».
        trendPercent = 0;
      }
      // Иначе (prev=0, current>0) — рост из нуля математически неопределён,
      // оставляем null. На UI покажем «—», а не «+∞%».
    }

    // ── Bar-chart: минуты по дням недели за последние 7 дней ─────
    // ДВА group подряд:
    //   (1) (day, articleId) → max readingTimeMin
    //       — статья, прочитанная в пн и вт, входит дважды (по разу в
    //         каждый день). Это правильно: bar-chart показывает «когда
    //         я читал», а не «уникальные статьи».
    //       — но если в пределах одного дня у статьи было и click, и save —
    //         считаем её один раз ($max), а не дважды.
    //   (2) day → sum minutes — итог по дням.
    const weekAgo = new Date(now - WEEK_MS);
    const weekRows = await Event.aggregate<{ _id: number; minutes: number }>([
      {
        $match: {
          userId,
          kind: { $in: ['click', 'save', 'read'] },
          at: { $gte: weekAgo },
        },
      },
      {
        $lookup: {
          from: 'articles',
          localField: 'articleId',
          foreignField: '_id',
          as: 'article',
        },
      },
      { $unwind: { path: '$article', preserveNullAndEmptyArrays: false } },
      {
        $group: {
          _id: {
            // Mongo $dayOfWeek: 1=Sun..7=Sat → переводим в 0=Mon..6=Sun.
            day: { $mod: [{ $add: [{ $dayOfWeek: '$at' }, 5] }, 7] },
            articleId: '$articleId',
          },
          minutes: { $max: { $ifNull: ['$article.readingTimeMin', 1] } },
        },
      },
      {
        $group: {
          _id: '$_id.day',
          minutes: { $sum: '$minutes' },
        },
      },
    ]);

    // Разреженные строки → плотный массив 7 чисел. Фронт строит
    // bar-chart без проверок на пропуски.
    const weeklyBars = Array<number>(7).fill(0);
    for (const r of weekRows) weeklyBars[r._id] = r.minutes;

    res.json({
      period: normalizedPeriod,
      periodDays,
      articlesRead,
      readingMinutes,
      avgMinutesPerDay,
      trendPercent,
      weeklyBars,
    });
  } catch (err) {
    console.error('[GET /analytics/hero]', err);
    res.status(500).json({ error: 'Не удалось загрузить сводку' });
  }
});

// ─────────────────────────────────────────────────────────────────────
// GET /analytics/source-weights
//   Снимок: вес каждого активного источника прямо сейчас.
//   Используется для bar-chart «Веса источников».
//
//   Эволюция тех же весов во времени — отдельный эндпоинт
//   /analytics/weight-history (см. ниже): он читает не текущее
//   состояние, а лог WeightSnapshot.
// ─────────────────────────────────────────────────────────────────────
router.get('/source-weights', async (req, res) => {
  try {
    const sources = await Source.find({ userId: req.user!.id, active: true })
      .select('name url kind weight')
      .sort({ weight: -1 })
      .lean();

    res.json(
      sources.map((s) => ({
        id: String(s._id),
        name: s.name,
        url: s.url,
        kind: s.kind,
        weight: s.weight,
      }))
    );
  } catch (err) {
    console.error('[GET /analytics/source-weights]', err);
    res.status(500).json({ error: 'Не удалось загрузить веса источников' });
  }
});

// ─────────────────────────────────────────────────────────────────────
// GET /analytics/topic-distribution
//   Сколько «времени чтения» пользователь потратил на каждую тему
//   за последние 30 дней. Метрика: сумма readingTimeMin статей,
//   по которым были события click / save / read (view не учитываем —
//   там пользователь не открывал материал).
//
//   Сортировка по убыванию, limit 10. Это даёт горизонтальные полосы
//   «вы прочитали 47 минут про машинное обучение».
// ─────────────────────────────────────────────────────────────────────
router.get('/topic-distribution', async (req, res) => {
  try {
    // Окно берётся из настроек таба «Чтение» (CLAUDE.md 6.8): 7 / 30 / 90 дней.
    // Та же ручка, что у services/userTaste.ts — единая «память модели».
    // Раньше было захардкожено 30 (MONTH_MS).
    const userDoc = await User.findById(req.user!.id).select('preferences').lean();
    const windowDays =
      userDoc?.preferences?.recalcWindowDays ?? DEFAULT_PREFERENCES.recalcWindowDays;
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

    // Тяжёлая часть — агрегация через Mongo pipeline:
    //   1. фильтр по пользователю / времени / типу события
    //   2. join со статьёй ($lookup) — нужен readingTimeMin
    //   3. разворачиваем topics (одна строка = одна тема события)
    //   4. groupBy topic → сумма readingTime
    //
    // Если у статьи нет readingTimeMin (parsers/rss иногда не считает) —
    // используем 1 минуту как «минимально значимый сигнал».
    const rows = await Event.aggregate<{ _id: string; minutes: number; count: number }>([
      {
        $match: {
          userId: req.user!.id,
          kind: { $in: ['click', 'save', 'read'] },
          at: { $gte: since },
        },
      },
      {
        $lookup: {
          from: 'articles',
          localField: 'articleId',
          foreignField: '_id',
          as: 'article',
        },
      },
      { $unwind: { path: '$article', preserveNullAndEmptyArrays: false } },
      { $unwind: '$article.topics' },
      {
        $group: {
          _id: '$article.topics',
          minutes: { $sum: { $ifNull: ['$article.readingTimeMin', 1] } },
          count: { $sum: 1 },
        },
      },
      { $sort: { minutes: -1 } },
      { $limit: 10 },
    ]);

    res.json(
      rows.map((r) => ({
        topic: r._id,
        minutes: r.minutes,
        events: r.count,
      }))
    );
  } catch (err) {
    console.error('[GET /analytics/topic-distribution]', err);
    res.status(500).json({ error: 'Не удалось рассчитать распределение тем' });
  }
});

// ─────────────────────────────────────────────────────────────────────
// GET /analytics/top-week
//   Топ-5 источников и топ-10 тем за последние 7 дней по количеству
//   значимых событий (click/save/read). Это и есть «что читала эту
//   неделю».
//
//   Возвращаем единым ответом — фронт показывает их рядом на одной
//   карточке «Самое читаемое за неделю».
// ─────────────────────────────────────────────────────────────────────
router.get('/top-week', async (req, res) => {
  try {
    const since = new Date(Date.now() - WEEK_MS);
    const baseMatch = {
      userId: req.user!.id,
      kind: { $in: ['click', 'save', 'read'] },
      at: { $gte: since },
    };

    // Топ источников. Join, чтобы вернуть имя — id сам по себе бесполезен в UI.
    const topSources = await Event.aggregate<{
      _id: mongoose.Types.ObjectId;
      count: number;
      name: string;
    }>([
      { $match: baseMatch },
      { $group: { _id: '$sourceId', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: 'sources',
          localField: '_id',
          foreignField: '_id',
          as: 'source',
        },
      },
      { $unwind: { path: '$source', preserveNullAndEmptyArrays: true } },
      { $project: { _id: 1, count: 1, name: '$source.name' } },
    ]);

    // Топ тем — разворачиваем массив topics из снимка события.
    // Используем именно Event.topics (а не текущие Article.topics),
    // потому что снимок исторически точен — теги статьи могли поменяться.
    const topTopics = await Event.aggregate<{ _id: string; count: number }>([
      { $match: baseMatch },
      { $unwind: '$topics' },
      { $group: { _id: '$topics', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]);

    res.json({
      sources: topSources.map((s) => ({
        id: String(s._id),
        name: s.name ?? 'Удалённый источник',
        events: s.count,
      })),
      topics: topTopics.map((t) => ({ topic: t._id, events: t.count })),
      periodDays: 7,
    });
  } catch (err) {
    console.error('[GET /analytics/top-week]', err);
    res.status(500).json({ error: 'Не удалось рассчитать топ недели' });
  }
});

// ─────────────────────────────────────────────────────────────────────
// GET /analytics/activity
//   Тепловая карта активности по дням недели и часам.
//   Окно — последние 30 дней. Возвращаем плоский массив { day, hour, count }
//   длиной 7×24 = 168 (даже если в ячейке 0 — фронту проще рисовать
//   без проверок на пропуски).
//
//   День недели нормализован: 0 = понедельник, 6 = воскресенье
//   (Mongo $dayOfWeek даёт 1=Sunday, поэтому делаем сдвиг).
// ─────────────────────────────────────────────────────────────────────
router.get('/activity', async (req, res) => {
  try {
    const since = new Date(Date.now() - MONTH_MS);

    const rows = await Event.aggregate<{
      _id: { day: number; hour: number };
      count: number;
    }>([
      {
        $match: {
          userId: req.user!.id,
          kind: { $in: ['click', 'save', 'read'] },
          at: { $gte: since },
        },
      },
      {
        $group: {
          _id: {
            // Mongo: 1=Sunday … 7=Saturday → переводим в 0=Mon … 6=Sun.
            day: { $mod: [{ $add: [{ $dayOfWeek: '$at' }, 5] }, 7] },
            hour: { $hour: '$at' },
          },
          count: { $sum: 1 },
        },
      },
    ]);

    // Раскатываем разреженный результат в плотную матрицу 7×24.
    // Иначе пришлось бы на фронте проверять «а есть ли такая ячейка вообще».
    const cells: Array<{ day: number; hour: number; count: number }> = [];
    const map = new Map<string, number>();
    for (const r of rows) map.set(`${r._id.day}-${r._id.hour}`, r.count);

    for (let day = 0; day < 7; day++) {
      for (let hour = 0; hour < 24; hour++) {
        cells.push({ day, hour, count: map.get(`${day}-${hour}`) ?? 0 });
      }
    }

    res.json({
      cells,
      periodDays: 30,
      // Полезно для нормировки на фронте — не считать максимум в JS отдельно.
      maxCount: cells.reduce((m, c) => Math.max(m, c.count), 0),
    });
  } catch (err) {
    console.error('[GET /analytics/activity]', err);
    res.status(500).json({ error: 'Не удалось построить карту активности' });
  }
});

// ─────────────────────────────────────────────────────────────────────
// GET /analytics/weight-history?period=24h|7d|30d&limit=5
//
//   Временной ряд весов источников и тем — материал для line-chart
//   «эволюция весов во времени». Читает из WeightSnapshot (см.
//   services/snapshot.ts), а не реконструирует из событий: cron раз
//   в час фиксирует текущие значения, и здесь мы просто их выдаём.
//
//   ── Параметры ──
//   period — '24h' (по умолчанию), '7d' или '30d'. Окно для выборки.
//   limit  — сколько «линий» вернуть для каждого вида (source/topic).
//            По умолчанию 5: больше — нечитаемая каша на графике,
//            меньше — мало интересного.
//
//   ── Какие именно линии ──
//   Берём top-N по САМОМУ СВЕЖЕМУ снимку в окне. Это даёт «что важно
//   сейчас, и как оно к этому пришло» — самый осмысленный взгляд на
//   эволюцию. Альтернатива — top-N по среднему за период — даёт
//   «исторически тяжёлые», но менее актуальные линии.
//
//   ── Формат ответа ──
//   {
//     sources: [{ key, label, points: [{ at, weight }] }],
//     topics:  [{ key, label, points: [{ at, weight }] }],
//     period: '24h' | '7d' | '30d',
//     since:  ISO string,
//   }
//
//   Точки внутри одной линии отсортированы по at возрастанию —
//   фронт сразу строит polyline без дополнительной сортировки.
// ─────────────────────────────────────────────────────────────────────
router.get('/weight-history', async (req, res) => {
  try {
    const periodParam = String(req.query.period ?? '7d');
    const limit = Math.max(1, Math.min(Number(req.query.limit ?? 5), 20));

    // Преобразуем строковый период в миллисекунды. Любое неизвестное
    // значение → дефолт 7 дней (чтобы плохой query не валил эндпоинт).
    const periodMs =
      periodParam === '24h'
        ? DAY_MS
        : periodParam === '30d'
          ? MONTH_MS
          : WEEK_MS;
    const since = new Date(Date.now() - periodMs);

    // 1. Достаём все снимки пользователя в окне ОДНИМ запросом.
    //    Сортируем по capturedAt — это позволит на сервере дешёво
    //    «потоково» сгруппировать точки в линии (без $group в pipeline,
    //    что было бы медленнее, чем JS-цикл по 8 МБ массиву).
    const rows = await WeightSnapshot.find({
      userId: req.user!.id,
      capturedAt: { $gte: since },
    })
      .select({ kind: 1, key: 1, label: 1, weight: 1, capturedAt: 1 })
      .sort({ capturedAt: 1 })
      .lean();

    // 2. Сворачиваем плоский массив в Map: kind → key → линия.
    //    Я мог бы использовать вложенный объект, но Map даёт
    //    предсказуемый порядок ключей (вставка) — стабильный порядок
    //    линий между запросами облегчает дебаг.
    type Point = { at: string; weight: number };
    type Line = { key: string; label: string; points: Point[] };
    const sourcesByKey = new Map<string, Line>();
    const topicsByKey = new Map<string, Line>();

    for (const r of rows) {
      const bucket = r.kind === 'source' ? sourcesByKey : topicsByKey;
      let line = bucket.get(r.key);
      if (!line) {
        line = { key: r.key, label: r.label, points: [] };
        bucket.set(r.key, line);
      } else {
        // label мог поменяться между снимками (пользователь переименовал
        // источник) — берём свежее, чтобы подпись на графике совпадала
        // с тем, что сейчас в SourcesPage.
        line.label = r.label;
      }
      line.points.push({
        at: r.capturedAt.toISOString(),
        weight: r.weight,
      });
    }

    // 3. Фильтруем top-N по последней точке. Линия из одной точки
    //    бесполезна для line-chart (нечего соединять), но мы её всё
    //    равно оставляем, если она единственная — фронт нарисует «◦».
    const pickTop = (m: Map<string, Line>): Line[] =>
      Array.from(m.values())
        .sort((a, b) => {
          const lastA = a.points[a.points.length - 1]?.weight ?? 0;
          const lastB = b.points[b.points.length - 1]?.weight ?? 0;
          return lastB - lastA;
        })
        .slice(0, limit);

    res.json({
      sources: pickTop(sourcesByKey),
      topics: pickTop(topicsByKey),
      period: periodParam === '24h' || periodParam === '30d' ? periodParam : '7d',
      since: since.toISOString(),
    });
  } catch (err) {
    console.error('[GET /analytics/weight-history]', err);
    res.status(500).json({ error: 'Не удалось загрузить историю весов' });
  }
});

export default router;
