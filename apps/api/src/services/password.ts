// =====================================================================
// Хеширование и проверка паролей — на встроенном node:crypto.
//
// Почему scrypt, а не bcrypt:
//   1. scrypt входит в стандартную библиотеку Node — ноль npm-зависимостей.
//   2. Алгоритм проектировался специально как «memory-hard»: на GPU/ASIC
//      его невыгодно атаковать, в отличие от bcrypt.
//   3. OWASP в свежих рекомендациях (Password Storage Cheat Sheet) ставит
//      scrypt в один ряд с Argon2 и bcrypt как допустимый выбор.
//
// Параметры по умолчанию (N=2^14, r=8, p=1) дают ~70 ms на хеширование
// на ноутбуке Анны — это компромисс «достаточно медленно для защиты
// от подбора, незаметно для пользователя».
//
// Формат хранения пароля в БД:
//   "<salt-hex>:<hash-hex>"
//   где salt — 16 случайных байт, hash — 64 байта вывода scrypt.
//   Соль хранится вместе с хешем — это стандартная практика, она не
//   секрет, а защита от радужных таблиц.
//
// Сравнение хешей идёт через timingSafeEqual — побайтовое сравнение
// постоянного времени. Обычный `===` уязвим к timing-атаке: если
// сравнение прерывается на первом несовпавшем байте, по времени ответа
// можно постепенно подобрать хеш.
// =====================================================================

import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** Параметры scrypt — баланс «безопасно/быстро» для пользовательского UX. */
const SCRYPT_OPTIONS = { N: 1 << 14, r: 8, p: 1 } as const;
/** Длина выходного хеша в байтах. 64 — рекомендация node:crypto доков. */
const HASH_BYTES = 64;
/** Длина соли в байтах. 16 — достаточно с большим запасом против коллизий. */
const SALT_BYTES = 16;

/**
 * Захешировать пароль для хранения в БД.
 * Каждый вызов генерирует новую соль — два одинаковых пароля у разных
 * пользователей дадут разные хеши, что и нужно.
 *
 * @param password — пароль в открытом виде
 * @returns строка "salt:hash" в hex
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

/**
 * Проверить, что пароль соответствует сохранённому хешу.
 *
 * @param password — пароль из формы входа
 * @param stored — строка "salt:hash" из БД
 * @returns true, если пароль совпал
 */
export function verifyPassword(password: string, stored: string): boolean {
  // Парсим формат "salt:hash". Если в БД оказалась мусорная строка
  // (старый формат, ручная правка) — возвращаем false без падения.
  const parts = stored.split(':');
  if (parts.length !== 2) return false;

  const salt = Buffer.from(parts[0], 'hex');
  const expected = Buffer.from(parts[1], 'hex');
  if (expected.length !== HASH_BYTES) return false;

  const actual = scryptSync(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  // timingSafeEqual требует одинаковой длины буферов — мы её гарантировали выше.
  return timingSafeEqual(expected, actual);
}
