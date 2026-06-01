// =====================================================================
// Роут /articles — материалы из источников пользователя.
//
// Единственный эндпоинт на данный момент:
//   GET /articles/:id/content   — полный «читабельный» HTML статьи
//
// Используется фронтенд-компонентом ReadingPane (Feed + Saved).
// При первом обращении мы дёргаем ML-сервис (`POST /extract`), чтобы
// получить очищенный HTML, и кешируем результат прямо в документ Article
// (поле `contentHtml`). Все последующие открытия той же статьи берут
// текст из Mongo без обращения к ML и внешнему сайту.
//
// Авторизация:
//   - userId из middleware requireAuth (см. middleware/auth.ts).
//   - Статья должна принадлежать одному из источников пользователя.
//     Иначе 404 — никаких 403 (не «раскрываем» факт существования чужой
//     статьи: для пользователя её просто нет).
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { Article } from '../models/Article.js';
import { Source } from '../models/Source.js';
import { extractContent, ExtractError } from '../services/mlClient.js';

const router = Router();

/**
 * GET /articles/:id/content
 *
 * Возвращает HTML статьи для Reading pane.
 *
 * Поведение:
 *   1. Проверяем валидность ObjectId и наличие статьи.
 *   2. Проверяем, что её sourceId принадлежит пользователю (горизонтальная
 *      авторизация). Без этого по знанию articleId можно было бы прочесть
 *      любую статью в базе.
 *   3. Если `contentHtml` уже сохранён — отдаём его (быстрый путь).
 *   4. Иначе — дёргаем ML `POST /extract` по `article.url`, сохраняем
 *      результат и отдаём.
 *
 * Ответ:
 *   { html, readingTimeMin, lang, cached, fetchedAt }
 *
 *   cached=true  → текст пришёл из Mongo (без ML-вызова в этот раз)
 *   cached=false → текст только что извлечён и сохранён
 *
 * Коды ошибок:
 *   400 — неверный articleId
 *   404 — статья не найдена ИЛИ принадлежит чужому источнику
 *   422 — страница не поддаётся извлечению (JS-only сайт, paywall,
 *         403 от источника). UI Reading pane на 422 показывает кнопку
 *         «Открыть оригинал в браузере» — это нормальный исход.
 *   502 — ML-сервис недоступен или ответил 5xx
 *   500 — внутренняя ошибка
 */
router.get('/:id/content', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Некорректный id статьи' });
    }

    // Тащим статью вместе с тяжёлым полем contentHtml, чтобы за один
    // запрос понять: есть кеш или нужно дёргать ML.
    const article = await Article.findById(id).select('+contentHtml');
    if (!article) {
      return res.status(404).json({ error: 'Статья не найдена' });
    }

    // Горизонтальная авторизация: статья доступна только если её источник
    // принадлежит текущему пользователю. Один лишний запрос за Source —
    // приемлемая цена за безопасность; кешировать тут смысла нет.
    const source = await Source.findOne({ _id: article.sourceId, userId });
    if (!source) {
      return res.status(404).json({ error: 'Статья не найдена' });
    }

    // Быстрый путь: контент уже извлечён ранее.
    if (article.contentHtml) {
      return res.json({
        html: article.contentHtml,
        readingTimeMin: article.readingTimeMin ?? null,
        cached: true,
        fetchedAt: article.contentFetchedAt ?? null,
      });
    }

    // Медленный путь: дёргаем ML. На время одного экстракта окно
    // 20 секунд (см. analyzers/extractor.py); если ML лежит — поймаем
    // на try/catch ниже и отдадим 502.
    let extracted;
    try {
      extracted = await extractContent(article.url);
    } catch (err) {
      if (err instanceof ExtractError) {
        // 422 от ML — страница принципиально не парсится. Пробрасываем
        // как есть: фронт по этому коду покажет fallback «открыть оригинал».
        if (err.status === 422) {
          return res.status(422).json({
            error:
              'Не удалось извлечь основной текст со страницы. ' +
              'Откройте оригинал в браузере.',
          });
        }
        // Остальные коды от ML (5xx, сеть) — это проблема нашей инфры.
        console.error('[GET /articles/:id/content] ML error:', err);
        return res.status(502).json({
          error: 'Сервис извлечения временно недоступен. Попробуйте позже.',
        });
      }
      throw err;
    }

    // Кешируем результат прямо в документ Article. Используем
    // `updateOne`, а не `article.save()`, чтобы избежать гонок с другими
    // полями (например, если параллельно идёт recompute embedding).
    const fetchedAt = new Date();
    await Article.updateOne(
      { _id: article._id },
      {
        $set: {
          contentHtml: extracted.html,
          contentFetchedAt: fetchedAt,
        },
      }
    );

    res.json({
      html: extracted.html,
      readingTimeMin: extracted.readingTimeMin,
      cached: false,
      fetchedAt,
    });
  } catch (err) {
    console.error('[GET /articles/:id/content]', err);
    res.status(500).json({ error: 'Не удалось получить содержимое статьи' });
  }
});

export default router;
