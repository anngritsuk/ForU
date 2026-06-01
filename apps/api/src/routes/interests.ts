// =====================================================================
// Роут профиля интересов — веса тем текущего пользователя.
//
//   GET    /interests             — список тем (только активные, без muted)
//   POST   /interests/explicit    — задать стартовые темы (онбординг регистрации)
//   PATCH  /interests/auto-mode   — переключить режим 'auto' ↔ 'manual'
//   PATCH  /interests/:topic      — прямая правка веса (для ручного режима)
//   DELETE /interests/:topic      — soft-delete темы (muted=true)
//
// Веса обновляются в routes/events.ts при каждом поведенческом событии —
// но только в режиме 'auto'. В режиме 'manual' автомат не трогает темы,
// только пишет Event-записи (история отдельно от состояния).
//
// Этот эндпоинт нужен экрану «Профиль интересов» и Sidebar (точки тем).
// =====================================================================

import { Router } from 'express';
import { TopicWeight } from '../models/TopicWeight.js';
import { User, type InterestMode } from '../models/User.js';

const router = Router();

/**
 * Стартовый вес для тем, выбранных пользователем явно при регистрации.
 * Значение 0.7 — «горячая» зона по «температурной» шкале интерфейса
 * (см. preview/12-weight-motif.html и InterestsPage.barClass): такие
 * темы сразу попадают в «активные» и заметно влияют на ранжирование.
 * Дальше веса могут расти (EVENT_DELTA) или затухать (DAILY_DECAY = 0.99).
 */
const EXPLICIT_INITIAL_WEIGHT = 0.7;
/** Защитный потолок, чтобы один запрос не положил в БД сотни строк. */
const MAX_EXPLICIT_TOPICS = 30;
/** Лимит длины одной темы — отсечь мусорные строки и попытки переполнить индекс. */
const MAX_TOPIC_LENGTH = 80;

/**
 * GET /interests — все веса тем пользователя, по убыванию веса.
 *
 * Возвращает только «активные» темы (muted=false). Заглушённые темы
 * остаются в БД (soft-delete), но не показываются в UI и не учитываются
 * в формуле ранжирования (см. routes/feed.ts, services/ranking.ts).
 *
 * userId — из middleware requireAuth.
 */
router.get('/', async (req, res) => {
  try {
    const weights = await TopicWeight.find({
      userId: req.user!.id,
      muted: { $ne: true }, // $ne ловит и false, и отсутствующее поле (для старых записей)
    })
      .sort({ weight: -1 })
      .lean();
    res.json(weights);
  } catch (err) {
    console.error('[GET /interests]', err);
    res.status(500).json({ error: 'Не удалось загрузить профиль интересов' });
  }
});

/**
 * POST /interests/explicit
 * Body: { topics: string[] }
 *
 * Записывает темы, выбранные пользователем явно (на втором шаге
 * регистрации, в сетке чипов). Каждая тема нормализуется (lowercase + trim)
 * и сохраняется как TopicWeight с explicit:true и стартовым весом 0.7.
 *
 * Идемпотентность:
 * - Если такой темы у пользователя ещё нет — создаём с weight=0.7.
 * - Если есть — НЕ перетираем накопленный вес (он мог уже отличаться
 *   от стартового благодаря поведенческим событиям), но проставляем
 *   explicit=true и сбрасываем muted=false. Это и канал восстановления
 *   удалённой темы: повторное добавление через «Расширить интересы»
 *   возвращает тему в активный список.
 *
 * Возвращает количество созданных и обновлённых документов — фронту это
 * не нужно, но полезно для отладки и интеграционных проверок curl.
 */
router.post('/explicit', async (req, res) => {
  try {
    const { topics } = req.body ?? {};

    if (!Array.isArray(topics)) {
      return res.status(400).json({ error: 'Нужен массив topics' });
    }

    // Санация входа: типы → строка, нормализация регистра/пробелов,
    // отсев пустых/слишком длинных и дедупликация. Тяжёлая работа делается
    // здесь, а не в Mongo, чтобы upsert не падал на дубликатах внутри
    // одного запроса (bulkWrite не любит коллизии по уникальному индексу).
    const normalized = Array.from(
      new Set(
        topics
          .map((t) => (typeof t === 'string' ? t.toLowerCase().trim() : ''))
          .filter((t) => t.length > 0 && t.length <= MAX_TOPIC_LENGTH)
      )
    ).slice(0, MAX_EXPLICIT_TOPICS);

    if (normalized.length === 0) {
      // Пустой запрос — это валидный случай (пользователь нажал «Пропустить»),
      // отвечаем 200, а не 400: бэк ничего не делает, но и не ругается.
      return res.json({ created: 0, updated: 0, topics: [] });
    }

    const userId = req.user!.id;

    // bulkWrite — один сетевой round-trip к Mongo на N upsert-операций.
    // $setOnInsert: ставит вес только при создании; $set: всегда отмечает
    // тему как explicit (даже если она уже существовала из истории) и
    // снимает muted-флаг — это канал восстановления заглушённой темы.
    const ops = normalized.map((topic) => ({
      updateOne: {
        filter: { userId, topic },
        update: {
          $setOnInsert: { userId, topic, weight: EXPLICIT_INITIAL_WEIGHT },
          $set: { explicit: true, muted: false },
        },
        upsert: true,
      },
    }));

    const result = await TopicWeight.bulkWrite(ops);

    res.status(201).json({
      created: result.upsertedCount,
      updated: result.modifiedCount,
      topics: normalized,
    });
  } catch (err) {
    console.error('[POST /interests/explicit]', err);
    res.status(500).json({ error: 'Не удалось сохранить интересы' });
  }
});

/**
 * GET /interests/muted
 *
 * Список «тихих тем» пользователя — TopicWeight с muted=true. Используется
 * в табе «Чтение» в ProfilePage (CLAUDE.md 6.8): эти темы существуют в
 * профиле (вес не сброшен, история есть), но фильтр в /feed и в формуле
 * ранжирования их пропускает.
 *
 * Семантически «тихая тема» = «удалённая тема» в InterestsPage — это
 * один и тот же флаг muted. Просто два разных UI-инициатора:
 *   - InterestsPage → «×» рядом со слайдером темы (DELETE /:topic)
 *   - ProfilePage   → «+ Добавить» в секции тихих тем (POST /mute)
 *
 * Канал восстановления — DELETE /interests/mute/:topic (отдельный от
 * POST /interests/explicit, чтобы «вернуть из тихих» не делало тему
 * автоматически explicit и не подтягивало её в активные).
 */
router.get('/muted', async (req, res) => {
  try {
    const topics = await TopicWeight.find({
      userId: req.user!.id,
      muted: true,
    })
      .sort({ updatedAt: -1 })
      .lean();
    res.json(topics);
  } catch (err) {
    console.error('[GET /interests/muted]', err);
    res.status(500).json({ error: 'Не удалось загрузить тихие темы' });
  }
});

/**
 * POST /interests/mute
 * Body: { topic: string }
 *
 * Добавить тему в «тихие». Если темы у пользователя ещё нет — создаём
 * с muted=true и нейтральным весом 0.5 (тема в любом случае не учитывается
 * в формуле, конкретное число несущественно). Если есть — выставляем
 * muted=true, вес не трогаем (история накопленного сигнала остаётся).
 */
router.post('/mute', async (req, res) => {
  try {
    const raw = req.body?.topic;
    if (typeof raw !== 'string') {
      return res.status(400).json({ error: 'Нужен topic (строка)' });
    }
    const topic = raw.toLowerCase().trim();
    if (!topic || topic.length > MAX_TOPIC_LENGTH) {
      return res.status(400).json({ error: 'Некорректная тема' });
    }

    const result = await TopicWeight.findOneAndUpdate(
      { userId: req.user!.id, topic },
      {
        $setOnInsert: { userId: req.user!.id, topic, weight: 0.5, explicit: false },
        $set: { muted: true },
      },
      { upsert: true, new: true }
    ).lean();

    res.status(201).json(result);
  } catch (err) {
    console.error('[POST /interests/mute]', err);
    res.status(500).json({ error: 'Не удалось добавить тихую тему' });
  }
});

/**
 * DELETE /interests/mute/:topic
 *
 * Убрать тему из «тихих» — снимает muted=false. Намеренно НЕ меняет
 * explicit (в отличие от POST /interests/explicit, который при сбросе
 * muted ещё и помечает тему как явно выбранную пользователем). Это
 * семантически правильно: «убрать из тихих» — это «верни как было до
 * заглушения», а не «сделай активной с весом 0.7».
 *
 * Если темы нет в БД — отвечаем 404, фронт покажет, что нечего убирать.
 */
router.delete('/mute/:topic', async (req, res) => {
  try {
    const rawTopic = req.params.topic;
    const topic = decodeURIComponent(rawTopic).toLowerCase().trim();
    if (!topic) {
      return res.status(400).json({ error: 'Некорректная тема' });
    }

    const updated = await TopicWeight.findOneAndUpdate(
      { userId: req.user!.id, topic },
      { $set: { muted: false } },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Тема не найдена' });

    res.json({ ok: true, topic });
  } catch (err) {
    console.error('[DELETE /interests/mute/:topic]', err);
    res.status(500).json({ error: 'Не удалось снять флаг с темы' });
  }
});

/**
 * PATCH /interests/auto-mode
 * Body: { mode: 'auto' | 'manual' }
 *
 * Переключает режим управления профилем интересов. См. описание в
 * models/User.ts → InterestMode и комментарий в routes/events.ts.
 *
 * Сам поведенческий цикл (запись Event) работает в обоих режимах —
 * для аналитики и истории. Меняется только то, обновляются ли
 * TopicWeight.weight автоматически.
 */
router.patch('/auto-mode', async (req, res) => {
  try {
    const { mode } = req.body ?? {};
    if (mode !== 'auto' && mode !== 'manual') {
      return res.status(400).json({ error: 'mode должен быть "auto" или "manual"' });
    }

    const user = await User.findByIdAndUpdate(
      req.user!.id,
      { interestMode: mode as InterestMode },
      { new: true }
    ).lean();
    if (!user) return res.status(404).json({ error: 'Пользователь не найден' });

    res.json({ interestMode: user.interestMode });
  } catch (err) {
    console.error('[PATCH /interests/auto-mode]', err);
    res.status(500).json({ error: 'Не удалось переключить режим' });
  }
});

/**
 * PATCH /interests/:topic
 * Body: { weight: number }
 *
 * Прямая правка веса темы — основной канал «ручного» режима. Тема
 * идентифицируется через URL-параметр (нормализуется в lowercase + trim,
 * чтобы совпасть с тем, как ключи хранятся в БД).
 *
 * Намеренно НЕ требуем interestMode='manual' на стороне бэка: фронт в
 * auto-режиме делает слайдеры disabled, поэтому реальных запросов не
 * полетит. Если кто-то всё-таки дёрнет PATCH в auto — бэк выполнит
 * правку (одноразовая корректировка не сломает модель, ну а следующий
 * click/save этой темы её перепишет — это поведение «как должно быть»
 * для auto-режима).
 */
router.patch('/:topic', async (req, res) => {
  try {
    const rawTopic = req.params.topic;
    const topic = decodeURIComponent(rawTopic).toLowerCase().trim();
    if (!topic || topic.length > MAX_TOPIC_LENGTH) {
      return res.status(400).json({ error: 'Некорректная тема' });
    }

    const { weight } = req.body ?? {};
    if (typeof weight !== 'number' || !Number.isFinite(weight)) {
      return res.status(400).json({ error: 'weight должен быть числом' });
    }
    // Клампим на бэке тоже — фронт может прислать что угодно, схема ругнётся,
    // но человекочитаемое сообщение лучше, чем 500 от validation.
    const clamped = Math.max(0, Math.min(1, weight));

    const updated = await TopicWeight.findOneAndUpdate(
      { userId: req.user!.id, topic },
      { $set: { weight: clamped } },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Тема не найдена' });

    res.json(updated);
  } catch (err) {
    console.error('[PATCH /interests/:topic]', err);
    res.status(500).json({ error: 'Не удалось обновить вес темы' });
  }
});

/**
 * DELETE /interests/:topic
 * Soft-delete темы: muted=true. Документ в Mongo остаётся, чтобы:
 *   - сохранить историю в WeightSnapshot (точки на line-chart не «оборвутся»),
 *   - не разрешить автомату вернуть тему обратно при следующем click/save
 *     (events.ts проверяет muted и пропускает заглушённые темы).
 *
 * Восстановить тему можно через POST /interests/explicit (повторно
 * добавить её — флаг muted сбросится в false).
 */
router.delete('/:topic', async (req, res) => {
  try {
    const rawTopic = req.params.topic;
    const topic = decodeURIComponent(rawTopic).toLowerCase().trim();
    if (!topic) {
      return res.status(400).json({ error: 'Некорректная тема' });
    }

    const updated = await TopicWeight.findOneAndUpdate(
      { userId: req.user!.id, topic },
      { $set: { muted: true } },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Тема не найдена' });

    res.json({ ok: true, topic });
  } catch (err) {
    console.error('[DELETE /interests/:topic]', err);
    res.status(500).json({ error: 'Не удалось удалить тему' });
  }
});

export default router;
