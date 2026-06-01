// =====================================================================
// Точка входа Node.js API.
//
// Что происходит при старте:
//   1. Подключаемся к MongoDB
//   2. Создаём Express-приложение
//   3. Подключаем CORS (фронт на :5173 шлёт запросы на :4000)
//   4. Парсим JSON в теле запросов
//   5. Подключаем роуты
//   6. Регистрируем cron-задачи (ежедневное затухание весов)
//   7. Слушаем порт из конфига
//
// Запуск: npm run dev (из apps/api) или npm run api (из корня)
// =====================================================================

import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import { config } from './config.js';
import { connectDB } from './db.js';
import authRoutes from './routes/auth.js';
import feedRoutes from './routes/feed.js';
import sourcesRoutes, { publicSourcesRouter } from './routes/sources.js';
import eventsRoutes from './routes/events.js';
import interestsRoutes from './routes/interests.js';
import savedRoutes from './routes/saved.js';
import analyticsRoutes from './routes/analytics.js';
import articlesRoutes from './routes/articles.js';
import adminRoutes from './routes/admin.js';
import notificationsRoutes from './routes/notifications.js';
import hiddenRoutes from './routes/hidden.js';
import { requireAuth } from './middleware/auth.js';
import { requireAdmin } from './middleware/admin.js';
import { bootstrapAdmins } from './services/adminBootstrap.js';
import { backfillSourceOrder } from './services/sourceMigration.js';
import { applyDailyDecay } from './services/decay.js';
import { captureWeightSnapshot } from './services/snapshot.js';
import { pollAllSources } from './services/poll.js';
import {
  runDailySummaries,
  runWeeklyDigests,
  checkSourceProblems,
  checkWeightChanges,
} from './services/notifications.js';

async function main() {
  // 1. База.
  await connectDB();

  // 1.5. Bootstrap админов из .env.ADMIN_EMAILS. Если переменная пустая —
  //      noop. Если кто-то в списке зарегистрирован и пока 'user' — апгрейдим
  //      до 'admin'. Делаем после connectDB, потому что внутри обращаемся
  //      к коллекции users. См. services/adminBootstrap.ts.
  const adminBootstrap = await bootstrapAdmins();
  if (adminBootstrap.configured > 0) {
    console.log(
      `[api] admin bootstrap: configured=${adminBootstrap.configured}, ` +
        `promoted=${adminBootstrap.promoted}, ` +
        `alreadyAdmin=${adminBootstrap.alreadyAdmin}, ` +
        `notFound=${adminBootstrap.notFound}`
    );
  } else {
    console.log('[api] admin bootstrap: ADMIN_EMAILS пуст, /admin/* недоступен (defaults secure)');
  }

  // 1.7. Бэкфилл Source.order для старых документов. Если поле уже есть
  //      у всех — функция возвращается мгновенно. Не валит старт API:
  //      ошибка просто логируется, drag-and-drop в худшем случае будет
  //      работать кривовато на старых документах, пока миграцию не
  //      добъют вручную. См. services/sourceMigration.ts.
  try {
    const sourceOrder = await backfillSourceOrder();
    if (sourceOrder.found > 0) {
      console.log(
        `[api] source order backfill: found=${sourceOrder.found}, updated=${sourceOrder.updated}`
      );
    }
  } catch (err) {
    console.error('[api] source order backfill упал, продолжаем без него:', err);
  }

  // 2. Приложение.
  const app = express();

  // 3. CORS — разрешаем запросы с dev-сервера фронта (Vite на 5173).
  //    В dev открыто всё, в продакшене сузим список origins.
  app.use(cors({ origin: true, credentials: true }));

  // 4. Парсер JSON.
  app.use(express.json({ limit: '1mb' }));

  // Простой health-check — нужен для проверки «жив ли API».
  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'foru-api', time: new Date().toISOString() });
  });

  // 5. Бизнес-роуты.
  //    /auth — публичный (регистрация/логин не могут требовать токен,
  //            а /auth/me сам внутри защищён).
  //    Остальные группы — за requireAuth: middleware кладёт ObjectId
  //    пользователя в req.user.id, и каждый роут берёт его оттуда.
  app.use('/auth', authRoutes);
  app.use('/feed', requireAuth, feedRoutes);
  // ВАЖНО: публичный suggest монтируется ДО защищённого /sources. Express
  // пробует middleware в порядке регистрации; первый, кто ответит, побеждает.
  // Так POST /sources/suggest проходит без requireAuth (для 3-го шага
  // регистрации, когда пользователь ещё не создан), а все остальные
  // /sources/* — под auth-гвардией, как и было.
  app.use('/sources', publicSourcesRouter);
  app.use('/sources', requireAuth, sourcesRoutes);
  app.use('/events', requireAuth, eventsRoutes);
  app.use('/interests', requireAuth, interestsRoutes);
  app.use('/saved', requireAuth, savedRoutes);
  app.use('/analytics', requireAuth, analyticsRoutes);
  app.use('/articles', requireAuth, articlesRoutes);
  app.use('/notifications', requireAuth, notificationsRoutes);
  app.use('/hidden', requireAuth, hiddenRoutes);
  // /admin — двухступенчатая защита: сначала requireAuth (проверка JWT),
  // потом requireAdmin (проверка role='admin' в БД). Раньше тут был
  // только requireAuth, и любой залогиненный мог триггернуть decay/poll
  // /бэкфилл — нарушение принципа наименьших привилегий. См.
  // middleware/admin.ts и services/adminBootstrap.ts.
  app.use('/admin', requireAuth, requireAdmin, adminRoutes);

  // 6. Cron-задачи.
  //    Ежедневное затухание весов (DAILY_DECAY = 0.99) — раз в сутки в 03:00.
  //    Время выбрано так, чтобы не пересекаться с обходом источников
  //    (минута :00) и снимком весов (минута :05).
  //
  //    Формат '0 3 * * *' = «минута 0, час 3, любой день/месяц/день недели».
  //    Таймзона UTC по умолчанию — для дипломного проекта этого достаточно.
  cron.schedule('0 3 * * *', () => {
    console.log('[cron] запускаем applyDailyDecay()');
    applyDailyDecay().catch((err) =>
      console.error('[cron] applyDailyDecay упал:', err)
    );
  });

  //    Периодический пулл источников — раз в час, минута :00.
  //    Идёт по всем активным Source, дёргает ML-парсер, делает upsert
  //    свежих статей. Лента «живёт» сама, без ручных «Обновить».
  //    Подробнее — в services/poll.ts.
  cron.schedule('0 * * * *', () => {
    console.log('[cron] запускаем pollAllSources()');
    pollAllSources().catch((err) =>
      console.error('[cron] pollAllSources упал:', err)
    );
  });

  //    Снимки весов источников и тем — раз в час в минуту :05.
  //    Это «материал» для line-chart «эволюция весов во времени» на
  //    AnalyticsPage. Минута :05 — чтобы свежие inserted-статьи от
  //    пулла :00 успели приехать к моменту снимка, и cron'ы не толпились
  //    в одну секунду. Подробнее — в services/snapshot.ts.
  cron.schedule('5 * * * *', () => {
    console.log('[cron] запускаем captureWeightSnapshot()');
    captureWeightSnapshot().catch((err) =>
      console.error('[cron] captureWeightSnapshot упал:', err)
    );
  });

  //    Уведомления: утренняя сводка.
  //
  //    Раньше cron бил `0 8 * * *` (08:00 UTC), и москвич получал в 11:00, а
  //    житель Владивостока в 18:00. Теперь cron срабатывает каждый час в :00,
  //    а внутри runDailySummaries() через Intl.DateTimeFormat сравнивает
  //    локальный час пользователя с целевым 08:00. Пользователи без явного
  //    timezone остаются на UTC (старое поведение). Подробнее — в шапке
  //    services/notifications.ts.
  //
  //    Дедупликация уже была на месте (одна запись в сутки), так что даже
  //    при перекрытии часовых тиков (в теории не должно) дубль не пройдёт.
  cron.schedule('0 * * * *', () => {
    console.log('[cron] tick: runDailySummaries(scheduledHour=8)');
    runDailySummaries({ scheduledHour: 8 }).catch((err) =>
      console.error('[cron] runDailySummaries упал:', err)
    );
  });

  //    Уведомления: недельный обзор — локальное воскресенье 08:00.
  //    scheduledDayOfWeek=0 — воскресенье (как в Date.getUTCDay() и в `weekday`
  //    Intl).
  cron.schedule('0 * * * *', () => {
    console.log('[cron] tick: runWeeklyDigests(scheduledHour=8, scheduledDayOfWeek=0)');
    runWeeklyDigests({ scheduledHour: 8, scheduledDayOfWeek: 0 }).catch((err) =>
      console.error('[cron] runWeeklyDigests упал:', err)
    );
  });

  //    Уведомления: проверка проблем с источниками — раз в час в минуту :15.
  //    Источники упавшего парсинга помечает refreshOneSource() в poll.ts.
  //    checkSourceProblems() для каждого пользователя c флагом ищет такие
  //    Source со status='error' и lastFetchedAt > 24 ч назад. Дедупликация —
  //    одна запись на (userId, sourceId) за 7 дней.
  //
  //    Этот генератор НЕ требует TZ-фильтра — он сам по себе почасовой
  //    «когда обнаружили проблему, тогда и сказали».
  cron.schedule('15 * * * *', () => {
    console.log('[cron] запускаем checkSourceProblems()');
    checkSourceProblems().catch((err) =>
      console.error('[cron] checkSourceProblems упал:', err)
    );
  });

  //    Уведомления: проверка резких изменений веса — локальное 09:00 пользователя.
  //    Час позже daily summary, чтобы сначала увидел утренний топ, а потом
  //    уже «у вас сильно изменился вес темы X».
  cron.schedule('0 * * * *', () => {
    console.log('[cron] tick: checkWeightChanges(scheduledHour=9)');
    checkWeightChanges({ scheduledHour: 9 }).catch((err) =>
      console.error('[cron] checkWeightChanges упал:', err)
    );
  });

  // 7. Слушаем порт.
  app.listen(config.apiPort, () => {
    console.log(`[api] ForU API запущен на http://localhost:${config.apiPort}`);
    console.log('[api] cron: ежедневное затухание весов в 03:00 UTC');
    console.log('[api] cron: пулл источников каждый час в :00 UTC');
    console.log('[api] cron: снимки весов каждый час в :05 UTC');
    console.log('[api] cron: уведомления — daily/weekly/weight по локальному времени пользователя (Intl + Date.getUTC*), source-problems почасовой :15');
  });
}

main().catch((err) => {
  console.error('[api] фатальная ошибка при старте:', err);
  process.exit(1);
});
