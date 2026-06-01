// =====================================================================
// Роут /hidden — жёстко скрытые пользователем статьи.
//
// Эндпоинты:
//   GET    /hidden               — список скрытых как FeedItem[] (свежее сверху)
//   DELETE /hidden               — массовое восстановление (clear all)
//   DELETE /hidden/:articleId    — вернуть конкретную статью в ленту
//
// Почему отдельный роут, а не «расширение /events»:
//   POST /events { kind: 'hide' } — это «событие случилось», семантика
//   write-once: журнал не редактируется. А «отменить скрытие» — это
//   управление состоянием HiddenArticle, что концептуально симметрично
//   /saved (управление SavedArticle). Поэтому отдельный CRUD-роут.
//
// POST для «скрыть» намеренно НЕ добавляем — точка входа осталась
// /events { kind: 'hide' }, чтобы сохранилась атомарность «один сигнал
// → запись Event + обновление весов + upsert HiddenArticle». См.
// routes/events.ts: блок «2.5. Если событие — 'hide', ... upsert».
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { HiddenArticle } from '../models/HiddenArticle.js';
import { Article } from '../models/Article.js';
import { Source } from '../models/Source.js';

const router = Router();

/**
 * GET /hidden
 *
 * Список скрытых статей пользователя в формате FeedItem[]. Сортируется
 * по hiddenAt по убыванию — «недавно скрыл сверху». На фронте служит
 * базой для будущего экрана «Скрытые» / секции в InterestsPage, где
 * можно посмотреть и при желании вернуть статью.
 *
 * userId — из middleware requireAuth.
 */
router.get('/', async (req, res) => {
  try {
    const userId = req.user!.id;

    const hidden = await HiddenArticle.find({ userId })
      .sort({ hiddenAt: -1 })
      .lean();

    if (hidden.length === 0) return res.json([]);

    // Подтягиваем статьи + источники одним батчем — N+1 не нужен.
    const articleIds = hidden.map((h) => h.articleId);
    const articles = await Article.find({ _id: { $in: articleIds } }).lean();
    const articlesById: Record<string, (typeof articles)[number]> = {};
    for (const a of articles) articlesById[String(a._id)] = a;

    const sourceIds = Array.from(new Set(articles.map((a) => String(a.sourceId))));
    const sources = await Source.find({
      _id: { $in: sourceIds.map((id) => new mongoose.Types.ObjectId(id)) },
    }).lean();
    const sourceNames: Record<string, string> = {};
    for (const s of sources) sourceNames[String(s._id)] = s.name;

    // Собираем ответ в порядке `hiddenAt desc`. Если статья исчезла
    // из articles (источник удалили, и каскад прошёл) — запись скрытия
    // тоже потеряла смысл, но мы её здесь просто пропускаем (физическая
    // очистка идёт каскадом в routes/sources.ts при DELETE).
    const items = hidden
      .map((h) => {
        const a = articlesById[String(h.articleId)];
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
          // score=1 — для совместимости с FeedItem на фронте. На экране
          // «Скрытые» он визуально не имеет смысла, ember-индикатор можно
          // вообще не показывать.
          score: 1,
          hiddenAt: h.hiddenAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json(items);
  } catch (err) {
    console.error('[GET /hidden]', err);
    res.status(500).json({ error: 'Не удалось загрузить скрытое' });
  }
});

/**
 * DELETE /hidden
 *
 * Массовое восстановление: убрать все записи HiddenArticle пользователя.
 * Статьи начинают снова появляться в /feed (если ещё актуальны по
 * publishedAt). Не пишет событий и не меняет весов: это UI-жест
 * «передумал скрывать вообще всё», а не сигнал к модели.
 *
 * Накопленные веса от прошлых Event{kind:'hide'} остаются (история
 * отдельно от состояния) — это намеренно. Если пользователь скрывал
 * статьи плохого источника, источник всё равно будет ранжироваться
 * ниже, но конкретные статьи смогут вернуться в выдачу.
 */
router.delete('/', async (req, res) => {
  try {
    const userId = req.user!.id;
    const result = await HiddenArticle.deleteMany({ userId });
    res.json({ ok: true, removed: result.deletedCount });
  } catch (err) {
    console.error('[DELETE /hidden]', err);
    res.status(500).json({ error: 'Не удалось восстановить скрытое' });
  }
});

/**
 * DELETE /hidden/:articleId
 *
 * Вернуть одну конкретную статью в ленту. Идемпотентно по REST-этикету:
 * 200 даже если записи не было. Накопленный негативный сигнал от
 * прошлого Event{kind:'hide'} НЕ откатывается — он по-прежнему понизил
 * источник и темы (clamp в applyDelta защитил от отрицательных весов).
 * Это сознательный отказ от «полной обратимости»: пользователь нажал
 * «Скрыть», модель уже впитала сигнал; восстановление — это «верни
 * статью в выдачу», а не «забудь, что я её прятал».
 */
router.delete('/:articleId', async (req, res) => {
  try {
    const { articleId } = req.params;
    const userId = req.user!.id;

    if (!mongoose.isValidObjectId(articleId)) {
      return res.status(400).json({ error: 'Некорректный articleId' });
    }

    const result = await HiddenArticle.deleteOne({ userId, articleId });
    res.json({ ok: true, removed: result.deletedCount > 0 });
  } catch (err) {
    console.error('[DELETE /hidden/:articleId]', err);
    res.status(500).json({ error: 'Не удалось вернуть статью' });
  }
});

export default router;
