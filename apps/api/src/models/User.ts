// =====================================================================
// Модель User — зарегистрированный пользователь системы.
//
// Хранится в коллекции `users`. На предыдущем этапе у нас был один
// «системный» пользователь с захардкоженным _id = MOCK_USER_ID — он
// прописывался в каждом роуте. Сейчас вместо него — настоящие
// аккаунты, привязанные к JWT, который кладётся в HttpOnly cookie.
//
// Чем хешируем пароль:
//   scrypt (встроенный модуль node:crypto) с уникальной солью.
//   Формат хранимого значения — "salt:hash" в hex. Подробности и
//   причина выбора scrypt вместо bcrypt — в services/password.ts.
//
// Поле passwordHash намеренно НЕ select по умолчанию (select: false),
// чтобы случайно не утечь в ответ. Запрашиваем явно через .select('+passwordHash')
// только в роутах /auth/login и /auth/register.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

/**
 * Режим управления профилем интересов.
 *
 *   'auto'   — стандартный: каждый click/save/read через events.ts
 *              автоматически меняет TopicWeight.weight (см. ranking.ts).
 *   'manual' — пользователь сам управляет весами тем через слайдеры в
 *              InterestsPage. events.ts продолжает писать Event-записи
 *              (история — отдельно от состояния) и продолжает обновлять
 *              Source.weight, но НЕ трогает TopicWeight.weight и не
 *              создаёт новых тем автоматически.
 *
 * Решение из CLAUDE.md 6.5: «manual» отключает только автоматическое
 * обновление весов тем, источники продолжают учитываться (управление
 * источниками — отдельный экран SourcesPage, не пересекается).
 */
export type InterestMode = 'auto' | 'manual';

/**
 * Когда пользователю удобнее читать длинные материалы. Задел для будущего
 * time-of-day boost'а в формуле (CLAUDE.md 6.8): «утром лента подсказывает
 * лонгриды, вечером — короткие». Сейчас в формулу не входит, но сохраняется
 * на сервере, чтобы при включении не было миграции данных.
 */
export type ReadingTime = 'morning' | 'day' | 'evening';

/**
 * Окно истории, в котором живёт «вкусовой вектор» пользователя и распределение
 * времени по темам в аналитике. Сейчас всё захардкожено в 30 дней (см.
 * services/userTaste.ts и routes/analytics.ts → topic-distribution). После
 * этой настройки — поведение действительно меняется: «7 дней» делает модель
 * нервнее (быстро реагирует на смену интересов, легко забывает), «90 дней» —
 * стабильнее, но менее отзывчиво.
 */
export type RecalcWindow = 7 | 30 | 90;

/**
 * Язык интерфейса. Сейчас на бэке используется только для эхо-возврата фронту
 * (всё UI-текстовое — русское в JSX). Задел для будущей i18n: добавили поле в
 * модель и UX-флоу заранее, чтобы при подключении react-intl или своего
 * i18n-словаря не потребовалась миграция данных.
 */
export type UiLanguage = 'ru' | 'en';

/**
 * Тема оформления.
 *   'paper' — светлая (по умолчанию, фоны на Paper-палитре).
 *   'ink'   — тёмная (Night-палитра, как у AnalyticsPage hero).
 *   'auto'  — следовать системной prefers-color-scheme.
 *
 * Сейчас работает только переключатель в UI: применение к корневому
 * data-theme — задача отдельной итерации. Поле в БД нужно, чтобы при
 * подключении тёмной темы выбор пользователя уже сохранялся между
 * устройствами без миграции.
 */
export type UiTheme = 'paper' | 'ink' | 'auto';

/**
 * Настройки таба «Чтение» и «Аккаунт» в ProfilePage (CLAUDE.md 6.8).
 *
 * Часть полей реально влияет на бэк (recalcWindowDays, hideRead),
 * часть — задел для будущей интеграции (dailyGoal, readingTime),
 * часть — UI-настройки клиента (language, theme, timezone). Все они
 * хранятся вместе как один объект — атомарный PATCH одной строкой,
 * без размазывания по разным эндпоинтам.
 *
 * Почему language/theme/timezone лежат в `preferences`, а не в отдельном
 * `User.uiSettings`: с точки зрения UX это одни и те же «настройки
 * пользователя», правятся через один PATCH-флоу, дефолтятся одинаково.
 * Разносить их по двум подобъектам — лишнее дробление без пользы.
 */
export interface UserPreferences {
  /** Сколько материалов в день пользователь планирует читать. UI-only, 1..20. */
  dailyGoal: number;
  /** Когда удобнее читать длинные тексты. UI-only до включения time-of-day boost'а. */
  readingTime: ReadingTime;
  /** Окно для taste-вектора и аналитики тем, в днях. Влияет на ранжирование. */
  recalcWindowDays: RecalcWindow;
  /** Скрывать ли в /feed статьи, по которым уже было событие 'read'. */
  hideRead: boolean;
  /** Язык интерфейса. Задел для i18n. */
  language: UiLanguage;
  /** Тема оформления. Применение к UI — задача отдельной итерации. */
  theme: UiTheme;
  /**
   * Часовой пояс пользователя в формате IANA (например, 'Europe/Moscow').
   * Пустая строка означает «не задан» — фронт берёт значение из
   * Intl.DateTimeFormat().resolvedOptions().timeZone. Сохраняем сюда,
   * чтобы в будущем уведомления отправлялись по локальному 08:00 пользователя,
   * а не глобальному UTC.
   */
  timezone: string;
}

/** Дефолты — используются при создании пользователя и как fallback в логике формулы. */
export const DEFAULT_PREFERENCES: UserPreferences = {
  dailyGoal: 6,
  readingTime: 'day',
  recalcWindowDays: 30,
  hideRead: false,
  language: 'ru',
  theme: 'paper',
  timezone: '',
};

/**
 * Канал доставки уведомлений (таб «Уведомления» в ProfilePage, CLAUDE.md 6.8).
 *
 *   'inapp' — пишем в коллекцию `notifications`, пользователь видит их через
 *             bell-иконку в Sidebar. По умолчанию.
 *   'email' — отправка по почте (SMTP). Сейчас заглушка: всё равно пишем в
 *             коллекцию, но помечаем delivered=['email'] вместо ['inapp'].
 *             Реальный SMTP включается позже, без правки логики генераторов.
 *   'both'  — параллельно: запись в коллекцию + (заглушка) отправка по почте.
 */
export type NotificationChannel = 'email' | 'inapp' | 'both';

/**
 * Настройки таба «Уведомления» в ProfilePage. Какие триггеры включены и
 * куда доставлять. Источник правды — поле `User.notifications`.
 */
export interface NotificationSettings {
  /** Утренняя сводка — 5 материалов с наибольшим score за последние 24 ч. Cron 08:00 UTC. */
  daily: boolean;
  /** Недельный обзор — ключевые материалы, темы, динамика весов. Cron вс 08:00 UTC. */
  weekly: boolean;
  /** Проблема с источником — если Source.status='error' дольше 24 ч. Cron почасовой. */
  sourceProblems: boolean;
  /** Резкое изменение веса — если |delta| > 0.3 у источника или темы за 7 дней. */
  weightChange: boolean;
  /** Куда доставлять. */
  channel: NotificationChannel;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  daily: true,
  weekly: false,
  sourceProblems: true,
  weightChange: false,
  channel: 'inapp',
};

/**
 * Настройки 2FA пользователя (TOTP + backup-коды).
 *
 * Источник правды для таба «Безопасность» в ProfilePage (CLAUDE.md 6.8).
 * Хранится здесь, в подобъекте, а не в отдельной коллекции, потому что:
 *   - связь 1-to-1 с User;
 *   - поля простые, выборки только по userId (и так primary key);
 *   - нет отдельного TTL и индексов, ради которых стоило бы выделять.
 *
 * Поля `secret` и `backupCodes` помечены select:false — они никогда не
 * должны утечь в JSON-ответ. Подгружаются явно через .select(...) только
 * в роутах /auth/login (проверка кода) и /auth/2fa/* (управление).
 *
 * Защита от replay (lastUsedTotpStep):
 *   Один TOTP-код можно ввести только один раз. После успешной проверки
 *   шаг сохраняется здесь, и verifyTotp() игнорирует все коды, чей шаг ≤
 *   сохранённого. Иначе атакующий, перехвативший код в течение 30-сек
 *   окна, мог бы переиспользовать его параллельно настоящему пользователю.
 */
export interface TwoFactorSettings {
  /** Включена ли 2FA. False — secret и backupCodes должны быть пустыми. */
  enabled: boolean;
  /**
   * TOTP-секрет в base32 (32 символа, 160 бит энтропии). select:false.
   * Заполняется при /auth/2fa/enable, обнуляется при /auth/2fa/disable.
   */
  secret: string;
  /**
   * Хеши одноразовых backup-кодов (scrypt). select:false.
   * 10 штук при включении, расходуются по одному, regenerate выпускает
   * новую пачку взамен старой. Пустой массив = коды кончились (или 2FA off).
   */
  backupCodes: string[];
  /** Когда впервые включили 2FA. Для UX «активна с 15 мая 2026». */
  enabledAt: Date | null;
  /**
   * Шаг TOTP, на котором последний раз успешно прошла проверка. Защита от
   * replay: следующая проверка примет только шаги > этого значения. 0 = код
   * ещё не использовался (свежее включение).
   */
  lastUsedTotpStep: number;
}

export const DEFAULT_TWO_FACTOR: TwoFactorSettings = {
  enabled: false,
  secret: '',
  backupCodes: [],
  enabledAt: null,
  lastUsedTotpStep: 0,
};

/**
 * Роль пользователя. Сейчас только два значения:
 *   'user'  — обычный аккаунт (по умолчанию для всех новых регистраций).
 *   'admin' — может вызывать служебные эндпоинты /admin/* (ручной decay,
 *             бэкфилл эмбеддингов, снимок весов, пулл, прогон уведомлений).
 *
 * Раньше /admin/* был защищён только requireAuth — любой залогиненный мог
 * запустить дорогую операцию. Теперь сверху navешан requireAdmin (см.
 * middleware/admin.ts), который проверяет это поле. Первый админ
 * прокидывается через ADMIN_EMAILS в .env (см. services/adminBootstrap.ts).
 */
export type UserRole = 'user' | 'admin';

/** TypeScript-интерфейс документа User. */
export interface IUser extends Document {
  /** Электронная почта — служит логином, должна быть уникальной. */
  email: string;
  /** Хеш пароля в формате "salt:hash" (см. services/password.ts). */
  passwordHash: string;
  /** Имя пользователя — показывается в сайдбаре. */
  name: string;
  /** Роль для доступа к /admin/*. По умолчанию 'user'. */
  role: UserRole;
  /** Режим работы профиля интересов. По умолчанию 'auto' — алгоритм сам считает веса. */
  interestMode: InterestMode;
  /** Настройки таба «Чтение» — влияют на /feed и services/userTaste.ts. */
  preferences: UserPreferences;
  /** Настройки таба «Уведомления» — какие триггеры включены и канал доставки. */
  notifications: NotificationSettings;
  /** Настройки 2FA. По умолчанию выключена; secret и backupCodes пустые. */
  twoFactor: TwoFactorSettings;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      // Нормализуем e-mail к lowercase — иначе «Anna@kova.dev» и «anna@kova.dev»
      // создадут разных пользователей, и логин будет загадочно отказывать.
      lowercase: true,
      trim: true,
    },
    // select: false — поле не возвращается из find() по умолчанию.
    // Это страховка от случайной утечки хеша в JSON-ответе.
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
      // index: false — выборок по role почти не будет (только в middleware
      // на уже найденном пользователе), индекс был бы балластом.
    },
    interestMode: {
      type: String,
      enum: ['auto', 'manual'],
      default: 'auto',
    },
    // preferences хранится как вложенный объект. Без `_id: false` Mongoose
    // создал бы внутри лишнее ObjectId-поле, которое тут не нужно.
    preferences: {
      type: new Schema<UserPreferences>(
        {
          dailyGoal: { type: Number, default: DEFAULT_PREFERENCES.dailyGoal, min: 1, max: 20 },
          readingTime: {
            type: String,
            enum: ['morning', 'day', 'evening'],
            default: DEFAULT_PREFERENCES.readingTime,
          },
          recalcWindowDays: {
            type: Number,
            enum: [7, 30, 90],
            default: DEFAULT_PREFERENCES.recalcWindowDays,
          },
          hideRead: { type: Boolean, default: DEFAULT_PREFERENCES.hideRead },
          language: {
            type: String,
            enum: ['ru', 'en'],
            default: DEFAULT_PREFERENCES.language,
          },
          theme: {
            type: String,
            enum: ['paper', 'ink', 'auto'],
            default: DEFAULT_PREFERENCES.theme,
          },
          // Свободная строка: IANA-id ('Europe/Moscow', 'America/Los_Angeles', ...).
          // Перечислять все ~600 зон в enum нет смысла — список расширяется,
          // фронт получает значение из Intl.DateTimeFormat. На бэке его пока
          // нигде не валидируем глубже (см. PATCH-обработчик).
          timezone: { type: String, default: DEFAULT_PREFERENCES.timezone, trim: true },
        },
        { _id: false }
      ),
      default: () => ({ ...DEFAULT_PREFERENCES }),
    },
    notifications: {
      type: new Schema<NotificationSettings>(
        {
          daily: { type: Boolean, default: DEFAULT_NOTIFICATION_SETTINGS.daily },
          weekly: { type: Boolean, default: DEFAULT_NOTIFICATION_SETTINGS.weekly },
          sourceProblems: {
            type: Boolean,
            default: DEFAULT_NOTIFICATION_SETTINGS.sourceProblems,
          },
          weightChange: {
            type: Boolean,
            default: DEFAULT_NOTIFICATION_SETTINGS.weightChange,
          },
          channel: {
            type: String,
            enum: ['email', 'inapp', 'both'],
            default: DEFAULT_NOTIFICATION_SETTINGS.channel,
          },
        },
        { _id: false }
      ),
      default: () => ({ ...DEFAULT_NOTIFICATION_SETTINGS }),
    },
    twoFactor: {
      type: new Schema<TwoFactorSettings>(
        {
          enabled: { type: Boolean, default: DEFAULT_TWO_FACTOR.enabled },
          // secret и backupCodes защищены select:false — никогда не
          // должны прилететь в обычный find() без явного .select('+...').
          // Подгружаем их только в роутах /auth/login (проверка кода) и
          // /auth/2fa/* (управление).
          secret: { type: String, default: DEFAULT_TWO_FACTOR.secret, select: false },
          backupCodes: {
            type: [String],
            default: () => [...DEFAULT_TWO_FACTOR.backupCodes],
            select: false,
          },
          enabledAt: { type: Date, default: null },
          lastUsedTotpStep: { type: Number, default: DEFAULT_TWO_FACTOR.lastUsedTotpStep },
        },
        { _id: false }
      ),
      default: () => ({ ...DEFAULT_TWO_FACTOR, backupCodes: [] }),
    },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', UserSchema);
