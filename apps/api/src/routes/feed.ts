// =====================================================================
// Роуты ленты: GET /feed
//
// Возвращает свежие статьи всех активных источников пользователя,
// отсортированные по score (см. services/ranking.ts).
//
// На предзащите userId хардкоден — авторизация пока не активна.
// При подключении JWT этот id будет приходить из middleware/auth.ts.
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { Article } from '../models/Article.js';
import { Source } from '../models/Source.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { rankArticle, type TopicWeightMap } from '../services/ranking.js';

const router = Router();

/** Временный mock userId до подключения авторизации. */
const MOCK_USER_ID = new mongoose.Types.ObjectId('000000000000000000000001');

/**
 * GET /feed
 * Параметры (query): limit — сколько статей вернуть (по умолчанию 50)
 */
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const userId = MOCK_USER_ID;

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
    const userTopicsDocs = await TopicWeight.find({ userId }).lean();
    const userTopics: TopicWeightMap = {};
    for (const t of userTopicsDocs) userTopics[t.topic] = t.weight;

    // 3. Свежие статьи из этих источников — берём с запасом, чтобы потом отсортировать.
    //    Ограничиваемся последними 14 днями — старее уже неинтересно.
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const articles = await Article.find({
      sourceId: { $in: sourceIds },
      publishedAt: { $gte: twoWeeksAgo },
    })
      .sort({ publishedAt: -1 })
      .limit(limit * 3) // берём в 3 раза больше — после ранжирования топ отдадим
      .lean();

    // 4. Считаем score для каждой статьи и собираем ответ.
    const ranked = articles
      .map((a) => {
        const sourceWeight = sourceWeights[String(a.sourceId)] ?? 0.5;
        const score = rankArticle(a, sourceWeight, userTopics);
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
      .sort((a, b) => b.score - a.score) // убывание по релевантности
      .slice(0, limit);

    res.json(ranked);
  } catch (err) {
    console.error('[GET /feed]', err);
    res.status(500).json({ error: 'Не удалось построить ленту' });
  }
});

export default router;
