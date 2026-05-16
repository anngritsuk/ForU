// =====================================================================
// Точка входа Node.js API.
//
// Что происходит при старте:
//   1. Подключаемся к MongoDB
//   2. Создаём Express-приложение
//   3. Подключаем CORS (фронт на :5173 шлёт запросы на :4000)
//   4. Парсим JSON в теле запросов
//   5. Подключаем роуты
//   6. Слушаем порт из конфига
//
// Запуск: npm run dev (из apps/api) или npm run api (из корня)
// =====================================================================

import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { connectDB } from './db.js';
import feedRoutes from './routes/feed.js';
import sourcesRoutes from './routes/sources.js';
import eventsRoutes from './routes/events.js';
import interestsRoutes from './routes/interests.js';

async function main() {
  // 1. База.
  await connectDB();

  // 2. Приложение.
  const app = express();

  // 3. CORS — разрешаем запросы с dev-сервера фронта (Vite на 5173).
  //    На предзащите можно открыть всё, в продакшене сузим список origins.
  app.use(cors({ origin: true, credentials: true }));

  // 4. Парсер JSON.
  app.use(express.json({ limit: '1mb' }));

  // Простой health-check — нужен для проверки «жив ли API».
  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'foru-api', time: new Date().toISOString() });
  });

  // 5. Бизнес-роуты.
  app.use('/feed', feedRoutes);
  app.use('/sources', sourcesRoutes);
  app.use('/events', eventsRoutes);
  app.use('/interests', interestsRoutes);

  // 6. Слушаем порт.
  app.listen(config.apiPort, () => {
    console.log(`[api] ForU API запущен на http://localhost:${config.apiPort}`);
  });
}

main().catch((err) => {
  console.error('[api] фатальная ошибка при старте:', err);
  process.exit(1);
});
