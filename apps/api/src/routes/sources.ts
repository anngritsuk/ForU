// =====================================================================
// Роуты для управления источниками: список, добавление, удаление,
// и принудительное обновление (дёргаем Python-парсер).
//
//   GET    /sources       — список источников пользователя
//   POST   /sources       — добавить источник
//   DELETE /sources/:id   — удалить источник
//   POST   /sources/:id/refresh — выкачать свежие статьи
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { Source } from '../models/Source.js';
import { Article } from '../models/Article.js';
import { parseSource } from '../services/mlClient.js';

const router = Router();

/** Временный mock userId — потом из middleware. */
const MOCK_USER_ID = new mongoose.Types.ObjectId('000000000000000000000001');

/**
 * GET /sources — список всех источников текущего пользователя.
 */
router.get('/', async (_req, res) => {
  const items = await Source.find({ userId: MOCK_USER_ID }).sort({ createdAt: -1 }).lean();
  res.json(items);
});

/**
 * POST /sources — добавление нового источника.
 * Body: { name, url, kind }
 */
router.post('/', async (req, res) => {
  try {
    const { name, url, kind = 'rss' } = req.body ?? {};
    if (!name || !url) {
      return res.status(400).json({ error: 'Нужны поля name и url' });
    }

    const source = await Source.create({
      userId: MOCK_USER_ID,
      name,
      url,
      kind,
    });

    res.status(201).json(source);
  } catch (err: any) {
    // Mongoose выкидывает E11000 при нарушении уникального индекса (userId, url).
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Этот источник уже добавлен' });
    }
    console.error('[POST /sources]', err);
    res.status(500).json({ error: 'Не удалось добавить источник' });
  }
});

/**
 * DELETE /sources/:id — удаление источника.
 * Заодно удаляем связанные статьи, чтобы лента не показывала «осиротевшие» материалы.
 */
router.delete('/:id', async (req, res) => {
  try {
    const id = new mongoose.Types.ObjectId(req.params.id);
    await Source.deleteOne({ _id: id, userId: MOCK_USER_ID });
    await Article.deleteMany({ sourceId: id });
    res.status(204).send();
  } catch (err) {
    console.error('[DELETE /sources/:id]', err);
    res.status(500).json({ error: 'Не удалось удалить источник' });
  }
});

/**
 * POST /sources/:id/refresh — принудительный пулл свежих статей через ML-сервис.
 * На предзащите запускается из UI кнопкой «Обновить».
 * После защиты этот же код будет вызываться периодически по расписанию.
 */
router.post('/:id/refresh', async (req, res) => {
  try {
    const source = await Source.findOne({
      _id: req.params.id,
      userId: MOCK_USER_ID,
    });
    if (!source) return res.status(404).json({ error: 'Источник не найден' });

    // Дёргаем Python-сервис.
    const parsed = await parseSource(source.url, source.kind);

    // Сохраняем статьи. Используем upsert по (sourceId, externalId),
    // чтобы повторный refresh не плодил дубликаты.
    let inserted = 0;
    for (const p of parsed) {
      const result = await Article.updateOne(
        { sourceId: source._id, externalId: p.externalId },
        {
          $setOnInsert: {
            sourceId: source._id,
            externalId: p.externalId,
            title: p.title,
            snippet: p.snippet,
            url: p.url,
            publishedAt: new Date(p.publishedAt),
            topics: p.topics,
            readingTimeMin: p.readingTimeMin,
          },
        },
        { upsert: true }
      );
      if (result.upsertedCount > 0) inserted++;
    }

    // Обновляем статус источника.
    source.status = 'ok';
    source.lastFetchedAt = new Date();
    await source.save();

    res.json({ parsed: parsed.length, inserted });
  } catch (err: any) {
    console.error('[POST /sources/:id/refresh]', err);
    // Помечаем источник как сломанный, чтобы UI показал «ошибка».
    await Source.updateOne(
      { _id: req.params.id, userId: MOCK_USER_ID },
      { status: 'error' }
    );
    res.status(500).json({ error: err.message ?? 'Не удалось обновить источник' });
  }
});

export default router;
