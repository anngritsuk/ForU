// =====================================================================
// TOTP (Time-based One-Time Password) — RFC 6238, реализован вручную
// на встроенном node:crypto.
//
// Зачем руками, а не otplib:
//   1. Принцип проекта (CLAUDE.md §16, стоп-лист): «не добавлять
//      зависимости вне текущего скоупа». TOTP — алгоритм на ~150 строк
//      кода, и его честная реализация ценнее для пояснительной записки,
//      чем «вызов готовой библиотеки». То же мы сделали с JWT
//      (services/jwt.ts) и scrypt-хешами (services/password.ts).
//   2. RFC 6238 — короткий и понятный документ. На защите можно
//      показать соответствие кода тексту RFC построчно.
//
// Краткое описание алгоритма:
//   1. У пользователя и сервера общий секрет — 20 случайных байт.
//   2. Время делим на 30-секундные «шаги»: T = floor(unixSeconds / 30).
//      Каждый шаг — отдельный 6-значный код.
//   3. HMAC-SHA1(secret, T_as_8_bytes_big_endian) даёт 20 байт.
//   4. Truncate: берём последний байт hash → его 4 младших бита =
//      offset (0..15). Из hash[offset..offset+4] берём 4 байта,
//      обнуляем старший бит первого (защита от знаковых int'ов в Java —
//      RFC 4226 § 5.3), интерпретируем как big-endian uint32, mod 10^6.
//   5. Дополняем нулями слева до 6 цифр.
//
// Почему SHA1, а не SHA256:
//   Google Authenticator, FreeOTP, Authy, 1Password — все исторически
//   используют SHA1 по умолчанию (это умолчание RFC 6238). SHA256
//   допустим в otpauth-URI через параметр algorithm=SHA256, но
//   совместимость с не-SHA1 у мобильных приложений разная — самая
//   надёжная схема для дипломного проекта — стандартный SHA1+6 цифр.
//   Атаки на коллизии SHA1 здесь не применимы: мы используем HMAC, а не
//   чистый хеш, и проверяем 32-битное усечение, а не полный output.
//
// Защита от replay:
//   Один и тот же код за 30-секундное окно можно ввести дважды. Чтобы
//   этого не позволять, верхний слой (routes/auth.ts) сохраняет
//   `lastUsedTotpStep` после каждого успешного использования; verifyTotp
//   принимает «минимальный допустимый шаг» через аргумент и отказывает,
//   если соответствующий код уже использовался.
//
// Окно дрейфа часов:
//   В verifyTotp по умолчанию проверяем ±1 шаг (текущий, предыдущий,
//   следующий) — это покрывает рассинхронизацию телефона и сервера до
//   30 секунд в каждую сторону. Больше — увеличивает поверхность атаки
//   подбором (вероятность угадать поднимается с 1/10^6 до 3/10^6).
// =====================================================================

import { createHmac, randomBytes } from 'node:crypto';

/** Длина TOTP-кода в цифрах. RFC 6238 рекомендует 6; почти все клиенты ждут 6. */
const TOTP_DIGITS = 6;
/** Длина временного шага в секундах. Стандарт TOTP — 30. */
const TOTP_PERIOD_SECONDS = 30;
/**
 * Длина секрета в байтах. RFC 4226 рекомендует не меньше 128 бит (16 байт),
 * желательно 160 бит (20 байт) — длина выхода SHA1. Берём 20.
 *
 * Base32-представление 20 байт — 32 символа (без паддинга). Это удобно
 * показать пользователю одной строкой и удобно вводить в Google Authenticator
 * если он не сможет отсканировать QR.
 */
const TOTP_SECRET_BYTES = 20;

// ─────────────────────────────────────────────────────────────────────
// Base32 (RFC 4648). Алфавит A-Z + 2-7, регистронезависим при чтении.
// ─────────────────────────────────────────────────────────────────────

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Закодировать произвольные байты в base32 без паддинга.
 *
 * Стандарт RFC 4648 предусматривает паддинг `=` для выравнивания до
 * блока в 8 символов. Для otpauth-URI и Google Authenticator паддинг
 * НЕ нужен (его принято опускать) — экономим 0..6 символов в QR-коде.
 *
 * Алгоритм: накапливаем биты в «буфере», как только их ≥5 — выдвигаем
 * 5 старших и записываем символ. Хвостовые биты (если есть) добиваем
 * нулями справа.
 */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      // Выдвигаем верхние 5 бит, маскируем 0x1F (5 единиц).
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
  }
  if (bits > 0) {
    // Хвостовые биты — добиваем справа нулями до 5.
    output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }
  return output;
}

/**
 * Декодировать base32-строку в байты. Принимает строку в любом регистре,
 * игнорирует пробелы и дефисы (пользователи часто вводят секрет в формате
 * «ABCD EFGH» или «ABCD-EFGH»), терпит `=` в конце.
 *
 * Бросает Error на недопустимые символы — это сигнал «секрет битый»,
 * выше по стеку ответим 400 «введите корректный код».
 */
export function base32Decode(input: string): Buffer {
  // Удаляем форматирующие пробелы/дефисы и паддинг; нормализуем регистр.
  const clean = input.replace(/[\s-]+/g, '').replace(/=+$/g, '').toUpperCase();
  if (clean.length === 0) return Buffer.alloc(0);

  const bytes: number[] = [];
  let bits = 0;
  let value = 0;

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error(`Недопустимый base32-символ: ${JSON.stringify(clean[i])}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  // Остаточные < 8 бит — отбрасываем (это «хвост» паддинга энкодера).
  return Buffer.from(bytes);
}

// ─────────────────────────────────────────────────────────────────────
// Генерация секретов и шагов времени
// ─────────────────────────────────────────────────────────────────────

/**
 * Сгенерировать новый случайный секрет — base32-строка, готовая к показу
 * пользователю и к otpauth-URI.
 *
 * crypto.randomBytes использует CSPRNG ОС (на Linux — getrandom(2)), это
 * криптографически стойкий источник. Возвращаем уже в base32, потому что
 * хранить и сравнивать секрет в base32 одинаково удобно с любым представлением.
 */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(TOTP_SECRET_BYTES));
}

/**
 * Текущий «шаг» TOTP — целое число 30-секундных интервалов от Unix-epoch.
 * Вынесено отдельно, чтобы тесты и replay-проверка могли работать со шагом
 * напрямую, без пересчёта из времени.
 */
export function currentTotpStep(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

// ─────────────────────────────────────────────────────────────────────
// Собственно TOTP — HOTP с временным шагом в роли счётчика
// ─────────────────────────────────────────────────────────────────────

/**
 * Вычислить TOTP-код для секрета и конкретного шага. Чистая функция —
 * полезно для тестов (зафиксировал step, получил детерминированный код).
 *
 * @param secretBase32 — секрет в base32 (как хранится в БД и в otpauth-URI)
 * @param step         — целое число 30-секундных шагов от epoch
 * @returns строка из 6 цифр (с ведущими нулями)
 */
export function generateTotpForStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);

  // Шаг кодируется как 8-байтовое big-endian беззнаковое число.
  // RFC 4226 §5.1: «C is the counter value, 8 bytes (64-bit unsigned)».
  // JavaScript bitwise работает с 32-битными числами, поэтому собираем
  // counter руками: верхние 32 бита — division+floor, нижние — bitwise.
  const counter = Buffer.alloc(8);
  // Старшая половина — большие шаги (через >2^32 ≈ 136 лет от epoch).
  // Нам это не нужно, но для корректности RFC пишем правильно.
  const hi = Math.floor(step / 0x100000000);
  const lo = step >>> 0; // unsigned 32-bit
  counter.writeUInt32BE(hi, 0);
  counter.writeUInt32BE(lo, 4);

  // HMAC-SHA1 даёт 20 байт.
  const hmac = createHmac('sha1', key).update(counter).digest();

  // Truncate (RFC 4226 §5.3): берём 4 младших бита последнего байта как offset.
  // Из hmac[offset..offset+4] складываем uint32 big-endian, обнуляем старший
  // бит (защита от знакового int в Java — там 0x80000000 интерпретировался
  // бы как отрицательное число). В JS у нас всё uint, но обнуляем для
  // соответствия RFC и интероперабельности с другими реализациями.
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  // mod 10^6 — оставляем 6 десятичных цифр.
  const code = binary % 10 ** TOTP_DIGITS;
  // Добиваем ведущими нулями: «000123» — валидный TOTP-код.
  return code.toString().padStart(TOTP_DIGITS, '0');
}

/** Текущий TOTP-код для секрета. Тонкая обёртка над `generateTotpForStep`. */
export function generateTotp(secretBase32: string, nowMs: number = Date.now()): string {
  return generateTotpForStep(secretBase32, currentTotpStep(nowMs));
}

/**
 * Результат проверки кода. Если успех — возвращаем `usedStep` (целое число,
 * которое нужно сохранить в `User.twoFactor.lastUsedTotpStep` для защиты от
 * replay). Если код невалиден — `null`.
 */
export interface TotpVerifyResult {
  /** Шаг, под который код подошёл (нужен для записи в БД против replay). */
  usedStep: number;
}

/**
 * Проверить TOTP-код. Возвращает `{ usedStep }` при успехе, `null` иначе.
 *
 * @param secretBase32     — секрет пользователя (base32)
 * @param code             — введённые 6 цифр (пробелы и дефисы вычистим сами)
 * @param minAcceptableStep — минимальный шаг, который ещё разрешён. Нужно
 *   для защиты от replay: если пользователь только что использовал код
 *   на шаге N, передаём minAcceptableStep = N + 1 — повторное использование
 *   того же кода отвергается. На первом включении передаётся 0.
 * @param window           — допустимое отклонение от текущего шага в обе
 *   стороны. По умолчанию ±1 — компенсирует рассинхронизацию часов
 *   до 30 сек.
 *
 * Сравнение пары «введённый код» vs «корректный код» сделано через
 * `safeStringEqual` — побайтовая постоянного времени, чтобы по таймингу
 * нельзя было определить «первая цифра уже совпала».
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  minAcceptableStep: number = 0,
  window: number = 1,
  nowMs: number = Date.now()
): TotpVerifyResult | null {
  // Нормализуем ввод: убираем пробелы (Google Authenticator показывает
  // код как «123 456», пользователи копируют с пробелом). Длина после
  // чистки должна быть ровно 6 цифр.
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return null;

  const now = currentTotpStep(nowMs);

  // Проверяем шаги в окне [now - window .. now + window]. Если хоть один
  // совпал и шаг ≥ minAcceptableStep — успех. Идём от текущего шага наружу,
  // чтобы в большинстве случаев успешная проверка случалась на первой итерации.
  for (let delta = 0; delta <= window; delta++) {
    for (const step of delta === 0 ? [now] : [now - delta, now + delta]) {
      if (step < minAcceptableStep) continue;
      const expected = generateTotpForStep(secretBase32, step);
      if (safeStringEqual(normalized, expected)) {
        return { usedStep: step };
      }
    }
  }
  return null;
}

/**
 * Сравнить две строки одинаковой длины за постоянное время.
 *
 * Обычный `===` в JS прерывается на первом несовпавшем символе. Это
 * позволило бы атакующему по разнице во времени ответа угадывать код
 * посимвольно. Здесь мы пробегаем по всей строке и накапливаем XOR —
 * время выполнения не зависит от того, на какой позиции расходятся строки.
 *
 * Strings одинаковой длины — мы это гарантировали выше (оба = 6 цифр).
 */
function safeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// ─────────────────────────────────────────────────────────────────────
// otpauth:// URI — то, что зашивается в QR-код
// ─────────────────────────────────────────────────────────────────────

/**
 * Построить otpauth-URI согласно спецификации Google Authenticator
 * (де-факто стандарт):
 *
 *   otpauth://totp/<Issuer>:<Account>?secret=<BASE32>&issuer=<Issuer>
 *                  &algorithm=SHA1&digits=6&period=30
 *
 * issuer присутствует ДВАЖДЫ (в label-префиксе и в параметре) — это
 * рекомендация Google: некоторые клиенты читают первое, другие — второе.
 * Дублирование гарантирует, что во всех приложениях запись будет
 * подписана «ForU: user@example.com», а не «user@example.com» в общем списке.
 *
 * encodeURIComponent на label и значениях параметров — обязательно:
 * пробелы и кириллица в имени приложения сломали бы QR-сканер.
 */
export function buildOtpauthUrl(
  secretBase32: string,
  account: string,
  issuer: string = 'ForU'
): string {
  const label = `${issuer}:${account}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

/** Экспортируем константы — пригодится в тестах и в верхнем слое для UX-подсказок. */
export const TOTP_CONSTANTS = {
  digits: TOTP_DIGITS,
  periodSeconds: TOTP_PERIOD_SECONDS,
  secretBytes: TOTP_SECRET_BYTES,
} as const;
