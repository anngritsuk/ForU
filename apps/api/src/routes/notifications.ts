// =====================================================================
// Роуты уведомлений.
//
//   GET    /notifications/settings           — получить настройки таба «Уведомления»
//   PATCH  /notifications/settings           — частичное обновление настроек
//   GET    /notifications?limit&unreadOnly   — список in-app уведомлений
//   GET    /notifications/unread-count       — счётчик непрочитанных (для bell-badge)
//   POST   /notifications/:id/read           — пометить одно как прочитанное
//   POST   /notifications/read-all           — пометить все как прочитанные
//   DELETE /notifications/:id                — удалить уведомление (мягкого
//                                              удаления нет — оно одноразовое)
//
// Все эндпоинты защищены общим requireAuth (см. index.ts).
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { Notification } from '../models/Notification.js';
import {
  User,
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
  type NotificationChannel,
} from '../models/User.js';

const router = Router();

/**
 * GET /notifications/settings
 *
 * Текущие настройки таба «Уведомления» (CLAUDE.md 6.8) — что включено,
 * куда доставлять. Если у пользователя поля ещё не было в БД (старый
 * аккаунт), мерджим с дефолтами и возвращаем валидный объект.
 */
router.get('/settings', async (req, res) => {
  try {
    const user = await User.findById(req.user!.id).select('notifications').lean();
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    const settings: NotificationSettings = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      ...(user.notifications ?? {}),
    };
    res.json(settings);
  } catch (err) {
    console.error('[GET /notifications/settings]', err);
    res.status(500).json({ error: 'Не удалось загрузить настройки' });
  }
});

/**
 * PATCH /notifications/settings
 * Body: Partial<NotificationSettings>
 *
 * Частичное обновление. Каждое поле валидируется отдельно — фронт может
 * прислать любое подмножество. Возвращает полные настройки (с дефолтами).
 */
router.patch('/settings', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Partial<NotificationSettings>;
    const update: Record<string, unknown> = {};

    if (body.daily !== undefined) {
      if (typeof body.daily !== 'boolean') {
        return res.status(400).json({ error: 'daily должен быть boolean' });
      }
      update['notifications.daily'] = body.daily;
    }
    if (body.weekly !== undefined) {
      if (typeof body.weekly !== 'boolean') {
        return res.status(400).json({ error: 'weekly должен быть boolean' });
      }
      update['notifications.weekly'] = body.weekly;
    }
    if (body.sourceProblems !== undefined) {
      if (typeof body.sourceProblems !== 'boolean') {
        return res.status(400).json({ error: 'sourceProblems должен быть boolean' });
      }
      update['notifications.sourceProblems'] = body.sourceProblems;
    }
    if (body.weightChange !== undefined) {
      if (typeof body.weightChange !== 'boolean') {
        return res.status(400).json({ error: 'weightChange должен быть boolean' });
      }
      update['notifications.weightChange'] = body.weightChange;
    }
    if (body.channel !== undefined) {
      const valid: NotificationChannel[] = ['email', 'inapp', 'both'];
      if (!valid.includes(body.channel as NotificationChannel)) {
        return res.status(400).json({ error: 'channel должен быть email/inapp/both' });
      }
      update['notifications.channel'] = body.channel;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'Нечего обновлять' });
    }

    const user = await User.findByIdAndUpdate(
      req.user!.id,
      { $set: update },
      { new: true }
    )
      .select('notifications')
      .lean();
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });

    const settings: NotificationSettings = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      ...(user.notifications ?? {}),
    };
    res.json(settings);
  } catch (err) {
    console.error('[PATCH /notifications/settings]', err);
    res.status(500).json({ error: 'Не удалось обновить настройки' });
  }
});

/**
 * GET /notifications?limit&unreadOnly
 *
 * Список in-app уведомлений пользователя, отсортированный по createdAt:-1.
 * Используется в bell-dropdown в Sidebar.
 *
 * Параметры:
 *   limit       — сколько вернуть (по умолчанию 30, максимум 100)
 *   unreadOnly  — 'true' → только непрочитанные (для счётчика-полезного режима)
 */
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 30), 1), 100);
    const unreadOnly = String(req.query.unreadOnly ?? '') === 'true';

    const filter: Record<string, unknown> = { userId: req.user!.id };
    if (unreadOnly) filter.read = false;

    const items = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    res.json(items);
  } catch (err) {
    console.error('[GET /notifications]', err);
    res.status(500).json({ error: 'Не удалось загрузить уведомления' });
  }
});

/**
 * GET /notifications/unread-count
 *
 * Только число непрочитанных. Отдельный лёгкий эндпоинт для bell-badge —
 * вызывается часто (на каждый монтаж Sidebar), и тащить полный список
 * было бы расточительно.
 */
router.get('/unread-count', async (req, res) => {
  try {
    const count = await Notification.countDocuments({
      userId: req.user!.id,
      read: false,
    });
    res.json({ count });
  } catch (err) {
    console.error('[GET /notifications/unread-count]', err);
    res.status(500).json({ error: 'Не удалось получить счётчик' });
  }
});

/**
 * POST /notifications/:id/read
 *
 * Пометить уведомление как прочитанное. Идемпотентно: повторный вызов
 * на уже прочитанной записи отдаёт `{ ok: true }` без побочных эффектов.
 *
 * Авторизация горизонтальная: меняем только если уведомление принадлежит
 * текущему пользователю. Иначе 404 — не подтверждаем существование чужого.
 */
router.post('/:id/read', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Некорректный id' });
    }

    const updated = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user!.id },
      { $set: { read: true } },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Уведомление не найдено' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /notifications/:id/read]', err);
    res.status(500).json({ error: 'Не удалось пометить как прочитанное' });
  }
});

/**
 * POST /notifications/read-all
 *
 * Пометить все непрочитанные как прочитанные. Возвращает число
 * затронутых записей — UI может показать «прочитано: 5».
 */
router.post('/read-all', async (req, res) => {
  try {
    const result = await Notification.updateMany(
      { userId: req.user!.id, read: false },
      { $set: { read: true } }
    );
    res.json({ ok: true, modified: result.modifiedCount });
  } catch (err) {
    console.error('[POST /notifications/read-all]', err);
    res.status(500).json({ error: 'Не удалось пометить все как прочитанные' });
  }
});

/**
 * DELETE /notifications/:id
 * Жёсткое удаление уведомления (soft-delete не нужен — это «снимок»,
 * не сущность с историей).
 */
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Некорректный id' });
    }
    const result = await Notification.deleteOne({
      _id: id,
      userId: req.user!.id,
    });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Уведомление не найдено' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /notifications/:id]', err);
    res.status(500).json({ error: 'Не удалось удалить уведомление' });
  }
});

export default router;
