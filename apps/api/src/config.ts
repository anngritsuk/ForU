// =====================================================================
// Конфигурация API — единое место, где читаются переменные окружения.
//
// Используем `dotenv` для подгрузки `.env` файла из корня монорепо.
// Все переменные имеют значения по умолчанию, чтобы приложение
// запускалось «из коробки» даже без .env (для удобства разработки).
// =====================================================================

import dotenv from 'dotenv';
import path from 'node:path';

// Подгружаем .env из корня монорепо (на два уровня выше apps/api).
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export const config = {
  /** Порт, на котором запускается Express. */
  apiPort: Number(process.env.API_PORT ?? 4000),

  /** Строка подключения к MongoDB. */
  mongoUri:
    process.env.MONGO_URI ??
    'mongodb://foru:foru@localhost:27017/foru?authSource=admin',

  /** Секрет для подписи JWT (на предзащите не используется активно). */
  jwtSecret: process.env.JWT_SECRET ?? 'foru-dev-secret-change-me',

  /** URL Python ML-сервиса, куда ходят за парсингом и эмбеддингами. */
  mlServiceUrl: process.env.ML_SERVICE_URL ?? 'http://localhost:8000',
};
