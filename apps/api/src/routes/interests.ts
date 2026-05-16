// =====================================================================
// Роут профиля интересов — веса тем текущего пользователя.
//
//   GET /interests — список тем, отсортированных по убыванию веса
//
// Веса обновляются в routes/events.ts при каждом поведенческом событии.
// Этот эндпоинт нужен экрану «Профиль интересов» и Sidebar (точки тем).
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { TopicWeight } from '../models/TopicWeight.js';

const router = Router();

/** Временный mock userId — потом из middleware авторизации. */
const MOCK_USER_ID = new mongoose.Types.ObjectId('000000000000000000000001');

/**
 * GET /interests — все веса тем пользователя, по убыванию веса.
 * Возвращает пустой массив, если пользователь ещё не накопил историю.
 */
router.get('/', async (_req, res) => {
  try {
    const weights = await TopicWeight.find({ userId: MOCK_USER_ID })
      .sort({ weight: -1 })
      .lean();
    res.json(weights);
  } catch (err) {
    console.error('[GET /interests]', err);
    res.status(500).json({ error: 'Не удалось загрузить профиль интересов' });
  }
});

export default router;
