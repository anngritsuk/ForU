// =====================================================================
// Роут /events — приём событий поведения и пересчёт весов.
//
// Это второй «академический» файл после ranking.ts. Здесь видно,
// КАК действия пользователя превращаются в изменения весов:
//
//   1. Фронт шлёт POST /events { articleId, kind: 'click'|'save'|'read' }
//   2. Мы сохраняем Event (для аналитики и истории)
//   3. Достаём статью → её источник и темы
//   4. Прибавляем delta к Source.weight и каждому TopicWeight
//   5. Возвращаем обновлённые веса — фронт может сразу показать изменение
// =====================================================================

import { Router } from 'express';
import { Event, type EventKind } from '../models/Event.js';
import { Article } from '../models/Article.js';
import { Source } from '../models/Source.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { User } from '../models/User.js';
import { HiddenArticle } from '../models/HiddenArticle.js';
import { EVENT_DELTA, applyDelta } from '../services/ranking.js';
import { invalidateTasteCache } from '../services/userTaste.js';

const router = Router();

/**
 * POST /events
 * Body: { articleId: string, kind: 'view' | 'click' | 'save' | 'read' }
 *
 * userId — из middleware requireAuth.
 */
router.post('/', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { articleId, kind } = req.body ?? {};
    if (!articleId || !kind) {
      return res.status(400).json({ error: 'Нужны articleId и kind' });
    }
    if (!['view', 'click', 'save', 'read', 'hide'].includes(kind)) {
      return res.status(400).json({ error: 'Недопустимый kind' });
    }

    // 1. Находим статью — нужны её источник и темы.
    const article = await Article.findById(articleId);
    if (!article) return res.status(404).json({ error: 'Статья не найдена' });

    // 2. Сохраняем сам факт события — для аналитики и истории.
    await Event.create({
      userId,
      articleId: article._id,
      sourceId: article.sourceId,
      kind,
      topics: article.topics,
    });

    // 2.5. Если событие — 'hide', дополнительно делаем upsert в
    //      HiddenArticle. Это «жёсткое скрытие»: статья больше не
    //      появится в /feed (см. models/HiddenArticle.ts). Параллельно
    //      продолжает работать мягкий сигнал ниже — пересчёт весов
    //      источника и тем по EVENT_DELTA.hide.
    //
    //      updateOne с upsert идемпотентен: повторный hide того же
    //      articleId не создаст дубликат благодаря уникальному индексу
    //      (userId, articleId). $setOnInsert хранит hiddenAt первого
    //      нажатия — повторные клики не перезаписывают дату.
    if (kind === 'hide') {
      await HiddenArticle.updateOne(
        { userId, articleId: article._id },
        { $setOnInsert: { sourceId: article.sourceId, hiddenAt: new Date() } },
        { upsert: true }
      );
    }

    // 3. Считаем, насколько меняем веса. view не меняет ничего.
    const delta = EVENT_DELTA[kind as EventKind];
    if (delta === 0) {
      return res.json({ ok: true, delta: 0 });
    }

    // Любое значимое событие (click/save/read) меняет историю
    // поведения, на которой строится taste-вектор. Чистим кэш, чтобы
    // следующий запрос ленты пересчитал вектор и учёл свежий сигнал.
    invalidateTasteCache(userId);

    // 4. Обновляем вес источника. Это происходит в обоих режимах
    //    (auto и manual): SourcesPage — отдельный экран, ручное
    //    управление весами тем не отменяет автоматики по источникам.
    const source = await Source.findById(article.sourceId);
    if (source) {
      source.weight = applyDelta(source.weight, delta);
      await source.save();
    }

    // 5. Достаём режим управления интересами пользователя. В manual
    //    режиме применять delta к TopicWeight нельзя — пользователь
    //    сам управляет весами через слайдеры в InterestsPage; Event
    //    при этом всё равно сохраняется (история отдельно от состояния
    //    — это позволяет в будущем «передумать» и переключиться обратно
    //    в auto без потери данных).
    const user = await User.findById(userId).select({ interestMode: 1 }).lean();
    const interestMode = user?.interestMode ?? 'auto';

    const affectedTopics: string[] = [];
    if (interestMode === 'auto') {
      // Обновляем веса каждой темы статьи (upsert — создаст запись,
      // если её ещё нет). Заглушённые темы (muted=true) пропускаем:
      // пользователь явно удалил их из профиля, и автомат не должен
      // их «воскрешать».
      for (const topic of article.topics) {
        const existing = await TopicWeight.findOne({ userId, topic });
        if (existing) {
          if (existing.muted) continue; // тема заглушена — пропускаем
          existing.weight = applyDelta(existing.weight, delta);
          await existing.save();
          affectedTopics.push(topic);
        } else {
          await TopicWeight.create({
            userId,
            topic,
            // Стартовое значение 0.5 + delta — нейтральная база плюс первый сигнал.
            weight: applyDelta(0.5, delta),
          });
          affectedTopics.push(topic);
        }
      }
    }

    res.json({
      ok: true,
      delta,
      newSourceWeight: source?.weight,
      // В manual режиме affectedTopics будет пустым — это сигнал фронту,
      // что веса тем не менялись (можно не перезапрашивать /interests).
      affectedTopics,
      interestMode,
    });
  } catch (err) {
    console.error('[POST /events]', err);
    res.status(500).json({ error: 'Не удалось обработать событие' });
  }
});

export default router;
