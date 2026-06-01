// =====================================================================
// Middleware requireAdmin — допуск к служебным /admin/* эндпоинтам.
//
// До этой работы /admin/* был защищён только requireAuth — любой
// залогиненный пользователь мог триггернуть applyDailyDecay, бэкфилл
// эмбеддингов, прогон всех уведомлений и т.п. Это нарушает принцип
// наименьших привилегий: ручной cron — операция уровня админа.
//
// Что делает:
//   1. Уже после requireAuth у нас есть req.user.id.
//   2. Достаём документ пользователя, смотрим поле role.
//   3. Если role !== 'admin' — 403 Forbidden.
//   4. Если admin — пропускаем дальше.
//
// Почему 403, а не 404:
//   404 «спрятал бы» сам факт существования /admin-эндпоинтов и
//   считается best practice в публичных API. Но здесь /admin/* —
//   служебные операции, описанные в CLAUDE.md и READE.md проекта;
//   маскировать их бессмысленно, а 403 точнее описывает причину
//   (вы залогинены, но не admin).
//
// Кто становится админом:
//   См. services/adminBootstrap.ts — на старте API проставляет
//   role='admin' пользователям с email из ADMIN_EMAILS (CSV в .env).
//   Это «первый ключ»: при пустом списке доступ к /admin/* у всех
//   закрыт, что согласуется с принципом «defaults secure».
// =====================================================================

import type { Request, Response, NextFunction } from 'express';
import { User } from '../models/User.js';

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  // requireAuth должен сработать раньше — без него req.user не будет,
  // и мы вылетаем 401. Это страховка: в index.ts оба middleware
  // навешаны в правильном порядке, но если кто-то однажды напишет
  // app.use('/admin', requireAdmin, ...) без requireAuth — лучше
  // получить вменяемый 401, чем падать в `req.user!.id`.
  if (!req.user?.id) {
    return res.status(401).json({ error: 'Не авторизован' });
  }

  try {
    const user = await User.findById(req.user.id).select('role').lean();
    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Нужны права администратора' });
    }
    next();
  } catch (err) {
    console.error('[requireAdmin]', err);
    res.status(500).json({ error: 'Не удалось проверить права доступа' });
  }
}
