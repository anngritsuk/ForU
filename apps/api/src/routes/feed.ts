// =====================================================================
// Роуты ленты: GET /feed
//
// Возвращает свежие статьи всех активных источников пользователя,
// отсортированные по score (см. services/ranking.ts).
//
// userId приходит из middleware/auth.ts (requireAuth) через req.user.id.
// =====================================================================

import { Router } from 'express';
import { Article } from '../models/Article.js';
import { Source } from '../models/Source.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { Event } from '../models/Event.js';
import { HiddenArticle } from '../models/HiddenArticle.js';
import { User, DEFAULT_PREFERENCES } from '../models/User.js';
import { rankArticle, type TopicWeightMap } from '../services/ranking.js';
import { getUserTasteVector } from '../services/userTaste.js';

const router = Router();

/**
 * GET /feed
 *
 * Query:
 *   limit  — сколько статей вернуть в этой странице (default 50, max 200)
 *   before — ISO-timestamp; если указан, отдаём статьи опубликованные
 *            СТРОГО раньше этой даты. Используется фронтом для infinite
 *            scroll: фронт берёт publishedAt последней статьи прошлой
 *            страницы и шлёт её обратно.
 *
 * Ответ:
 *   {
 *     items:      FeedItem[]              — статьи, ранжированные по score
 *     nextCursor: string | null            — ISO publishedAt самой старой
 *                                            статьи в items; null если
 *                                            больше страниц нет
 *     hasMore:    boolean                  — удобный флаг для UI
 *   }
 *
 * Решения по пагинации:
 *
 * 1) Курсор по publishedAt, не offset. Offset поломался бы при добавлении
 *    свежих статей (cron polls раз в час): между запросами появлялись бы
 *    дубликаты или пропуски. publishedAt — стабильная точка во времени.
 *
 * 2) Ранжирование по score происходит ВНУТРИ батча, а не глобально.
 *    Это компромисс с академической чистотой формулы (CLAUDE.md §8):
 *    пользователь видит «топ-N по score за свежий период, потом топ-N
 *    за более старый период». Глобальная сортировка по score
 *    невозможна при курсорной пагинации (score не монотонен по времени:
 *    freshness тает с возрастом, а пользовательские веса меняются между
 *    запросами). Это стандартный подход для лент (Reeder, Reddit).
 *
 * 3) Раньше брали `limit * 3` свежих и обрезали до `limit` — это давало
 *    лёгкую внутри-батчевую оптимизацию. Сейчас от этого отказываемся:
 *    при пагинации nextCursor должен указывать на статью, которую мы
 *    выдали (иначе на следующей странице потеряем то, что было в пуле,
 *    но не попало в топ). Берём ровно `limit` свежих по publishedAt
 *    и ранжируем их между собой.
 *
 * 4) Курсор работает по строгому `<` (а не `<=`) — без этого статья на
 *    границе страниц задвоилась бы. Если у двух статей одинаковый
 *    publishedAt с точностью до миллисекунды — крайне редкий случай,
 *    тай-брейкера по _id не делаем (упростит формат cursor'а).
 *
 * userId берётся из middleware requireAuth (req.user.id).
 */
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const userId = req.user!.id;

    // Парсим курсор. Невалидную дату игнорируем (отдадим первую страницу
    // вместо 400 — отсутствие курсора и невалидный курсор семантически
    // одинаковы, нет смысла валить запрос).
    const beforeRaw = req.query.before as string | undefined;
    const beforeDate = beforeRaw ? new Date(beforeRaw) : null;
    const before =
      beforeDate && !Number.isNaN(beforeDate.getTime()) ? beforeDate : null;

    // 0. Достаём настройки пользователя — нужен флаг hideRead. Если
    //    пользователь его включил, исключаем статьи с событием 'read'.
    //    Достаём только это поле, чтобы не возить весь документ.
    const userDoc = await User.findById(userId).select('preferences').lean();
    const hideRead =
      userDoc?.preferences?.hideRead ?? DEFAULT_PREFERENCES.hideRead;

    // 1. Активные источники пользователя — нам нужны их id и веса.
    const sources = await Source.find({ userId, active: true }).lean();
    const sourceIds = sources.map((s) => s._id);
    /** Быстрая карта sourceId → weight для использования в формуле. */
    const sourceWeights: Record<string, number> = {};
    /** Карта sourceId → name для денормализации в ответе. */
    const sourceNames: Record<string, string> = {};
    for (const s of sources) {
      sourceWeights[String(s._id)] = s.weight;
      sourceNames[String(s._id)] = s.name;
    }

    // 2. Веса тем пользователя — нужны для topicScore.
    //    Заглушённые темы (muted=true) пропускаем: пользователь явно
    //    удалил их из профиля через крестик в InterestsPage, и они не
    //    должны влиять на ранжирование (даже если их weight в БД ненулевой).
    //    Параллельно достаём «вкусовой вектор» — он используется в
    //    семантическом boost'е (см. services/userTaste.ts). Эти два
    //    запроса независимы, поэтому идут одновременно через Promise.all.
    const [userTopicsDocs, userTaste] = await Promise.all([
      TopicWeight.find({ userId, muted: { $ne: true } }).lean(),
      getUserTasteVector(userId),
    ]);
    const userTopics: TopicWeightMap = {};
    for (const t of userTopicsDocs) userTopics[t.topic] = t.weight;

    // 3. Собираем _id статей, которые нужно исключить из ленты:
    //    (а) жёстко скрытые через «Скрыть» (HiddenArticle), и
    //    (б) если включён hideRead — те, по которым пользователь оставил
    //        событие 'read'.
    //    Оба фильтра идут на стадии БД (через $nin), а не пост-ранжирования:
    //    иначе бы возили статьи и считали им score, чтобы потом выбросить.
    //
    //    HiddenArticle — жёсткое скрытие: пользователь явно нажал «Скрыть»,
    //    эти статьи больше не должны появляться в ленте никогда (пока он
    //    не сделает DELETE /hidden/:articleId). Это отличается от мягкого
    //    сигнала (Event с kind='hide' понижает веса, но статья могла бы
    //    вернуться при свежем материале источника).
    //
    //    Объединяем оба списка в один Set, дедуплицируем через String(),
    //    и подаём в $nin одним массивом — Mongo лучше работает с одним
    //    $nin, чем с двумя последовательными $and: [...].
    const [hiddenIds, readIds] = await Promise.all([
      HiddenArticle.distinct('articleId', { userId }),
      hideRead
        ? Event.distinct('articleId', { userId, kind: 'read' })
        : Promise.resolve([] as unknown[]),
    ]);

    // Set по строковому представлению ObjectId — у Mongoose ObjectId
    // нет работающего equals/Set-hash из коробки, через String() надёжнее.
    const excludedSet = new Map<string, unknown>();
    for (const id of hiddenIds) excludedSet.set(String(id), id);
    for (const id of readIds) excludedSet.set(String(id), id);
    const excludedIds: unknown[] = Array.from(excludedSet.values());

    // 4. Свежие статьи из этих источников.
    //    Без курсора — окно 14 дней (первая страница, актуальные новости).
    //    С курсором — без верхней границы (пагинация в глубину архива).
    const articleFilter: Record<string, unknown> = {
      sourceId: { $in: sourceIds },
    };
    if (before) {
      // Пагинация: статьи строго старше курсора. Окно 14 дней снимаем —
      // пользователь явно листает в архив, мешать ему незачем.
      articleFilter.publishedAt = { $lt: before };
    } else {
      // Первая страница: только последние 14 дней (соответствует
      // прежнему поведению).
      const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
      articleFilter.publishedAt = { $gte: twoWeeksAgo };
    }
    if (excludedIds.length > 0) {
      articleFilter._id = { $nin: excludedIds };
    }
    const articles = await Article.find(articleFilter)
      .sort({ publishedAt: -1 })
      .limit(limit)
      .lean();

    // 5. Считаем score для каждой статьи и сортируем по убыванию score.
    //    Курсор для следующей страницы — publishedAt САМОЙ СТАРОЙ статьи
    //    в выдаче (берём ДО сортировки по score из исходного массива,
    //    отсортированного по publishedAt: -1, это последний элемент).
    const oldestInBatch =
      articles.length > 0 ? articles[articles.length - 1].publishedAt : null;

    const ranked = articles
      .map((a) => {
        const sourceWeight = sourceWeights[String(a.sourceId)] ?? 0.5;
        const score = rankArticle(a, sourceWeight, userTopics, userTaste);
        return {
          id: String(a._id),
          sourceId: String(a.sourceId),
          sourceName: sourceNames[String(a.sourceId)] ?? 'Неизвестный источник',
          title: a.title,
          snippet: a.snippet,
          url: a.url,
          publishedAt: a.publishedAt,
          topics: a.topics,
          readingTimeMin: a.readingTimeMin,
          score,
        };
      })
      .sort((a, b) => b.score - a.score);

    // hasMore: если БД отдала ровно столько, сколько запросили — почти
    // наверняка есть ещё. Если меньше — точно нет. Это эвристика, не
    // гарантия (граничный случай: в БД ровно `limit` подходящих статей),
    // но дешёвая. Альтернатива — запрашивать `limit + 1` и резать —
    // даёт точный ответ, но + один лишний документ на каждый запрос.
    const hasMore = articles.length === limit;
    const nextCursor = hasMore && oldestInBatch ? oldestInBatch.toISOString() : null;

    res.json({
      items: ranked,
      nextCursor,
      hasMore,
    });
  } catch (err) {
    console.error('[GET /feed]', err);
    res.status(500).json({ error: 'Не удалось построить ленту' });
  }
});

export default router;
