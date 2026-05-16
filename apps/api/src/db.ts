// =====================================================================
// Подключение к MongoDB через Mongoose.
//
// Mongoose — это ODM (object-document mapper) для Mongo: позволяет
// определять схемы с типизацией и валидацией, вместо работы с сырыми
// JSON-документами. Для дипломного проекта это удобно — схемы дают
// «структуру» БД и одновременно служат документацией модели данных.
// =====================================================================

import mongoose from 'mongoose';
import { config } from './config.js';

/**
 * Устанавливает соединение с MongoDB.
 * Вызывается один раз при старте сервера.
 */
export async function connectDB(): Promise<void> {
  try {
    await mongoose.connect(config.mongoUri);
    console.log('[db] подключение к MongoDB установлено');
  } catch (err) {
    console.error('[db] не удалось подключиться к MongoDB:', err);
    process.exit(1);
  }
}
