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

  /** Секрет для подписи JWT (HS256). В продакшене обязательно задавать через env. */
  jwtSecret: process.env.JWT_SECRET ?? 'foru-dev-secret-change-me',

  /** URL Python ML-сервиса, куда ходят за парсингом и эмбеддингами. */
  mlServiceUrl: process.env.ML_SERVICE_URL ?? 'http://localhost:8000',

  /**
   * CSV-список email'ов, которым на старте API проставляется role='admin'.
   * Это «первый ключ»: без этого списка все пользователи остаются 'user' и
   * /admin/* эндпоинты для всех закрыты (defaults secure). Подробности —
   * в services/adminBootstrap.ts.
   *
   * Пример .env: ADMIN_EMAILS=anna@example.com,dev@example.com
   */
  adminEmails: (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0),

  /**
   * Базовый URL фронта. Используется для построения ссылок в письмах
   * (password reset, email confirm). Если не задан — localhost для dev.
   * Кладём в один объект с остальной конфигурацией, чтобы routes/auth.ts
   * не лазил в `process.env` напрямую.
   */
  webBaseUrl: process.env.WEB_BASE_URL ?? 'http://localhost:5173',

  /**
   * SMTP-конфигурация для реальной отправки писем (Gmail / Yandex / любой
   * SMTP-релей). Все поля опциональны: если `host`, `user` или `pass` пустые,
   * сервис `email.ts` корректно деградирует в console.log — продукт работает
   * без креденшлов, что удобно для разработки и CI.
   *
   * Для Gmail:
   *   SMTP_HOST=smtp.gmail.com
   *   SMTP_PORT=587
   *   SMTP_SECURE=false        # STARTTLS на 587, true для 465
   *   SMTP_USER=<ваш ящик>@gmail.com
   *   SMTP_PASS=<16-значный App Password из настроек Google>
   *   SMTP_FROM=ForU <noreply@example.com>   # опционально, иначе SMTP_USER
   */
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 587),
    /** STARTTLS если false (порт 587), SSL если true (порт 465). */
    secure: (process.env.SMTP_SECURE ?? 'false').toLowerCase() === 'true',
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    /**
     * Заголовок From в письме. Если не задан, используем SMTP_USER —
     * у Gmail/Yandex это обязательное правило (FROM должен совпадать
     * с аутентифицированным пользователем), на других релеях можно
     * подменять.
     */
    from: process.env.SMTP_FROM ?? '',
  },
};
