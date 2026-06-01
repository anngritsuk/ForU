// =====================================================================
// Роут /saved — закладки пользователя «прочитать позже».
//
// Эндпоинты:
//   GET    /saved              — список закладок как FeedItem[]
//   POST   /saved/:articleId   — добавить закладку (идемпотентно)
//   DELETE /saved/:articleId   — убрать закладку
//
// Архитектурное решение: SavedArticle и Event — разные вещи.
//   - Event фиксирует поведенческий сигнал (что пользователь сделал).
//   - SavedArticle хранит текущее состояние закладок.
// Подробное обоснование — в models/SavedArticle.ts.
//
// POST /saved/:articleId одновременно:
//   1) Создаёт документ SavedArticle (через upsert — идемпотентно).
//   2) Пишет Event { kind: 'save' } в журнал.
//   3) Обновляет веса источника и тем (как раньше делал /events).
// Это «всё или ничего»: либо закладка появилась и веса обновились,
// либо ничего не произошло. Транзакции Mongo тут не используем —
// для дипломного проекта достаточно последовательной записи.
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { SavedArticle } from '../models/SavedArticle.js';
import { Article } from '../models/Article.js';
import { Source } from '../models/Source.js';
import { Event } from '../models/Event.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { User } from '../models/User.js';
import { EVENT_DELTA, applyDelta } from '../services/ranking.js';
import { invalidateTasteCache } from '../services/userTaste.js';

const router = Router();

/**
 * GET /saved
 * Возвращает массив FeedItem[] — закладки пользователя, свежее сверху.
 *
 * Для закладок мы НЕ сортируем по score: пользователь явно отложил их
 * для будущего прочтения, и интуитивный порядок здесь — «свежее
 * сохранение сверху», как в Pocket / Instapaper.
 *
 * userId — из middleware requireAuth.
 */
router.get('/', async (req, res) => {
  try {
    const userId = req.user!.id;

    // 1. Сами закладки — отсортированы по savedAt по индексу.
    const saved = await SavedArticle.find({ userId }).sort({ savedAt: -1 }).lean();

    if (saved.length === 0) {
      return res.json([]);
    }

    // 2. Подгружаем статьи одним запросом — избегаем N+1.
    const articleIds = saved.map((s) => s.articleId);
    const articles = await Article.find({ _id: { $in: articleIds } }).lean();
    const articlesById: Record<string, (typeof articles)[number]> = {};
    for (const a of articles) articlesById[String(a._id)] = a;

    // 3. Источники — для денормализации sourceName в ответе.
    const sourceIds = Array.from(new Set(articles.map((a) => String(a.sourceId))));
    const sources = await Source.find({
      _id: { $in: sourceIds.map((id) => new mongoose.Types.ObjectId(id)) },
    }).lean();
    const sourceNames: Record<string, string> = {};
    for (const s of sources) sourceNames[String(s._id)] = s.name;

    // 4. Собираем ответ в порядке закладок (savedAt desc).
    //    Если статья исчезла из articles (вдруг источник удалили — каскад
    //    отрабатывает в sources.ts, но защититься стоит) — пропускаем.
    //    score не считаем: для сохранённого он не нужен (см. комментарий выше).
    const items = saved
      .map((s) => {
        const a = articlesById[String(s.articleId)];
        if (!a) return null;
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
          // Для совместимости с типом FeedItem на фронте отдаём score=1:
          // он не используется для сортировки (она уже по savedAt),
          // а ember-индикатор в FeedCard стабильно покажет «горячее».
          score: 1,
          savedAt: s.savedAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json(items);
  } catch (err) {
    console.error('[GET /saved]', err);
    res.status(500).json({ error: 'Не удалось загрузить сохранённое' });
  }
});

/**
 * POST /saved/:articleId
 *
 * Добавляет статью в закладки. Идемпотентно: повторный POST не создаёт
 * дубль (защищает уникальный индекс), но и не плодит лишние save-события
 * (мы проверяем, была ли уже закладка — и пишем событие только если её не было).
 *
 * Это важно для академического тезиса: один «осознанный save» — один
 * сигнал к модели интересов. Если бы каждый клик по «+» добавлял
 * +0.10 к весам, пользователь мог бы случайно «перегреть» тему.
 */
router.post('/:articleId', async (req, res) => {
  try {
    const { articleId } = req.params;
    const userId = req.user!.id;

    if (!mongoose.isValidObjectId(articleId)) {
      return res.status(400).json({ error: 'Некорректный articleId' });
    }

    // 1. Нужна статья — чтобы знать sourceId и темы для события.
    const article = await Article.findById(articleId);
    if (!article) {
      return res.status(404).json({ error: 'Статья не найдена' });
    }

    // 2. Пробуем создать закладку. Если уже была — Mongo вернёт E11000
    //    (дубль уникального индекса). Тогда отвечаем 200 с alreadySaved=true.
    let isNew = false;
    try {
      await SavedArticle.create({ userId, articleId: article._id });
      isNew = true;
    } catch (e: unknown) {
      // 11000 — DuplicateKey. Любая другая ошибка — пробрасываем выше.
      if (
        e &&
        typeof e === 'object' &&
        'code' in e &&
        (e as { code: number }).code === 11000
      ) {
        isNew = false;
      } else {
        throw e;
      }
    }

    // 3. Если закладка действительно новая — пишем событие save и обновляем веса.
    //    На повторный POST просто говорим «уже сохранено» без побочных эффектов.
    if (!isNew) {
      return res.json({ ok: true, alreadySaved: true });
    }

    await Event.create({
      userId,
      articleId: article._id,
      sourceId: article.sourceId,
      kind: 'save',
      topics: article.topics,
    });

    // Свежий save — новая точка для taste-вектора, чистим кэш.
    invalidateTasteCache(userId);

    const delta = EVENT_DELTA.save;

    // Вес источника.
    const source = await Source.findById(article.sourceId);
    if (source) {
      source.weight = applyDelta(source.weight, delta);
      await source.save();
    }

    // Режим интересов пользователя. В manual — TopicWeight не трогаем
    // (см. подробный комментарий в routes/events.ts), Event и Source.weight
    // обновляются в обоих режимах.
    const user = await User.findById(userId).select({ interestMode: 1 }).lean();
    const interestMode = user?.interestMode ?? 'auto';

    const affectedTopics: string[] = [];
    if (interestMode === 'auto') {
      // Веса тем (upsert — создаём, если не было). Заглушённые темы
      // (muted=true) пропускаем — пользователь явно их удалил.
      for (const topic of article.topics) {
        const existing = await TopicWeight.findOne({ userId, topic });
        if (existing) {
          if (existing.muted) continue;
          existing.weight = applyDelta(existing.weight, delta);
          await existing.save();
          affectedTopics.push(topic);
        } else {
          await TopicWeight.create({
            userId,
            topic,
            // 0.5 — нейтральная база, плюс первый сигнал.
            weight: applyDelta(0.5, delta),
          });
          affectedTopics.push(topic);
        }
      }
    }

    res.json({
      ok: true,
      alreadySaved: false,
      newSourceWeight: source?.weight,
      affectedTopics,
      interestMode,
    });
  } catch (err) {
    console.error('[POST /saved/:articleId]', err);
    res.status(500).json({ error: 'Не удалось сохранить статью' });
  }
});

/**
 * DELETE /saved
 *
 * «Архивировать всё» — массовое удаление ВСЕХ закладок пользователя
 * (CLAUDE.md 6.6). Семантика «архива» в дизайн-прототипе не уточнена;
 * мы трактуем его как полный сброс списка «прочитать позже». Подтверждение
 * собирает фронт через ArchiveAllModal, бэк просто выполняет операцию.
 *
 * НЕ пишет события и НЕ меняет веса (как и одиночный DELETE /:articleId):
 * пользователь решил очистить ящик «отложенного», это UI-жест, не сигнал
 * к модели. Если кто-то «случайно» снёс важное — он сам отметит save
 * заново из ленты, и веса вернутся естественным путём.
 *
 * Возвращает число фактически удалённых записей — фронт может показать
 * «архивировано: N».
 */
router.delete('/', async (req, res) => {
  try {
    const userId = req.user!.id;
    const result = await SavedArticle.deleteMany({ userId });
    res.json({ ok: true, removed: result.deletedCount });
  } catch (err) {
    console.error('[DELETE /saved]', err);
    res.status(500).json({ error: 'Не удалось архивировать закладки' });
  }
});

/**
 * DELETE /saved/:articleId
 *
 * Убирает статью из закладок. Не пишет событие и не меняет веса:
 * «передумал откладывать» — это UI-действие, а не отрицательная
 * оценка контента. Если хочется наказывать модель за такие случаи —
 * это отдельный академический вопрос, и пока решили обходиться без.
 */
router.delete('/:articleId', async (req, res) => {
  try {
    const { articleId } = req.params;
    const userId = req.user!.id;

    if (!mongoose.isValidObjectId(articleId)) {
      return res.status(400).json({ error: 'Некорректный articleId' });
    }

    const result = await SavedArticle.deleteOne({ userId, articleId });

    // 200 даже если закладки не было — DELETE идемпотентен по REST-этикету.
    res.json({ ok: true, removed: result.deletedCount > 0 });
  } catch (err) {
    console.error('[DELETE /saved/:articleId]', err);
    res.status(500).json({ error: 'Не удалось убрать из сохранённого' });
  }
});

export default router;
