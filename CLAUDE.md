# CLAUDE.md — гайд для агента в проекте ForU

> Этот файл — постоянная память по проекту. Читай его в начале каждой новой сессии. Здесь живут: продукт, архитектура, дизайн-протокол, модель данных, все экраны, все эндпоинты, формулы ранжирования, правила кода и стоп-лист.

---

## 1. Продукт

**ForU** — веб-приложение, персонализированный агрегатор информационных потоков. Дипломный проект Анны.

Ключевая идея: статьи из множества разнородных источников (RSS, Reddit, Mastodon, Telegram) ранжируются по индивидуальной модели интересов, которая обучается на поведении пользователя — кликах, сохранениях и фактах «дочитал до конца». Модель интересов прозрачна, объяснима, видима в интерфейсе через визуальный язык «тепло = релевантность».

### Аудитория и стилистика

Русскоязычные исследователи, аспиранты, knowledge workers. Стиль продукта — спокойный, signal-over-noise, ближе к Reeder / Linear / Readwise, чем к Twitter / Reddit. Эстетика «тёплая бумага и чернила» с единственным акцентным цветом ember.

### Сроки

- **Защита:** ~2026-06-14 — финальный продукт со всеми экранами и ML-обогащением.

---

## 2. Дизайн-система — обязательный источник правды

Дизайн зафиксирован и продуман отдельно от кода. Путь:

```
/Users/anna/Downloads/Поток Design System (1)/
```

### Структура дизайн-системы

| Файл | Содержание |
|---|---|
| `README.md` | Палитра, типографика, голос, тон, casing, weight motif, правила hover/press, ограничения. **Читать при первой сессии целиком.** |
| `colors_and_type.css` | Все CSS-токены. Скопированы в `apps/web/src/styles/tokens.css` — синхронизировать оттуда, не дублировать. |
| `preview/01-brand.html` | Логотип, скейлинг |
| `preview/02-colors-paper-ink.html` | Палитра paper и ink |
| `preview/03-colors-accents.html` | Ember, tide, второстепенные |
| `preview/04-colors-semantic.html` | Цвета статусов (ok/error/pending) |
| `preview/05-type-display.html` | Заголовки на Fraunces |
| `preview/06-type-body.html` | UI-текст на Inter Tight |
| `preview/07-spacing-radii.html` | Отступы и радиусы (4/6/10/14/999) |
| `preview/08-shadows.html` | Тёплые тени |
| `preview/09-buttons.html` | Кнопки во всех состояниях |
| `preview/10-inputs.html` | Инпуты, focus rings |
| `preview/11-chips-tags.html` | Чипы и теги |
| `preview/12-weight-motif.html` | ★ Визуальное ядро — кодирование релевантности |
| `preview/13-feed-card.html` | Карточка статьи в ленте |
| `preview/14-sidebar.html` | Боковая навигация |
| `preview/15-source-rows.html` | Строка источника |
| `preview/16-iconography.html` | Иконки (Lucide, 1.5px stroke) |
| `preview/17-empty-state.html` | Пустые состояния |

### Десктоп-прототип — полный кликабельный макет

Помимо дизайн-системы, есть второй источник правды: интерактивный hi-fi прототип всего приложения. Это статический HTML + JSX (Babel в браузере, без сборки), который собирает все экраны на моковых данных и проходится от auth до профиля и логаута без бэкенда. Файлы лежат в репозитории:

```
apps/web/design/desktop-app/
├── index.html              ← точка входа; фазы App: app | goodbye | auth
├── primitives.jsx          ← Icon, Button, TextField, Chip, WeightBar, HeatEdge, Tag, Avatar
├── data.jsx                ← TOPICS, ALL_INTERESTS (40+), SOURCES, FEED, ANALYTICS
├── Sidebar.jsx
├── AuthScreen.jsx          ← login + 3-шаговый register (анкета → интересы → превью источников)
├── FeedScreen.jsx          ← лента + ReadingPane (split view)
├── SourcesScreen.jsx       ← таблица + поиск + категории + OPML + AddSourceModal
├── InterestsScreen.jsx     ← auto/manual mode + интерактивные слайдеры
├── SavedScreen.jsx         ← лента закладок + ReadingPane + empty state
├── AnalyticsScreen.jsx     ← hero на Night + 4 KPI + bar chart + два нижних блока
├── ProfileScreen.jsx       ← новый экран профиля, 4 таба
└── LogoutFlow.jsx          ← LogoutModal + GoodbyeScreen
```

Открывается просто: `open apps/web/design/desktop-app/index.html`. Прототип — это «contract», к которому подгоняется реальная реализация в `apps/web/src/pages/`. Все расхождения мокапа с текущим кодом зафиксированы в разделах 6.* (по экранам) и 14 (status-табле).

Дополнительные CSS-токены, использованные в прототипе поверх документированной палитры:
- `--bord-50/100/300/400/500` — линия «bordeaux/маринар» для акцентов профиля, выхода и опасной зоны (бургундский, родственник ember, но холоднее). В дизайн-системе пока не оформлены — при синхронизации `tokens.css` потребуется добавить.
- `--night-1`, `--night-edge` — оттенки тёмной поверхности для аналитики и `GoodbyeScreen`.
- `--rust-bg` — фон ховера для кнопок `variant="danger"`.

### Протокол работы с дизайном

**Перед сборкой или изменением UI-компонента:**

1. Открыть соответствующий HTML-файл в `preview/` через `Read`.
2. Перенести разметку и стили в React + CSS-модуль, ссылаясь на токены из `tokens.css`.
3. Если в макете чего-то нет — следовать принципам `README.md` дизайн-системы.

### Палитра — короткая шпаргалка

| Группа | Использование | Главные токены |
|---|---|---|
| **Paper** | Фоны, поверхности — тёплые off-white | `--bg-app` `#F6F1E8`, `--bg-surface` `#FBF7EF` |
| **Ink** | Текст и заливки — тёплые near-black | `--ink-0` `#1A1814`, `--ink-1` `#3B362D`, `--ink-2`, `--ink-3` |
| **Ember** | Акцент: primary, веса, «жар» релевантности | `--ember-400` `#D9701A`, `--ember-50/200/500/600` |
| **Tide** | Холодный второй — графики, ссылки, info | `--tide-400` `#2F6678` |
| **Night** | Тёмный фон — только для аналитики | `--night` `#16140F` |

### Типографика

- **Fraunces** — display (заголовки, крупные числа, reading view). Веса 400/500/600/700, переменный opsz.
- **Inter Tight** — body (UI, метаданные, кнопки). Веса 400/500/600/700.
- **JetBrains Mono** — mono (URL источников, веса, временные метки).

### Запрещено

- Эмодзи в UI (только в пользовательском контенте).
- Восклицательные знаки в копирайтинге.
- `backdrop-filter: blur()`.
- Градиенты на фоне, градиентный текст.
- Tailwind / MUI / любой UI-kit.
- ALL CAPS в обычных лейблах (только в eyebrow-метках с `letter-spacing: 0.08em`).
- Чистый `#000` или `#FFF`.
- Unicode-стрелки и звёзды как иконки. Только Lucide.

### Tone & voice

- Спокойно, профессионально, чуть-чуть литературно в крупных заголовках.
- Sentence case везде: «Управление источниками», не «Управление Источниками».
- Безличные формулировки: «Сохранить на потом», не «Сохраните на потом».
- В onboarding/пустых состояниях допустимо «вы» и тёплый тон.
- Никаких маркетинговых слов («потрясающий», «революционный», «уровень», «достижение»).
- Относительное время: «5 мин назад», «вчера», «3 дня назад».
- Веса — одна десятичная: «вес 0.7».
- Тонкие пробелы между числом и единицей: «12 источников», «5 мин».

---

## 3. Архитектура

Три приложения + БД, все в Docker-сети `foru_default`.

```
┌──────────────┐    fetch    ┌──────────────┐    HTTP    ┌──────────────┐
│   apps/web   │ ──────────► │   apps/api   │ ─────────► │   apps/ml    │
│              │             │              │            │              │
│ React 18     │             │ Express      │            │ FastAPI      │
│ TypeScript   │             │ TypeScript   │            │ Python 3.12  │
│ Vite + HMR   │             │ tsx watch    │            │ uvicorn      │
│  :5173       │             │  :4000       │            │  :8000       │
└──────────────┘             └──────┬───────┘            └──────────────┘
                                    │
                                    │ Mongoose
                                    ▼
                             ┌──────────────┐
                             │   mongo:7    │
                             │  :27017      │
                             │ (Compass)    │
                             └──────────────┘
```

**Принципы:**
- Web общается только с API (никогда напрямую с ML или Mongo).
- API — единственный слой бизнес-логики; ML и Mongo для него «исполнители».
- ML — stateless сервис парсинга. Не хранит ничего, всё пишет API.
- Все 4 сервиса оркеструются через `docker-compose.yml`, hot-reload работает в каждом.

---

## 4. Стек

| Слой | Технологии | Папка |
|---|---|---|
| Веб-клиент | React 18, TypeScript, Vite, react-router-dom 6, CSS-модули | `apps/web` |
| API | Node 20, Express 4, Mongoose 8, TypeScript, tsx | `apps/api` |
| ML-сервис | Python 3.12, FastAPI, uvicorn, feedparser, httpx, pydantic | `apps/ml` |
| База | MongoDB 7 | (Docker) |
| Оркестрация | Docker Compose | `docker-compose.yml` |

В финальный продукт также входят: `sentence-transformers`, `scikit-learn`, `Telethon` (JWT и bcrypt-аналог на scrypt уже подключены).

### i18n веб-клиента

Двуязычный UI (RU/EN) реализован **руками без сторонних библиотек** — по тем же причинам, что и JWT, scrypt, TOTP, OPML-парсер: стоп-лист §16 запрещает зависимости вне скоупа, формат у нас простой (статичный текст + 1-2 подстановки), а ICU-MessageFormat для дипломного scope избыточен. ~80 строк кода против ~50KB зависимостей `react-intl`/`i18next`.

Структура — [`apps/web/src/i18n/`](apps/web/src/i18n/):
- **[`dict.ts`](apps/web/src/i18n/dict.ts)** — плоские словари `ru` и `en` (ключ → строка с `{plaholders}`). Ключи в namespace-стиле `area.detail` (`sidebar.feed`, `profile.account.email.label`). Функция `translate(lang, key, params?)` подменяет плейсхолдеры и делает fallback на ru при пропусках в en.
- **[`LanguageContext.tsx`](apps/web/src/i18n/LanguageContext.tsx)** — провайдер + хук `useT()`. Источник правды по приоритету: (1) `user.preferences.language` из AuthContext, (2) `localStorage['foru-lang']` (для гостевых экранов до /auth/me), (3) `'ru'`. На каждое изменение языка: setState, запись в localStorage, проставление `document.documentElement.lang`.
- **[`relativeTime.ts`](apps/web/src/i18n/relativeTime.ts)** — общий хелпер `formatRelativeTime(iso, t)` для строк типа «5 мин назад» / «5 min ago». Используется в FeedCard, NotificationsBell, ProfilePage → активные сессии.

Использование в компонентах:

```tsx
import { useT } from '../i18n';

function MyComponent() {
  const { t, lang } = useT();
  return (
    <>
      <h1>{t('feed.title')}</h1>
      <p>{t('card.readTime', { n: 5 })}</p>
    </>
  );
}
```

`LanguageProvider` вкладывается **внутрь** `AuthProvider` (см. [App.tsx](apps/web/src/App.tsx)) — ему нужен доступ к `useAuth().user` для синхронизации серверного выбора. На гостевых экранах (login/register/forgot/reset) `user=null`, провайдер откатывается на localStorage.

Переключение работает мгновенно без перемонтирования: смена `preferences.language` через `PATCH /auth/me/preferences` → AuthContext обновляет user одним `setUser` → effect в LanguageProvider замечает расхождение `serverLang !== lang` → `setLang(serverLang)` → весь подграф под `useT()` перерендеривается с новыми строками. Localstorage перезаписывается одновременно — следующий заход после logout откроется на том же языке.

**Покрытие:** все 20+ экранов и модалок переведены полностью. Динамический контент с сервера (имена источников, заголовки статей, тела уведомлений из `/notifications`) остаётся в RU — это контент, а не UI-обвязка; перевод генераторов уведомлений в [`services/notifications.ts`](apps/api/src/services/notifications.ts) и тел статей — отдельная задача, выходящая за рамки фронтового i18n. Английские строки покрывают 100% ключей словаря; пропусков fallback'ить на RU не нужно.

---

## 5. Модель данных

Пять коллекций в MongoDB.

### `users` — [`apps/api/src/models/User.ts`](apps/api/src/models/User.ts)

Зарегистрированный пользователь. Создаётся через `POST /auth/register`, идентифицируется JWT в HttpOnly cookie.

```
{
  _id: ObjectId,
  email: string,                          // lowercase, уникальный индекс
  passwordHash: string,                   // scrypt — формат "salt:hash" (hex). select: false
  name: string,
  role: 'user' | 'admin',                 // default 'user'. admin может вызывать /admin/*
  interestMode: 'auto' | 'manual',        // default 'auto', см. раздел 6.5
  preferences: {                          // настройки табов «Чтение» + «Аккаунт», см. 6.8
    dailyGoal: number,                    // 1..20, default 6 — UI-only (задел)
    readingTime: 'morning'|'day'|'evening', // default 'day' — UI-only (задел)
    recalcWindowDays: 7 | 30 | 90,        // default 30 — окно для taste-вектора и аналитики тем
    hideRead: boolean,                    // default false — фильтр /feed
    language: 'ru' | 'en',                // default 'ru' — реально переключает UI через i18n-словарь
    theme: 'paper' | 'ink' | 'auto',      // default 'paper' — реально переключает тему через ThemeProvider (apps/web/src/theme/)
    timezone: string,                     // default '' — IANA-id ('Europe/Moscow'), пустая = браузерный
  },
  notifications: {                        // настройки таба «Уведомления», см. 6.8
    daily: boolean,                       // default true — утренняя сводка
    weekly: boolean,                      // default false — недельный обзор
    sourceProblems: boolean,              // default true — источник в ошибке >24ч
    weightChange: boolean,                // default false — |delta| > 0.3 за 7 дней
    channel: 'email' | 'inapp' | 'both',  // default 'inapp'
  },
  twoFactor: {                            // настройки 2FA, см. 6.8 → «Безопасность»
    enabled: boolean,                     // default false
    secret: string,                       // base32, 32 симв., select: false (RFC 6238)
    backupCodes: string[],                // scrypt-хеши 10 одноразовых кодов, select: false
    enabledAt: Date | null,               // момент включения, для UX «активна с …»
    lastUsedTotpStep: number,             // защита от replay: следующий код > lastUsedTotpStep
  },
  createdAt: Date,
  updatedAt: Date,
}
```

Пароль никогда не возвращается из API (поле `select: false` в схеме + явный whitelist полей в ответе `/auth/me`). Хеш считается через `crypto.scryptSync` с уникальной 16-байтной солью; сравнение — `timingSafeEqual` для защиты от timing-атаки. Подробности — в [services/password.ts](apps/api/src/services/password.ts).

Поле `interestMode` управляет тем, обновляются ли веса тем автоматически после кликов/сохранений (см. раздел 6.5 и [routes/events.ts](apps/api/src/routes/events.ts)). В `'auto'` — стандартное поведение, в `'manual'` — пользователь сам управляет весами слайдерами в InterestsPage, а `events.ts` пропускает блок обновления TopicWeight (Event-записи и Source.weight по-прежнему пишутся — история отдельно от состояния).

Поле `preferences` — настройки табов «Чтение» (раздел 6.8) и частично «Аккаунт» (язык/тема/часовой пояс). Реально влияют на бэк или на UI **четыре** поля: `recalcWindowDays` подменяет окно в [`services/userTaste.ts`](apps/api/src/services/userTaste.ts) (taste-вектор) и в [`routes/analytics.ts`](apps/api/src/routes/analytics.ts) `topic-distribution`; `hideRead` исключает из `/feed` статьи, по которым у пользователя есть `Event { kind: 'read' }`; **`language`** переключает интерфейс через i18n-словарь во фронте (см. [`apps/web/src/i18n/`](apps/web/src/i18n/)) — выбор синхронизируется через `LanguageProvider` (читает `user.preferences.language` после `/auth/me`, fallback на `localStorage['foru-lang']` для гостевых экранов); **`theme`** переключает оформление через ThemeProvider ([`apps/web/src/theme/`](apps/web/src/theme/)) — `paper`/`ink`/`auto`, проставляет `data-theme` на `<html>`, CSS-токены из [tokens.css](apps/web/src/styles/tokens.css) (блок `[data-theme="ink"]`) подменяют сырые `--paper-*`/`--ink-*` и семантические `--bg-*`/`--fg-*`/`--accent-*`. Режим `auto` слушает `prefers-color-scheme: dark`. Поля `dailyGoal`, `readingTime`, `timezone` сохраняются на сервере как задел — UI пишет выбор в БД, чтобы при подключении бокового виджета «5/6 на сегодня» / time-of-day boost'а не потребовалась миграция данных (timezone уже используется в cron'ах уведомлений). Дефолты — в [models/User.ts](apps/api/src/models/User.ts) → `DEFAULT_PREFERENCES`.

Поле `role` управляет доступом к служебным `/admin/*` эндпоинтам. По умолчанию `'user'`; админы прокидываются через `.env.ADMIN_EMAILS` (CSV) — на старте API [`services/adminBootstrap.ts`](apps/api/src/services/adminBootstrap.ts) идёт по списку и апгрейдит роли. Middleware [`middleware/admin.ts`](apps/api/src/middleware/admin.ts) проверяет роль и отдаёт 403 обычным пользователям. Пустой `ADMIN_EMAILS` ⇒ `/admin/*` для всех закрыт (defaults secure). См. также раздел 7 «Служебные».

Поле `notifications` — настройки таба «Уведомления» в ProfilePage (см. 6.8). Четыре флага триггеров + канал доставки. Cron'ы в [index.ts](apps/api/src/index.ts) (08:00 daily, 08:00 вс weekly, :15 source-problems, 09:00 weight-changes) идут по пользователям с включёнными флагами; генераторы — в [`services/notifications.ts`](apps/api/src/services/notifications.ts). Сами уведомления хранятся в отдельной коллекции `notifications` (см. ниже). Дефолты — `DEFAULT_NOTIFICATION_SETTINGS`.

Поле `twoFactor` — настройки двухфакторной аутентификации (TOTP по RFC 6238 + 10 одноразовых backup-кодов). Хранится подобъектом, а не отдельной коллекцией (связь 1-to-1, простые поля). `secret` (base32, 160 бит) и `backupCodes` (массив scrypt-хешей) помечены `select:false` — никогда не отдаются в JSON. Включается в три шага из ProfilePage → «Безопасность» (см. 6.8): POST `/auth/2fa/setup` → POST `/auth/2fa/enable` → бэк возвращает 10 backup-кодов открытым текстом ОДИН раз. При включённом `twoFactor.enabled` `/auth/login` НЕ создаёт сессию сразу: вместо профиля возвращает `{ requires2FA: true, challengeToken }` (короткий 5-мин JWT с `typ:'2fa_challenge'`), фронт шлёт его в `/auth/2fa/verify { challengeToken, code }`, который и создаёт сессию. Поле `lastUsedTotpStep` — защита от replay: бэк отвергает уже использованный код в 30-сек окне. Реализация — в [`services/totp.ts`](apps/api/src/services/totp.ts) (HMAC-SHA1 + base32 руками, ~300 строк с комментариями), [`services/backupCodes.ts`](apps/api/src/services/backupCodes.ts) (генерация + scrypt-хеши + consume) и [`services/twoFactorChallenge.ts`](apps/api/src/services/twoFactorChallenge.ts). QR-код для аутентификатора рисуется библиотекой `qrcode` на бэке (она единственная новая npm-зависимость) и возвращается фронту готовой data-URL. Дефолты — `DEFAULT_TWO_FACTOR`.

### `sources` — [`apps/api/src/models/Source.ts`](apps/api/src/models/Source.ts)

Источник информации, добавленный пользователем.

```
{
  _id: ObjectId,
  userId: ObjectId,                              // владелец
  name: string,                                  // «Habr · Лучшее»
  url: string,                                   // URL фида
  kind: 'rss'|'reddit'|'mastodon'|'telegram',
  category: 'tech'|'science'|'culture'|'news'|'other',  // для фильтров SourcesPage
  weight: number,                                // [0..1], копит от поведения
  active: boolean,                               // включён ли в ленту
  status: 'ok'|'error'|'pending'|'updating',     // 'updating' — пока идёт refreshOneSource()
  lastFetchedAt: Date,
  order: number,                                 // сортировочный ключ для drag-and-drop;
                                                 // default -Date.now() (новое наверху),
                                                 // POST /sources/reorder ставит 0..N-1
  createdAt, updatedAt: Date,
}
```

Индексы: `{ userId, url }` уникальный.

Сортировка в `GET /sources` — `{ order: 1, createdAt: -1 }`. См. §6.4 («Drag-and-drop переупорядочивания») и [services/sourceMigration.ts](apps/api/src/services/sourceMigration.ts) для бэкфилла поля на старых документах.

### `articles` — [`apps/api/src/models/Article.ts`](apps/api/src/models/Article.ts)

Статья, выкачанная из источника.

```
{
  _id: ObjectId,
  sourceId: ObjectId,
  externalId: string,        // GUID из RSS — для дедупликации при повторном парсинге
  title, snippet, url: string,
  publishedAt: Date,
  topics: string[],          // теги, нормализованные в lowercase
  readingTimeMin: number,    // оценка ~250 слов/мин
  embedding: number[],       // вектор статьи (после защиты)
  createdAt, updatedAt: Date,
}
```

Индексы: `{ sourceId, externalId }` уникальный; `{ publishedAt: -1 }` для сортировки.

### `events` — [`apps/api/src/models/Event.ts`](apps/api/src/models/Event.ts)

Каждое взаимодействие пользователя со статьёй — атомарный поведенческий сигнал.

```
{
  _id: ObjectId,
  userId, articleId, sourceId: ObjectId,
  kind: 'view'|'click'|'save'|'read',
  topics: string[],          // снимок тем статьи на момент события
  at: Date,
}
```

Индексы: `{ userId, at: -1 }` для выборок «история за 30 дней».

### `topicweights` — [`apps/api/src/models/TopicWeight.ts`](apps/api/src/models/TopicWeight.ts)

Вес отдельной темы для отдельного пользователя.

```
{
  _id: ObjectId,
  userId: ObjectId,
  topic: string,             // нормализованная строка темы
  weight: number,            // [0..1]
  explicit: boolean,         // выбрана пользователем при регистрации
  muted: boolean,            // soft-delete: тема удалена через крестик в InterestsPage
  createdAt, updatedAt: Date,
}
```

Индексы: `{ userId, topic }` уникальный.

Soft-delete (`muted: true`) проставляется в `DELETE /interests/:topic`. Заглушённые темы:
- не возвращаются в `GET /interests` (фильтр `muted: { $ne: true }`),
- не участвуют в формуле ранжирования (`feed.ts` фильтрует таким же образом),
- не получают авто-апдейт веса в `events.ts` — даже если пользователь в auto-режиме читает статью с заглушённой темой, автомат её не «воскрешает».

Канал восстановления — повторное добавление через `POST /interests/explicit`: оно сбрасывает `muted` в `false` и оставляет накопленный вес как есть. Это работает и через UI («Расширить интересы» в InterestsPage, второй шаг регистрации).

### `sessions` — [`apps/api/src/models/Session.ts`](apps/api/src/models/Session.ts)

Серверная запись об активной сессии пользователя. Один документ — одно «вошёл с устройства»; пользователь может иметь несколько (десктоп, телефон, работа).

```
{
  _id: string,                  // sid — случайный 24-hex; идёт в JWT-claim `sid`
  userId: ObjectId,
  refreshTokenHash: string,     // sha256-hex от опакового refresh-токена.
                                // Сам токен в БД не лежит — защита от утечки снапшота.
  userAgent: string,            // обрезано до 256 символов (для будущего UI «активные сессии»)
  ip: string,
  lastSeenAt: Date,             // throttled — обновляется не чаще раза в 60 сек
  expiresAt: Date,              // createdAt + 30 дней; TTL-индекс автоматически удалит
  createdAt, updatedAt: Date,
}
```

Индексы: `{ userId }` (для каскадного отзыва при смене пароля / удалении аккаунта), `{ refreshTokenHash }` уникальный (look-up на `/auth/refresh`), `{ expiresAt }` TTL `expireAfterSeconds: 0`.

Жизненный цикл — в [`services/session.ts`](apps/api/src/services/session.ts): `createSession`, `findSessionById`, `findSessionByRefreshToken`, `touchSession` (throttled lastSeenAt), `revokeSession`, `revokeSessionByUser` (фильтр по `(sid, userId)` для UI «активные сессии»), `revokeUserSessions`, `revokeOtherSessions`, `listUserSessions` (для UI). Подробнее про refresh-flow и серверный отзыв — раздел 7 → «Аутентификация» и шапка [`services/jwt.ts`](apps/api/src/services/jwt.ts).

### `email_change_tokens` — [`apps/api/src/models/EmailChangeToken.ts`](apps/api/src/models/EmailChangeToken.ts)

Одноразовый токен для подтверждения смены email (CLAUDE.md 6.8, таб «Аккаунт»). Один документ — одна выпущенная ссылка.

```
{
  _id: ObjectId,
  userId: ObjectId,
  newEmail: string,        // lowercase, адрес, на который переезжаем
  token: string,           // 64 hex (32 байта энтропии)
  expiresAt: Date,         // now + 1 ч
  createdAt: Date,
}
```

Индексы: `{ token }` уникальный; `{ expiresAt }` TTL `expireAfterSeconds: 0`.

Flow: `POST /auth/email/change-request { newEmail, currentPassword }` создаёт токен и отправляет ссылку на новый адрес через `sendEmail` (а на старый — security-уведомление «запрошена смена email») → пользователь переходит по `/confirm-email?token=...` (защищён `ProtectedRoute`) → фронт сразу шлёт `POST /auth/email/confirm { token }` → бэк ПОВТОРНО проверяет, что `newEmail` всё ещё свободен (race с параллельной регистрацией), обновляет `User.email`, стирает все токены пользователя. Сессии при смене email НЕ отзываем — это переименование адреса, не утрата доверия к устройствам (симметрично смене имени). См. шапку модели — там зафиксированы решения по безопасности: re-auth по паролю, защита от user enumeration (общая фраза «адрес недоступен»), привязка токена к userId (без неё перехват ссылки на общем компьютере позволял бы захватить аккаунт). Очистка: успешный `confirm` стирает все токены пользователя; `DELETE /auth/me` чистит висящие; `POST /auth/password/reset` тоже стирает — атакующий с доступом к старому ящику мог запустить и смену email.

### `password_reset_tokens` — [`apps/api/src/models/PasswordResetToken.ts`](apps/api/src/models/PasswordResetToken.ts)

Одноразовый токен для восстановления пароля (CLAUDE.md 6.2). Один документ — одна выпущенная ссылка.

```
{
  _id: ObjectId,
  userId: ObjectId,
  token: string,           // 64 hex (32 байта энтропии из crypto.randomBytes)
  expiresAt: Date,         // now + 1 ч
  createdAt: Date,
}
```

Индексы: `{ token }` уникальный (защита от коллизии случайных строк); `{ expiresAt }` TTL `expireAfterSeconds: 0` — Mongo сам удаляет документы после истечения, без отдельного cron.

При успешном reset (`POST /auth/password/reset`) удаляются все токены пользователя — старая ссылка из почты не работает. То же при новом forgot-запросе (`POST /auth/password/forgot`) и при удалении аккаунта (`DELETE /auth/me`).

### `notifications` — [`apps/api/src/models/Notification.ts`](apps/api/src/models/Notification.ts)

In-app / email уведомление, сгенерированное cron'ом по триггеру (CLAUDE.md 6.8). Один документ — одно уведомление, видимое в bell-dropdown в Sidebar.

```
{
  _id: ObjectId,
  userId: ObjectId,
  kind: 'daily-summary' | 'weekly-digest' | 'source-error' | 'weight-change',
  title: string,                       // одна строка
  body: string,                        // 1–3 предложения, может быть multiline
  payload: {                           // mixed, опционально
    articles?: [{ id, title, sourceName, url }],  // для daily/weekly
    sourceId?, sourceName?,            // для source-error
    topic?, delta?, weight?,           // для weight-change
  },
  delivered: ['inapp' | 'email', ...], // факт доставки — пометка после отправки
  read: boolean,                       // пользовательское состояние
  createdAt, updatedAt: Date,
}
```

Индексы: `{ userId, createdAt: -1 }` — основной для bell-dropdown; `{ userId, read }` — для счётчика непрочитанных (вызывается часто).

Канал `'email'` — реальная отправка через [`services/email.ts`](apps/api/src/services/email.ts) (nodemailer + SMTP); `deliverNotification()` строит rich-HTML тело письма под конкретный `kind` через `buildEmailContent()` и НЕ пишет в коллекцию `notifications` (нечего показывать в bell). `'inapp'` пишет; `'both'` делает оба. При пустых SMTP-креденшлах в `.env` сервис деградирует в `[email-stub]` console.log — генераторы менять не нужно, продукт работает без настройки.

Дедупликация:
- `daily-summary` — одна запись на пользователя в сутки
- `weekly-digest` — одна в неделю
- `source-error` — одна на пару (userId, sourceId) за 7 дней
- `weight-change` — одна на пару (userId, sourceId/topic) за 7 дней

### `hidden_articles` — [`apps/api/src/models/HiddenArticle.ts`](apps/api/src/models/HiddenArticle.ts)

Жёстко скрытая пользователем статья. Создаётся при `POST /events { kind: 'hide' }` (помимо записи `Event` и пересчёта весов — см. раздел 6.3 и 9). Удаляется через `DELETE /hidden/:articleId` (вернуть в ленту) или `DELETE /hidden` (восстановить всё).

```
{
  _id: ObjectId,
  userId: ObjectId,
  articleId: ObjectId,
  sourceId: ObjectId,    // денормализуем — каскадная очистка при удалении источника
  hiddenAt: Date,
}
```

Индексы: `{ userId, articleId }` уникальный (идемпотентность повторного hide), `{ userId, sourceId }` композитный (для каскада в `DELETE /sources/:id`).

Обоснование отдельной коллекции (а не массива `User.hiddenArticleIds`) — в шапке модели. Тот же паттерн, что у `SavedArticle`: «состояние отдельно от истории». `Event { kind: 'hide' }` остаётся в журнале — это поведенческий сигнал для аналитики и пересчёта весов; `HiddenArticle` — производное состояние «не показывай это в ленте», читается на каждом запросе `/feed` через `.distinct('articleId', { userId })` → `$nin`.

Каскад при удалении источника (`DELETE /sources/:id`): `HiddenArticle.deleteMany({ userId, sourceId })` — за счёт денормализации sourceId работает через композитный индекс без `$in` по articleIds. При удалении аккаунта (`DELETE /auth/me`): `HiddenArticle.deleteMany({ userId })`.

### `weightsnapshots` — [`apps/api/src/models/WeightSnapshot.ts`](apps/api/src/models/WeightSnapshot.ts)

Снимок веса источника или темы в определённый момент времени. Один документ = одна точка для line-chart «эволюция весов». Cron `5 * * * *` в API (см. [services/snapshot.ts](apps/api/src/services/snapshot.ts)) пишет туда все активные `Source.weight` и все `TopicWeight.weight` с единым `capturedAt`.

```
{
  _id: ObjectId,
  userId: ObjectId,
  kind: 'source' | 'topic',
  key: string,         // sourceId как строка ИЛИ нормализованная тема
  label: string,       // имя источника или тема (денормализация — снимок времени)
  weight: number,      // [0..1]
  capturedAt: Date,
}
```

Индексы: `{ userId, capturedAt: -1 }` для time-series запросов; `{ userId, kind, key, capturedAt: -1 }` для гипотетической «история одной сущности». Обоснование отдельной коллекции (а не реконструкции из events) — в шапке модели.

---

## 6. Экраны

Семь поверхностей. Все используют общий компонент [`Sidebar`](apps/web/src/components/Sidebar/Sidebar.tsx), кроме `LoginPage` и `RegisterPage`.

### 6.1 Регистрация — [`RegisterPage.tsx`](apps/web/src/pages/RegisterPage.tsx)

Создание аккаунта. Трёх-шаговый wizard в пределах одной страницы — `/auth/register` вызывается только в самом конце, поэтому брошенный мастер не создаёт «осиротевших» аккаунтов.

- **Шаг 1 — анкета.** Имя, email, пароль (минимум 6 символов). Кнопка «Продолжить» — только локальная валидация, без сетевых запросов.
- **Шаг 2 — сетка чипов.** 20 курируемых стартовых тем из [`src/data/starterTopics.ts`](apps/web/src/data/starterTopics.ts). Чипы тогглятся кликом, визуально совпадают с `.chip`/`.chipExplicit` из `InterestsPage`.
  - «Подобрать источники» (активна при ≥1 теме) → POST `/sources/suggest { topics }` (публичный, без auth) → дедуплицированный список рекомендованных RSS → переход на шаг 3.
  - «Пропустить онбординг» → POST `/auth/register` без интересов и источников (быстрый выход из мастера).
  - «← Назад» → возврат на шаг 1, поля сохранены.
- **Шаг 3 — превью подобранных источников.** Список из [`apps/api/src/data/topicSuggestions.ts`](apps/api/src/data/topicSuggestions.ts) — курируемая статичная карта `тема → 2–4 RSS-фида`. URL дедуплицируется (если источник подходит к двум темам, показывается одной карточкой с обоими тегами `topics: string[]`). Каждая карточка — чекбокс (все включены по умолчанию), название, URL моноширинно, чипы тем «Подобрано для: …».
  - «Открыть ленту» → POST `/auth/register` → POST `/interests/explicit { topics }` → POST `/sources` × N (последовательно, для отмеченных) → AuthProvider кладёт user в контекст, GuestRoute редиректит на `/`.
  - «Пропустить источники» → POST `/auth/register` + POST `/interests/explicit`, без подключения источников.
  - «← Назад» → возврат на шаг 2, выбор тем сохранён.
  - Если для всех выбранных тем нет рекомендаций (редкое сочетание) — показывается empty state «Для выбранных тем пока нет рекомендованных источников. Их можно будет добавить вручную на экране Источники». «Открыть ленту» в этом случае ведёт себя как «Пропустить источники».
- Сообщения об ошибках (409 «email занят», 400 «короткий пароль») показываются под формой. При ошибке `register()` мастер возвращается на шаг 1, чтобы можно было поправить данные. Ошибки на этапах `/interests/explicit` и `/sources` — некритичны (аккаунт уже создан, интересы добираются из поведения), логируются в console.warn без отката.

**Архитектурное решение — публичный `/sources/suggest`.** Эндпоинт не требует auth, потому что курируемая карта — статичные данные без приватной информации, и UX выигрывает: пользователь видит превью источников ДО создания аккаунта. Реализуется через отдельный `publicSourcesRouter`, монтируемый в [index.ts](apps/api/src/index.ts) до защищённого `app.use('/sources', requireAuth, sourcesRoutes)` — Express пробует middleware в порядке регистрации, первый ответивший побеждает. Альтернатива «сначала register, потом fetch suggestions» требовала бы приостанавливать GuestRoute-редирект или городить флаг `onboardingComplete` в `User` — сложнее.

### 6.2 Вход — [`LoginPage.tsx`](apps/web/src/pages/LoginPage.tsx)

- Форма: email, пароль.
- POST `/auth/login` через `useAuth().login()` → JWT в HttpOnly cookie (`SameSite=Lax`, 30 дней), редирект на `/`.
- При неверной паре email/пароль бэк возвращает одинаковый текст «Неверный email или пароль» (защита от user enumeration).

**Расхождение с макетом.** Прототип использует общий 2-колоночный лэйаут с брендовой панелью слева; правая форма содержит чекбокс «Запомнить меня» (по умолчанию включён) и ссылку «Забыли пароль?». Cookie уже 30-дневный по умолчанию, так что «Запомнить меня» имеет смысл скорее визуально-успокаивающий, чем функциональный.

**Восстановление пароля** — реализовано. Под формой входа ссылка «Забыли пароль?» → [`ForgotPasswordPage`](apps/web/src/pages/ForgotPasswordPage.tsx) (`/forgot-password`). Пользователь вводит email, POST `/auth/password/forgot` создаёт одноразовый токен в коллекции `password_reset_tokens` (32 байта энтропии, TTL 1 час) и отправляет ссылку через [`services/email.ts → sendEmail()`](apps/api/src/services/email.ts) — реальный SMTP по переменным `SMTP_*` в `.env`, либо graceful-fallback в `[email-stub]` console.log при пустых креденшлах. Эндпоинт всегда отвечает 200, не различая «нашли / не нашли» — защита от user enumeration. По ссылке `/reset-password?token=<hex>` — [`ResetPasswordPage`](apps/web/src/pages/ResetPasswordPage.tsx): инпут нового пароля + подтверждение, POST `/auth/password/reset`. На успехе через 2 сек редирект на `/login`. Новая сессия НЕ выпускается автоматически: пользователь логинится вручную, что подтверждает работоспособность нового пароля. При успешном reset стираем все остальные токены пользователя — старые письма перестают работать. См. модель в [`models/PasswordResetToken.ts`](apps/api/src/models/PasswordResetToken.ts) (TTL-индекс Mongo сам убирает истёкшие).

### 6.3 Лента — [`FeedPage.tsx`](apps/web/src/pages/FeedPage.tsx)

Главный экран. Список статей всех активных источников пользователя, отсортированных по `score` (см. раздел 8).

- GET `/feed?limit=50` → массив `FeedItem[]` с уже рассчитанными `score`.
- Каждая статья рендерится через [`FeedCard`](apps/web/src/components/FeedCard/FeedCard.tsx) по макету `preview/13-feed-card.html`.
- Слева у карточки ember-полоса «температуры» — кодирует `score`.
- Клик по карточке → POST `/events { kind: 'click' }` + открытие в **split-view Reading pane** справа.
- Клик «сохранить» (⊕) → POST `/saved/:articleId` (см. 6.6).
- После события веса источника и тем обновляются на бэке; следующий запрос ленты возвращает новый порядок.

**Reading pane** ([`components/ReadingPane`](apps/web/src/components/ReadingPane/ReadingPane.tsx)) — split-view справа от ленты. При клике по карточке лента сжимается до 440 px (на узких экранах — 360 px), правая колонка занимает reader. Sticky-шапка: «Закрыть», «Сохранить / Сохранено» (тоггл), «Оригинал» (открывает источник в новой вкладке). Тело — колонка 620 px на Fraunces 18 px / line-height 1.7. Активная карточка слева подсвечена `--ember-50` бордером `--ember-300`.

Контент подгружается через `GET /articles/:id/content`: при первом открытии API дёргает ML `/extract` (trafilatura), кеширует результат в `Article.contentHtml`, последующие открытия — мгновенные. Если страница не парсится (422 от ML) — Reading pane показывает fallback «Открыть оригинал в браузере». HTML рендерится через `dangerouslySetInnerHTML`: на стороне trafilatura по умолчанию вычищены скрипты, инлайн-стили и event-атрибуты, поэтому без `dompurify` обходимся осознанно (см. CLAUDE.md стоп-лист).

**Кнопка «Скрыть»** в карточке (Lucide `eye-off`, ниже «Сохранить»). Передаётся через проп `onHide` в FeedCard; рендерится только если родитель его передал (на `SavedPage` не передаётся — сохранённое уже позитивный сигнал, скрывать смысла нет). Иконка — inline SVG из Lucide (1.5px stroke, currentColor), не unicode — чтобы не нарушать правило дизайн-системы. Поведение:

- Клик → оптимистично убираем карточку из локального `feed`, чтобы пользователь сразу увидел эффект. Если эта статья сейчас открыта в Reading pane — панель закрывается.
- POST `/events { articleId, kind: 'hide' }` в фоне. На бэке делает **три** вещи: (а) пишет `Event { kind: 'hide' }` (для аналитики), (б) понижает `Source.weight` на 0.10 и в auto-режиме — веса каждой темы статьи на 0.10 (clamp в `[0..1]`), (в) делает upsert в `HiddenArticle` (см. модель в §5). `EVENT_DELTA.hide = -0.10` — единственный отрицательный delta в формуле, симметричный `save` (+0.10).
- На ошибке сети — откат: возвращаем карточку в feed.
- Это **жёсткое скрытие**: статья больше не появится в `/feed` и не попадёт в daily/weekly email-сводки (фильтр через `HiddenArticle.distinct → $nin` на стадии БД, как и `hideRead`). Восстановление — через `DELETE /hidden/:articleId`; накопленный негативный сигнал к весам остаётся (история отдельно от состояния). Источник правды для фильтрации — коллекция `HiddenArticle`, а не Event-журнал.

### 6.4 Источники — [`SourcesPage.tsx`](apps/web/src/pages/SourcesPage.tsx)

Управление источниками. Реализовано по макету `preview/15-source-rows.html` + расширения из десктоп-прототипа (см. «v2» ниже).

- GET `/sources` → список источников пользователя.
- Кнопка «+ Добавить источник» открывает [`AddSourceModal`](apps/web/src/components/AddSourceModal/AddSourceModal.tsx) с auto-discover RSS.
- POST `/sources { name, url, kind, category }` → новый источник.
- Каждая строка содержит: drag-handle, favicon-плашка с первой буквой имени, имя, URL (моноширинно), тэг категории, бейдж статуса (`ok`/`error`/`pending`/`updating`), **полоса веса** с ember-заливкой, кнопки «Обновить» и «Удалить».
- POST `/sources/:id/refresh` → API дёргает ML-сервис, парсит свежие статьи, кладёт в Mongo. На время операции статус источника — `'updating'`.
- DELETE `/sources/:id` → удаление источника + всех его статей.
- Пустое состояние (нет источников вообще) по `preview/17-empty-state.html`. Отдельное пустое состояние «Ничего не найдено» — когда фильтр/поиск отсеяли все строки.

**v2 — реализовано (2026-05-19).** Добавлено:
- **Поиск** по имени и URL — текстовое поле в шапке с иконкой ⌕, мгновенная фильтрация на клиенте через `useMemo`.
- **Категории-фильтры чипами**: «Все / Технологии / Наука / Культура / Новости / Другое» с счётчиками. Пустые категории (`count === 0`, кроме «Все») не показываются — чтобы не маячил «Наука 0». Источник правды — поле `Source.category` (enum `tech/science/culture/news/other`, default `other`).
- **Импорт OPML** — кнопка «Импорт OPML» в правом верхнем углу. Скрытый `<input type="file" accept=".opml,.xml">`, клик кнопки триггерит file picker, файл читается через `file.text()` и шлётся в `POST /sources/opml { opml: "<xml>..." }`. Парсер на бэке — простой regex по `<outline xmlUrl="..." text="..." />`, без сторонних XML-зависимостей (формат OPML регулярный). Дедупликация по `(userId, url)`. Возвращает `{ added, skipped, total }` для toast-уведомления.
- **AddSourceModal** — модалка с фазами `enter-url → searching → choose | manual`. URL без схемы (`habr.com`) фронт автоматически префиксует `https://`. Discover дёргает `POST /sources/discover-rss → ML /discover-rss`, который парсит HTML и собирает `<link rel="alternate" type="application/rss+xml">`. Если URL сам — фид (Content-Type содержит rss/atom/xml), возвращается один кандидат. Пустой список или 422 от ML → fallback в ручной режим. Для каждого кандидата пользователь редактирует имя и категорию, тыкает «Подключить выбранные» — POST `/sources` × N последовательно.
- **Статус `'updating'`** в enum `Source.status` — `refreshOneSource()` в начале операции сохраняет статус 'updating', при успехе — 'ok', при ошибке — 'error'. На SourcesPage бейдж рендерится с пульсирующей точкой (`@keyframes dotPulse`, 1.4с opacity 1→0.35→1). Фронт также оптимистично переводит строку в 'updating' при нажатии «Обновить», не дожидаясь ответа сервера.

**Drag-and-drop переупорядочивания** (2026-05-21). Реализован нативным HTML5 Drag and Drop API без сторонних библиотек. Хранение порядка — поле `Source.order: number` (см. модель в §5). Сортировка `GET /sources` — `{ order: 1, createdAt: -1 }`: меньшее `order` наверху, `createdAt: -1` как тай-брейкер при коллизиях. Дефолт нового документа — `order = -Date.now()`: свежесозданный источник получает большое отрицательное число и оказывается выше любых уже отсортированных вручную (которые сидят на 0..N-1 после reorder). OPML-импорт раздаёт `order = -Date.now() - i` (детерминированный сдвиг внутри батча), чтобы порядок из файла сохранился. Для старых документов без поля `order` на старте API крутится `backfillSourceOrder()` ([services/sourceMigration.ts](apps/api/src/services/sourceMigration.ts)) — проставляет `order = -createdAt.getTime()`, чтобы новые и старые жили в одной числовой шкале.

UX:
- Перетаскивание разрешено только при пустых фильтрах (`searchQuery === '' && categoryFilter === 'all'`). При активном фильтре `draggable={false}` на строке, handle становится `cursor: not-allowed` и приглушённым — UX-сигнал «сбрось фильтры». Иначе индексы отфильтрованного списка не совпадают с глобальным, и операция была бы непредсказуемой (где должны оказаться скрытые источники?).
- Drag можно начать с любого места строки, не только с handle (`draggable` на всей `.row`). Handle — визуальный cue. Кнопки «Обновить»/«Удалить» внутри строки не мешают: HTML5 различает click и drag.
- Оптимистичное обновление списка через `splice`, затем `POST /sources/reorder { ids }` с **полным** списком id в новом порядке. На любую ошибку (400/500/network) — откат к prevSources + `loadSources()` (на случай, если 400 пришёл из-за параллельного добавления/удаления в другой вкладке).
- Drop-индикатор — тонкая горизонтальная линия `var(--bord-400)` через `::before` на строке-цели. Логика midpoint: mouse в верхней половине строки → drop попадёт над ней, в нижней — под ней. Под последней строкой — отдельная «хвостовая» drop-зона 12 px (`.dropTail`), без неё пришлось бы целиться в узкую нижнюю половину последней строки.

`POST /sources/reorder { ids: string[] }` (см. §7) валидирует ВСЕ id: они должны быть валидными ObjectId, принадлежать пользователю, и их количество должно совпадать с числом источников пользователя. При расхождении (кто-то добавил/удалил в параллельной сессии) возвращается 400 «список изменился» — UI откатывается и перечитывает. Запись — единый `bulkWrite` с `$set: { order: index }`.

**Что осталось от макета:**
- Полный переход от rows-карточек к табличному layout (rows + favicon-плашка + категория тегом читаются так же, без переписывания всей стилистики дизайн-системы).

### 6.5 Профиль интересов — [`InterestsPage.tsx`](apps/web/src/pages/InterestsPage.tsx)

Полностью реализовано, включая двухрежимное управление из прототипа. Показывает текущую модель интересов пользователя.

- GET `/interests` → массив `TopicWeight[]` (без `muted: true`), отсортирован по убыванию веса.
- Полосы весов тем (по `preview/12-weight-motif.html`): каждая тема — строка с названием, полосой и числовым весом. Цвет полосы зависит от значения (горячий бордо / средний / холодный).
- Чипы активных тем (вес ≥ 0.5 или `explicit: true`).
- **Секция «Расширить интересы»** — та же сетка чипов из `STARTER_TOPICS`, что и на втором шаге `RegisterPage`. Чипы фильтруются: уже добавленные темы (по совпадению `topic.toLowerCase()` с реальными `TopicWeight` пользователя) в список не попадают. Кнопка «Добавить (N)» дёргает `POST /interests/explicit { topics }`, после ответа очищает выбор и перечитывает `GET /interests` — новые темы немедленно появляются в полосах весов с весом 0.7 и в чипах активных тем. Если все стартовые темы уже в профиле — пустое состояние «Все базовые темы уже в вашем профиле».
- Explainer-блок — описание формулы: какие события дают какой бонус, какой коэффициент затухания. Это «защитный» блок: на демо ткнул — комиссия увидела, как считается.
- Если данных нет (новый пользователь) — показываются моковые темы для демонстрации. Фильтрация «расширить интересы» опирается на **реальные** темы пользователя (не на моки): новый аккаунт видит все 20 стартовых тем, даже если в полосах весов сейчас отрисованы мок-данные.

**Двухрежимное управление весами.** Поверх списка тем — баннер с pill-переключателем «Авто / Вручную», источник правды — `User.interestMode` (см. раздел 5):

- **Автоматический режим** (по умолчанию). Веса считает ForU по поведению пользователя — каждый клик/сохранение/прочтение через [`routes/events.ts`](apps/api/src/routes/events.ts) запускает `applyDelta()`. Полосы весов статичные.
- **Ручной режим**. Каждая тема превращается в `<input type="range">` `[0..1]` с шагом 0.01. Drag по слайдеру → локальный optimistic update, через 400 мс debounce-таймера → `PATCH /interests/:topic { weight }`. Рядом с числовым значением — кнопка `×`: `DELETE /interests/:topic` (soft-delete — `TopicWeight.muted = true`). Слайдер использует CSS-переменную `--fill` для процента заливки и `currentColor` для цвета (горячий/средний/холодный), стилизация thumb через `::-webkit-slider-thumb` / `::-moz-range-thumb`.

В manual режиме `events.ts` пропускает блок обновления `TopicWeight.weight` (см. раздел 9), но `Event`-записи и `Source.weight` обновляются как обычно. Это «история отдельно от состояния»: накопленные сигналы поведения никуда не деваются, и переключение обратно в auto не теряет данных. Заглушённые темы (muted=true) автомат не трогает в auto-режиме тоже — даже если пользователь читает статью с заглушённой темой, тема не «воскрешается».

Канал восстановления удалённой темы — кнопка «Добавить» в «Расширить интересы»: `POST /interests/explicit` сбрасывает `muted` обратно в `false` (см. раздел 5).

На моковых данных (свежий аккаунт без `TopicWeight`-записей) в manual режиме слайдеры показываются `disabled`: их id вида `'m1'` не существует в БД, PATCH вернёт 404. Под списком в этом случае появляется подсказка «добавьте темы в «Расширить интересы», слайдеры заработают». Переключение режима всегда доступно — это поле `User.interestMode`, не зависит от наличия тем.

### 6.6 Сохранённое — [`SavedPage.tsx`](apps/web/src/pages/SavedPage.tsx)

«Прочитать позже». Список закладок пользователя — отдельная коллекция `SavedArticle` (см. модель в `apps/api/src/models/SavedArticle.ts`).

- GET `/saved` → массив `FeedItem[]`, отсортированный по `savedAt` (свежие закладки сверху).
- Тот же компонент `FeedCard`, но с пропсом `actionIcon="×"` и лейблом «Убрать из сохранённого».
- Клик по «×» → DELETE `/saved/:articleId` с оптимистичным удалением из стейта; на ошибке откат.
- Клик по самой карточке → POST `/events { kind: 'click' }` + открытие оригинала в новой вкладке. Закладка остаётся в списке.
- Пустое состояние: «Откладывайте интересные материалы из ленты, чтобы вернуться к ним позже» с переходом в `/`.

**Reading pane** — точно тот же компонент, что в 6.3. Клик по карточке открывает её в правой колонке без перехода на сторонний сайт. В шапке панели кнопка «Сохранено» (ember-fill) — клик убирает закладку (`DELETE /saved/:id`); если убираем именно ту статью, что открыта в панели — панель закрывается, чтобы не оставлять «осиротевшего» reader'а.

**Архивировать всё** — кнопка в правом краю шапки `⊟ Архивировать всё` (появляется только при `items.length > 0`). Клик открывает [`ArchiveAllModal`](apps/web/src/components/ArchiveAllModal/ArchiveAllModal.tsx) — общая `Modal`-обёртка с шапкой-иконкой и подтверждающей кнопкой «Архивировать N». Подтверждение — `DELETE /saved` (массовое, без `:articleId`); локальный стейт чистится, Reading pane закрывается. В отличие от `DeleteAccountModal`, ввод email не требуется: действие обратимо (можно пересохранить из ленты), а массовое DELETE не пишет события и не меняет веса (это UI-жест, а не отрицательный сигнал к модели). Дизайн кнопки и модалки — нейтральный `--bord-400`, не `--rust`, чтобы не пугать пользователя.

### 6.7 Аналитика — [`AnalyticsPage.tsx`](apps/web/src/pages/AnalyticsPage.tsx)

Дашборд читательских привычек. На тёмном фоне `--night-0` (единственный инвертированный экран в продукте). Hero-карточка сверху + пять независимых блоков под ней.

**Hero-карточка** — `GET /analytics/hero?period=7d|30d|all`:
- 4 KPI на Fraunces `opsz 144`, размер `clamp(36px, 5vw, 64px)`: «прочитано» (уник. статей с положительными событиями), «минут чтения» (сумма `Article.readingTimeMin`), «в среднем за день» (минут / периодических дней), «тренд за период» (`readingMinutes` текущего окна vs предыдущего такого же окна, в %). Тренд окрашен: положительный — `--ember-300`, отрицательный — приглушённый `#B89A88`.
- Переключатель периода справа — 3 pill-чипа «7 дней / 30 дней / Всё время». При смене перезапрашивается только hero, остальные 5 блоков своими окнами.
- Bar-chart внизу — «минуты чтения по дням недели за последние 7 дней» (всегда за 7 дней независимо от period — это «паттерн недели»). 7 столбиков (пн–вс), высота через CSS-переменную `--h: 0..1`, fade-in анимацией. Пустое состояние — «За эту неделю ещё не было прочтений».
- `trendPercent === null` означает «недостаточно данных» (предыдущее окно пустое или режим `all`) — на UI показывается «—», лейбл меняется на «тренд недоступен».

**Пять блоков под hero:**
- **Веса источников** — горизонтальные полосы по `GET /analytics/source-weights` (снимок текущих весов активных источников).
- **Время по темам** — `GET /analytics/topic-distribution`: сумма `readingTimeMin` статей, по которым были события `click/save/read` за 30 дней. Топ-10.
- **Самое читаемое за неделю** — `GET /analytics/top-week`: топ-5 источников и топ-10 тем за 7 дней по числу событий.
- **Эволюция весов во времени** — `GET /analytics/weight-history?period=24h|7d|30d&limit=5`: line-chart на inline SVG. Два переключателя — view (источники / темы) и период. Top-5 линий по последней точке, цвета из палитры дизайн-системы (`ember-400, ember-200, tide-400, ember-500, tide-300`).
- **Карта активности** — `GET /analytics/activity`: матрица 7×24 «день недели × час» по событиям за 30 дней. Пять дискретных уровней «жара» (от пустого до плотного ember).

Графики реализованы без сторонних библиотек — только CSS + inline SVG. Это совпадает с минималистичным языком дизайн-системы и не добавляет зависимостей.

Источник данных для line-chart — коллекция `WeightSnapshot` ([models/WeightSnapshot.ts](apps/api/src/models/WeightSnapshot.ts)): cron `5 * * * *` в API ([index.ts](apps/api/src/index.ts)) вызывает [`captureWeightSnapshot()`](apps/api/src/services/snapshot.ts), которая фиксирует все `Source.weight` и `TopicWeight.weight` с единой меткой времени. Альтернативу — реконструкцию из `events × EVENT_DELTA × DAILY_DECAY` — отвергли как дорогую (O(N_events) на каждый запрос) и хрупкую (любая правка формулы «ломает» прошлое). Для демо есть ручной триггер `POST /admin/snapshot`.

**Уникальные статьи vs события.** Hero KPI считает `articlesRead` через `$group { _id: '$articleId' }` — один сильно прокликанный материал не множится. Это согласуется с `articlesRead` в `/auth/me/stats` (для LogoutModal/Goodbye). `readingMinutes` берёт `$max` `Article.readingTimeMin` на статью (одна статья — одно значение, даже если по ней есть и click, и save).

**Bar-chart по дням недели** считается с двойной группировкой: сначала `(dayOfWeek, articleId) → $max readingTimeMin` (статья, прочитанная в понедельник и вторник, входит дважды — в каждый день по разу; но если в один день и click, и save — учитывается один раз), затем `dayOfWeek → $sum`. Day-of-week нормализован: 0=пн … 6=вс (та же логика, что в `/analytics/activity`).

**Прототип vs реализация.** Прототип `AnalyticsScreen.jsx` показывал только hero + два узких блока («Время по темам» stacked-bar и «Растущие источники»). Текущая реализация добавляет hero ровно с теми же 4 KPI и сохраняет богатые 5 блоков под ним — комбинация «visual punch комиссии» + «содержательная глубина для защиты алгоритма».

### 6.8 Профиль пользователя — `ProfilePage.tsx` (не реализовано)

Источник макета: `apps/web/design/desktop-app/ProfileScreen.jsx`. Открывается **не из основной навигации**, а кликом по нижнему блоку сайдбара (Avatar + имя + email — весь блок кликабельный). В сайдбаре блок становится активным (фон `--ember-50`, имя цветом `--ember-600`).

**Структура:**
- **Шапка-крошки** (`14 px 32 px`, фон `--paper-1`): иконка `user` → «Профиль» → текущий таб; справа моноширинно — ID пользователя и дата регистрации.
- **Header card** (`28 px` паддинг, `border-radius 14`): аватар 88 px с кнопкой-камерой «сменить фото», имя на Fraunces 32 px, email моноширинно, четыре `Stat`-блока с разделителями: «дней чтения / материалов / источников / средний вес». Decorative flow-линии в правом верхнем углу (opacity 0.07). Справа кнопка «Поделиться» (`external-link`).
- **Табы** (4 штуки, активный — `border-bottom 2px var(--bord-400)` и тот же цвет текста):
  1. **Аккаунт** (`user`)
  2. **Чтение** (`book-open`)
  3. **Уведомления** (`bell`)
  4. **Безопасность** (`shield`)

**Таб «Аккаунт»** — настройки учётной записи. Реализован.

Имя сохраняется явной кнопкой «Сохранить имя» (`PATCH /auth/me`) — для смены имени смысл «осознанного шага» сохраняется. Остальные настройки персистятся через `PATCH /auth/me/preferences` с тем же debounced UX, что у «Чтения»: 400 мс после последнего тыка, индикатор «Сохраняем… / Настройки сохранены / Не удалось сохранить» под карточкой.

- **Отображаемое имя** — text field 320 px. `PATCH /auth/me { name }` по кнопке.
- **Email** — три состояния в одной строке:
  - `idle`: текущий адрес + `Tag tone="success"` «Подтверждён» + кнопка `ghost` «Сменить».
  - `editing`: инлайн-форма с двумя инпутами (новый email + текущий пароль) и кнопками «Отменить / Отправить ссылку». Локальная валидация (regex + проверка «не совпадает с текущим») отсекает явный мусор до отправки. Submit дёргает `POST /auth/email/change-request { newEmail, currentPassword }`.
  - `pending-confirm`: панель «Письмо отправлено на foo@bar.com. Ссылка действует один час» + кнопка «Запросить заново» (возврат в `editing`). Состояние держится локально (не персистится — токен живёт независимо в БД). Когда `user.email` обновляется (после клика по ссылке из письма → [`ConfirmEmailPage`](apps/web/src/pages/ConfirmEmailPage.tsx) → `POST /auth/email/confirm` → `AuthContext.setUser`), `useEffect` сравнивает `user.email === pendingEmail` и автоматически возвращает форму в `idle`.

Безопасность: смена требует подтверждения текущего пароля (без него угнанная сессия позволяла бы тихо переадресовать аккаунт). Письмо отправляется НА НОВЫЙ адрес через [`sendEmail`](apps/api/src/services/email.ts) — это второй фактор: пользователь должен иметь доступ к новому ящику. Параллельно отправляется security-уведомление НА СТАРЫЙ адрес («запрошена смена email на …, если это не вы — срочно смените пароль») — если кто-то угнал сессию, владелец старого ящика увидит и сможет среагировать до подтверждения. Подтверждение защищено `requireAuth` + проверкой `token.userId === req.user.id` — перехваченная ссылка на общем компьютере не позволит чужой сессии подтвердить смену.
- **Язык интерфейса** — `SegmentedControl` (Русский / English). Сохраняется в `preferences.language` (default `'ru'`). UI **полностью переключаемый** через собственный i18n-словарь без сторонних библиотек (см. ниже). Бейдж «в разработке» снят.
- **Тема оформления** — `SegmentedControl` (Бумага / Чернила / Авто). Сохраняется в `preferences.theme` (default `'paper'`). **Реально переключает оформление** через `ThemeProvider` ([`apps/web/src/theme/`](apps/web/src/theme/)): проставляет `data-theme="paper"` или `data-theme="ink"` на `<html>`, CSS-токены из [tokens.css](apps/web/src/styles/tokens.css) (блок `[data-theme="ink"]`) подменяют сырые `--paper-*`/`--ink-*` и семантические `--bg-*`/`--fg-*`/`--accent-*` на тёплый dark-палитру. Режим `auto` слушает системный `prefers-color-scheme: dark` через `matchMedia` и переключается живьём при смене темы macOS. Чтобы не было FOUC, [main.tsx](apps/web/src/main.tsx) синхронно проставляет `data-theme` ДО первого React-рендера. Бейдж «в разработке» снят. Always-dark экраны (AnalyticsPage, GoodbyeScreen) не зависят от темы — у них `--night-*` и константы `--always-paper`/`--always-dim`.
- **Часовой пояс** — моно-текст с IANA-id. На монтировании компонент берёт `Intl.DateTimeFormat().resolvedOptions().timeZone` и, если в `preferences.timezone` пусто — автосохраняет (так профиль авторегистрируется на первый зашедший браузер). Если значение в БД и в браузере расходятся (пользователь сменил систему) — рядом появляется кнопка «Обновить». **Реально используется**: cron'ы уведомлений (daily, weekly, weight-changes) идут по локальному времени пользователя через `Intl.DateTimeFormat(tz)` в [`services/notifications.ts`](apps/api/src/services/notifications.ts) → `getLocalTime()`. Пустой timezone остаётся на UTC (старое поведение — старые аккаунты не должны внезапно начать получать уведомления в другое время).

**Таб «Чтение»** — параметры, влияющие на ранжирование. Реализован полностью.

Источник правды — `User.preferences` (см. раздел 5). Все настройки сохраняются автоматически через debounced PATCH `/auth/me/preferences` (400 мс после последнего изменения) — без отдельной кнопки «Сохранить»; индикатор «Сохраняем… / Изменения сохранены / Не удалось сохранить» под карточкой даёт обратную связь. Оптимистичное обновление локального стейта, на ошибке — откат к серверному значению.

- **Дневная цель** — `<input type="range">` 1–20 материалов/день. Сохраняется в `preferences.dailyGoal`. Сейчас в формулу не входит — задел для боковой подсказки «вы прочитали 5/6 на сегодня». Помечена бейджем «в разработке», но сама настройка живая и сохраняется.
- **Время чтения** — `SegmentedControl`: утро / день / вечер. Сохраняется в `preferences.readingTime`. Задел для time-of-day boost'а (бейдж «в разработке», но сохранение работает).
- **Окно пересчёта весов** — `SegmentedControl`: 7 / **30** / 90 дней. Сохраняется в `preferences.recalcWindowDays`. **Реально меняет поведение**: подменяет окно в [`services/userTaste.ts`](apps/api/src/services/userTaste.ts) (taste-вектор) и в [`routes/analytics.ts`](apps/api/src/routes/analytics.ts) → `topic-distribution`. При смене значения `PATCH /auth/me/preferences` принудительно инвалидирует taste-кэш, чтобы следующий `/feed` пересчитался с новым окном. «7 дней» — модель нервнее (быстро реагирует на смену интересов, быстро забывает), «90 дней» — стабильнее и медленнее.
- **Скрывать прочитанное** — toggle. Сохраняется в `preferences.hideRead`. **Реально меняет поведение**: `routes/feed.ts` собирает `Event.distinct('articleId', { userId, kind: 'read' })` и исключает эти статьи через `$nin`. Фильтр на стадии БД, а не пост-ранжирования — не возим зря трафик и не тратим cycles на расчёт score для статей, которые потом всё равно выбросим. При смене флага инвалидируется taste-кэш — иначе пересчёт ленты будет ranked по старому набору событий.
- **Тихие темы** — реализовано на той же сущности `TopicWeight.muted`, что и soft-delete в InterestsPage (раздел 6.5). Просто другой UI-инициатор: чипы с `×` (DELETE `/interests/mute/:topic`) + кнопка «+ Добавить» с inline-инпутом (POST `/interests/mute { topic }`) + блок «Подсказки» с курируемыми чипами из [`data/starterTopics.ts`](apps/web/src/data/starterTopics.ts) для быстрого заглушения. Восстановление через `DELETE /interests/mute/:topic` намеренно не делает тему explicit (в отличие от `POST /interests/explicit`, который ещё и в активные тащит).

**Таб «Уведомления»** — реализован полностью. Источник правды — `User.notifications` (см. раздел 5), сами уведомления — отдельная коллекция `notifications`.

Четыре триггера:
- **Утренняя сводка** (`daily`) — каждый день в **локальные 08:00** пользователя: топ-5 материалов за 24 ч, ранжированных тем же `rankArticle()`, что и `/feed`. Cron `0 * * * *` (срабатывает каждый час в :00), внутри `runDailySummaries({ scheduledHour: 8 })` сравнивает локальный час пользователя из `preferences.timezone` с целевым 08:00 через `Intl.DateTimeFormat`.
- **Недельный обзор** (`weekly`) — каждое **локальное воскресенье 08:00**: топ-8 за 7 дней. Cron `0 * * * *`, фильтр `{ scheduledHour: 8, scheduledDayOfWeek: 0 }` (0 = воскр).
- **Проблемы с источниками** (`sourceProblems`) — `Source.status='error'` и `lastFetchedAt` старше 24 ч. Cron `15 * * * *` (раз в час, минута :15 — отступ от пулла :00). Без TZ-фильтра: триггер сам по себе почасовой «когда обнаружили проблему, тогда и сказали». Дедупликация: одна запись на (userId, sourceId) за 7 дней.
- **Резкое изменение веса** (`weightChange`) — `|current.weight − oldest.weight| > 0.3` за 7 дней, где `oldest` — самый ранний `WeightSnapshot` в окне. Cron `0 * * * *`, фильтр `{ scheduledHour: 9 }` — час позже daily summary, чтобы пользователь сначала увидел утренний топ. Дедупликация: одна на (userId, kind, key) за 7 дней.

**Локализация cron'ов.** Раньше cron'ы били в фиксированные UTC-часы (`0 8 * * *` и т. д.) — москвич получал «утреннюю сводку» в 11:00, владивостокец в 18:00. Теперь они срабатывают каждый час в :00, а внутри генераторы фильтруют пользователей по их локальному времени. Пустой `preferences.timezone` (старые аккаунты) откатывается к UTC, чтобы поведение для них не менялось задним числом. Невалидный IANA-id (опечатка в API) тоже откатывается на UTC и не валит cron. Точность ограничена шагом cron'а — час; идеально для всех целочисленных смещений (Россия, Европа, Америка), для зон с :30/:45 (India, Nepal) уведомление дрейфует до 30 мин — приемлемо в дипломном scope. Подробнее — в шапке [`services/notifications.ts`](apps/api/src/services/notifications.ts).

Канал доставки (`channel`):
- `inapp` — запись в коллекцию `notifications`, видна в bell-dropdown в Sidebar.
- `email` — реальная отправка через [`services/email.ts`](apps/api/src/services/email.ts) (nodemailer + SMTP по переменным `SMTP_*` в `.env`). В коллекцию `notifications` НЕ пишется (намеренно: пользователь выбрал email → не засоряем UI). При пустых SMTP-креденшлах сервис деградирует в `[email-stub]` console.log — продукт работает без настройки.
- `both` — параллельно: и в коллекцию, и через `sendEmail()`.

UX в табе: те же debounced PATCH 400 мс, оптимистичное обновление, откат на ошибке (как в табе «Чтение»). Дополнительно — карточка «Демо для защиты» с кнопкой «↻ Прогнать», триггерящей `POST /admin/notifications { kind: 'all' }` — все 4 генератора подряд. Полезно на демо: ткнул, через секунду в bell появилось «утренняя сводка», не дожидаясь 08:00 UTC.

**Bell в Sidebar** ([`components/NotificationsBell`](apps/web/src/components/NotificationsBell/NotificationsBell.tsx)) — Lucide-иконка справа от wordmark «ForU» в brand-блоке. Бэйдж `--ember-400` с числом непрочитанных (скрыт при 0). Клик открывает floating panel 360 px справа: список последних 30 уведомлений, иконка по типу (`◔ ◕ ⚠ ◐`), относительное время («5 мин назад»), dot-индикатор непрочитанного, «Прочитать всё» в шапке. Outside-click и ESC закрывают. Счётчик непрочитанных поллится раз в 60 сек.

Эндпоинты для экрана и bell — см. раздел 7.

**Таб «Безопасность»**:
- **Пароль** — кнопка `secondary icon=key` «Сменить пароль» → модалка с текущим/новым/подтверждением.
- **Двухфакторная аутентификация** — реализовано. Toggle с двумя путями: выключена → клик открывает `EnableTwoFactorModal` (3-шаговый мастер: пароль → QR+код → 10 backup-кодов один раз); включена → подпись «Активна с …», клик открывает `DisableTwoFactorModal` (пароль + TOTP/backup-код, бэк требует оба фактора). Под toggle — отдельный Row «Резервные коды (N/10 осталось)» с кнопкой `⟳ Обновить коды` → `RegenerateBackupCodesModal` (пароль + **строго TOTP**, не backup — иначе утёкший backup мог бы выпустить новую пачку). Все три модалки лежат в [`components/TwoFactorModals/`](apps/web/src/components/TwoFactorModals/), общий CSS-модуль, под капотом — те же `Modal`-обёртка и ApiError-обработка, что у `ChangePasswordModal`. В шапке поля `description` динамически меняется текст: «Осталось 1 — скоро коды закончатся» (ember-цветом) → «Осталось 8 из 10» (нейтрально).
- **Логика login flow с 2FA**: `LoginPage` стала двухшаговой. После правильного пароля бэк вернёт `{ requires2FA: true, challengeToken, challengeTtlSeconds }` — фронт переключается на второй шаг с inputом TOTP, чекбоксом «использовать резервный код» (меняет placeholder и подсказку) и кнопкой «← Войти под другим аккаунтом» (сбрасывает challenge и пароль). На успехе `/auth/2fa/verify` создаётся серверная сессия + cookie. При истёкшем challenge (401) — автоматический возврат на шаг 1 с понятным сообщением. Подробности — в [`pages/LoginPage.tsx`](apps/web/src/pages/LoginPage.tsx).
- **Включение 2FA отзывает другие сессии**. Аналогично смене пароля (`/auth/password`) — текущая остаётся, остальные выкидываются. Семантика OWASP: включение второго фактора часто следует за подозрением на компрометацию, остальные устройства должны перелогиниться. Реализовано в `POST /auth/2fa/enable` через `revokeOtherSessions(userId, currentSid)`. Выключение и regenerate — не отзывают сессий (это управление учётной записью, не утрата доверия).
- **Уведомление по email при включении 2FA** — на email пользователя уходит security-письмо «двухфакторная аутентификация включена». Если 2FA включил не сам владелец (а угнавший сессию), хозяин ящика увидит уведомление и сможет сбросить пароль (отзыв всех сессий + 2FA-секрет не работает без пароля). Реализовано в `POST /auth/2fa/enable` через `sendEmail()` после `revokeOtherSessions`.
- **Активные сессии** — реализовано. Карточка рендерит все живые `Session` пользователя из `GET /auth/sessions`. Каждая строка: распарсенный User-Agent («Chrome на macOS», без библиотек — простой regex по UA, см. `describeUserAgent` в [ProfilePage.tsx](apps/web/src/pages/ProfilePage.tsx)), IP и относительное время `last seen` («5 мин назад»). Текущая сессия (`current: true` — её `sid` совпадает с `req.sessionId` из JWT этого запроса) помечена `Tag tone="success"` «Активна» и кнопки «Завершить» не имеет. Остальные — кнопка `secondary` «Завершить» → `DELETE /auth/sessions/:id` с оптимистичным удалением из локального стейта (на ошибке — откат + reload). Бэк отказывается завершать **текущую** сессию через этот эндпоинт (400 «используйте /auth/logout»), чтобы клиент не получил «осиротевший» cookie без серверной сессии.
- **Сеанс** — карточка с описанием и кнопкой `secondary icon=log-out` «Выйти из аккаунта» (триггерит `LogoutModal`, см. 6.9).
- **Опасная зона** — карточка с розовым фоном `#F8EFE8` и бордером `#E8C5B0`, кнопка `variant="danger" icon=trash-2` «Удалить аккаунт». Backend: `DELETE /auth/me` каскадно сносит `User + Source + Event + TopicWeight + WeightSnapshot + SavedArticle + HiddenArticle` + статьи осиротевших источников (Article'ы при будущей URL-дедупликации могут принадлежать другим пользователям).

Полный список новых эндпоинтов для этого экрана — см. раздел 7, подраздел «TBD (доделать)».

### 6.9 Выход из аккаунта — `LogoutModal` + `GoodbyeScreen` (не реализовано)

Триггерится из двух мест: иконка `log-out` в подвале сайдбара (рядом с профильным блоком) и кнопка «Выйти из аккаунта» в табе «Безопасность» (см. 6.8). Сейчас сайдбар вызывает `useAuth().logout()` напрямую — без подтверждения и без прощального экрана.

#### LogoutModal

Источник: `apps/web/design/desktop-app/LogoutFlow.jsx`, компонент `LogoutModal`. Модалка 480 px на затемнённом фоне `rgba(26, 24, 20, 0.4)` с анимацией fade + pop (180 ms cubic-bezier(0.2,0.8,0.2,1)).

- **Шапка**: иконка `log-out` в скруглённом квадрате с фоном `--bord-50` (44 px), заголовок «Выйти из ForU?» (Fraunces 26 px), подзаголовок италиком: «История чтения, веса тем и список источников останутся на сервере и встретят вас при следующем входе».
- **Summary-плашка** на `--bg-sunken`: 4 stat-блока в одну строку с тонкими разделителями — дней / материалов / источников / средний вес. Те же цифры, что в Header card профиля.
- **Опции** (стилизованные чекбоксы с фоном `--bord-50` для активного):
  - «Запомнить email» (checked по умолчанию) — при следующем входе email уже подставлен.
  - «Очистить локальный кэш» — снести `localStorage`/`sessionStorage` (что фронт там держит — отдельный вопрос).
- **Подвал**: подсказка `esc · отмена` моноширинно слева, кнопки `ghost` «Остаться» + `primary` «Выйти» (с фоном `--bord-400`) справа.
- ESC закрывает модалку без выхода.

#### GoodbyeScreen

Источник: тот же файл, компонент `GoodbyeScreen`. Полноэкранный финальный жест перед редиректом в `AuthScreen`. Фон `--ink-0` (Night surface), decorative flow-линии opacity 0.07. Единственный экран продукта (помимо аналитики), использующий инвертированную палитру.

- **Status pill** — «сеанс завершён · 14:32» в моноширинном шрифте с маленьким кружком `--bord-300` слева.
- **Заголовок** на Fraunces 56 px / opsz 144: «До встречи, Анна.» + второй строкой курсивом цветом `--bord-300`: «Поток подождёт.»
- **Italic-параграф**: краткий summary поведения («за эти 30 дней вы прошли 312 материалов и отложили 18. Веса тем сохранены — ваша лента будет ждать вас в том же виде»).
- **Stats strip** в карточке `--night-1` с бордером `--night-edge`: 4 stat-блока — прочитано / отложено / средний вес / время в неделю.
- **Кнопки**: `primary` «Войти снова» (`log-in`, фон `--bord-400`) + ghost-кнопка «Закрыть приложение» с тонким бордером `--night-edge`.
- **Foot**: «forU · v1.0 — собрано для тех, кто читает медленно» (моноширинно, `--ink-3`).

В макете обе кнопки ведут в `AuthScreen`. В реальной web-сборке кнопка «Закрыть приложение» программно вкладку не закроет — в реализации логично заменить на «Вернуться на landing» или скрыть совсем.

**Реализация:**
- `components/Modal/Modal.tsx` — общая обёртка для затемнённого оверлея + escape-ловушка (переиспользуется в «Сменить пароль» и в гипотетическом подтверждении «Архивировать всё» из 6.6).
- `components/LogoutModal.tsx` — конкретное содержимое модалки.
- `pages/GoodbyeScreen.tsx` — отдельный маршрут `/goodbye`. Принимает summary через query (или короткоживущий cookie до logout).
- `AuthContext.logout()` сейчас сразу зовёт `POST /auth/logout` и редиректит. Переделать в двухшаговый flow: `LogoutModal` → `/goodbye` → `/login`. Сам `POST /auth/logout` уходит при переходе на `/goodbye`, чтобы cookie был стёрт до показа экрана.

---

## 7. API — полная справка

Базовый URL: `http://localhost:4000`. Все запросы JSON.

Авторизация: два HttpOnly cookie на каждой сессии:
- `token` — короткоживущий access-JWT (15 минут). Содержит claim `sub` (userId) и `sid` (ссылка на серверный документ `Session`).
- `refresh_token` — опаковый 64-hex (32 байта энтропии), живёт 30 дней. В БД хранится только sha256-хеш. Используется ТОЛЬКО на `POST /auth/refresh`.

Все запросы, кроме `/auth/register`, `/auth/login`, `/auth/logout`, `/auth/refresh`, `/auth/password/forgot`, `/auth/password/reset`, `/sources/suggest` и `/health`, проходят через middleware `requireAuth` ([middleware/auth.ts](apps/api/src/middleware/auth.ts)). Middleware кроме подписи JWT проверяет, что соответствующий документ `Session` ещё жив — это и есть серверный отзыв: `POST /auth/logout` удаляет `Session`, и даже не истёкший access перестаёт работать. Фронт шлёт запросы с `credentials: 'include'`, бэк отвечает с `Access-Control-Allow-Credentials: true`.

**Прозрачное обновление access на фронте.** При истечении access сервер отдаёт 401. [`apps/web/src/api/client.ts`](apps/web/src/api/client.ts) ловит 401 (кроме auth-эндпоинтов), молча зовёт `POST /auth/refresh` и повторяет исходный запрос. Параллельные 401 шарят один in-flight refresh через общий `Promise` — иначе пять параллельных запросов после истечения дёргали бы `/auth/refresh` пять раз. Если `/auth/refresh` тоже вернул 401 (refresh мёртв, сессия отозвана с другого устройства) — редирект на `/login`.

### Аутентификация

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| POST | `/auth/register` | Создать аккаунт `{ email, name, password }`; создать `Session`, выдать access + refresh в cookie | [routes/auth.ts](apps/api/src/routes/auth.ts) |
| POST | `/auth/login` | Вход `{ email, password }`; создать новую `Session` (старые сессии пользователя не трогаем — семантика «вход на ещё одном устройстве»), выдать access + refresh | ↑ |
| POST | `/auth/logout` | Серверный отзыв: удалить `Session` по `sid` из access (или fallback по refresh-cookie, если access уже истёк). Стереть оба cookie. После — даже не истёкший access перестаёт работать | ↑ |
| POST | `/auth/refresh` | Обмен `refresh_token` cookie на свежий access (15 мин). Refresh НЕ ротируется — простая реализация без race на параллельных вызовах, защита держится за счёт sha256-хеша в БД, HttpOnly и SameSite=Lax | ↑ |
| GET | `/auth/me` | Текущий профиль (id, email, name); 401 если нет валидной сессии | ↑ |
| GET | `/auth/me/stats` | Сводка «отношений с продуктом»: `{ daysActive, articlesRead, sourcesCount, avgSourceWeight, savedCount }`. Используется в `LogoutModal`, `GoodbyeScreen` и шапке `ProfilePage` | ↑ |
| PATCH | `/auth/me` | Частичное обновление профиля (поддерживается `{ name }`; смена email — отдельный flow `/auth/email/change-request` + `/auth/email/confirm` ниже) | ↑ |
| PATCH | `/auth/me/preferences` | Частичное обновление настроек таба «Чтение»: `{ dailyGoal?, readingTime?, recalcWindowDays?, hideRead? }`. Возвращает полного user (с подставленными дефолтами для старых аккаунтов). При смене `recalcWindowDays` или `hideRead` инвалидирует taste-кэш | ↑ |
| POST | `/auth/password` | Смена пароля `{ currentPassword, newPassword }`. Текущий проверяется через `verifyPassword` (timing-safe). После успеха отзываются ВСЕ другие сессии пользователя (`revokeOtherSessions`) — семантика «выкинуть остальные устройства». Текущая сессия остаётся (иначе пользователь моментально получил бы 401 в той же вкладке). Ответ: `{ ok, otherSessionsRevoked }` | ↑ |
| POST | `/auth/password/forgot` | Запрос на восстановление: `{ email }`. Всегда отвечает 200 (защита от user enumeration). Если email есть — создаёт `PasswordResetToken` (32 байта, TTL 1 ч), отправляет ссылку через [`sendEmail`](apps/api/src/services/email.ts) (реальный SMTP или `[email-stub]` console.log при пустом конфиге). Сбрасывает все предыдущие токены пользователя | ↑ |
| POST | `/auth/password/reset` | Подтверждение восстановления: `{ token, newPassword }`. Проверяет токен на существование и срок, обновляет `passwordHash`, удаляет ВСЕ токены пользователя (password-reset И email-change). Дополнительно отзывает ВСЕ живые сессии (`revokeUserSessions`) — после смены пароля по почте никаких висящих вкладок быть не должно (OWASP recommendation). Новую сессию не выдаёт — пользователь логинится вручную | ↑ |
| POST | `/auth/email/change-request` | Шаг 1 смены email: `{ newEmail, currentPassword }`. Re-auth текущим паролем + проверка занятости (общая фраза «адрес недоступен» против user enumeration), стираем все предыдущие токены пользователя, создаём `EmailChangeToken` (32 байта, TTL 1 ч), отправляем ссылку через `sendEmail` на НОВЫЙ адрес (это второй фактор) и параллельно security-уведомление «запрошена смена email» на СТАРЫЙ адрес (защита от тихого захвата угнанной сессией). Ответ: `{ ok, newEmail }` (для UI «проверьте письмо на …») | ↑ |
| POST | `/auth/email/confirm` | Шаг 2 смены email: `{ token }`. `requireAuth` + проверка `token.userId === req.user.id` (перехваченная ссылка на общем компьютере не подтвердится из чужой сессии). Повторная проверка занятости `newEmail` (race с параллельной регистрацией → 409). Успех: `User.email = newEmail`, стираем все токены пользователя. Сессии НЕ отзываем — это переименование адреса, не утрата доверия к устройствам. Ответ — обновлённый user в формате `serializeUser` (AuthContext подменит state одним setState) | ↑ |
| GET | `/auth/sessions` | Список живых сессий пользователя для UI «активные сессии» в табе «Безопасность» ProfilePage. Каждый элемент: `{ id, userAgent, ip, lastSeenAt, createdAt, expiresAt, current }`. Флаг `current: true` — у той сессии, чей `sid` лежит в access JWT этого запроса (по нему фронт показывает «Активна» вместо «Завершить»). Сортировка по `lastSeenAt:-1` — самая свежая первой. Истёкшие документы фильтруются явно (TTL-демон Mongo проходит раз в 60 сек, может отстать) | ↑ |
| DELETE | `/auth/sessions/:id` | Завершить чужую сессию из списка. Атомарный фильтр `(sid, userId)` — пользователь не может отозвать чужую сессию подбором sid. Если `sid === req.sessionId` — 400 «используйте /auth/logout» (текущая сессия требует ещё и чистки cookie на клиенте, через этот эндпоинт не идём). Идемпотентно: если документа уже нет (истёк, удалён другим устройством) — 200 `{ ok, removed: false }` | ↑ |
| DELETE | `/auth/me` | Каскадное удаление аккаунта: `User + Source + Event + TopicWeight + WeightSnapshot + SavedArticle + HiddenArticle + Article` (статьи осиротевших источников) + все `Session` + `PasswordResetToken` + `EmailChangeToken` пользователя. Стирает оба cookie | ↑ |
| POST | `/auth/2fa/setup` | Шаг 1 включения 2FA: `{ password }`. Re-auth текущим паролем, генерация нового TOTP-секрета (20 байт → base32, 32 символа). Возвращает `{ secret, otpauthUrl, qrDataUrl, digits, periodSeconds }`. Секрет в БД ещё **не** сохраняется — фронт держит его в стейте до confirm, иначе при отказе пользователя в БД оставались бы «висящие enrollment'ы». QR — data-URL PNG от библиотеки `qrcode` | ↑ |
| POST | `/auth/2fa/enable` | Шаг 2 включения: `{ secret, code }`. Проверяет код против secret (RFC 6238). На успехе: сохраняет secret, генерирует 10 backup-кодов формата `xxxx-xxxx`, хеширует через scrypt, возвращает плейн-список **один раз**. Отзывает все остальные сессии пользователя (`revokeOtherSessions`) — OWASP-style «новый фактор = выкинуть остальные устройства». Отправляет security-уведомление на email пользователя (`sendEmail`) — задел против тихого включения 2FA угнанной сессией. Ответ: `{ ok, backupCodes: string[], otherSessionsRevoked: number }` | ↑ |
| POST | `/auth/2fa/verify` | Шаг 2 логина: `{ challengeToken, code }`. challengeToken получен из `/auth/login`. Сначала проверяем как TOTP с защитой от replay (minAcceptableStep = lastUsedTotpStep + 1), не подошёл — пробуем как backup-код (одноразовый, удаляется из массива при успехе). На успехе создаётся `Session`, выставляются cookie, возвращается `{ ...serializeUser, usedBackupCode, backupCodesRemaining }` | ↑ |
| POST | `/auth/2fa/disable` | Выключение 2FA: `{ password, code }`. Требует **оба** фактора (как GitHub) — без этого угнанная сессия с известным паролем могла бы выключить 2FA одним запросом. code — TOTP или backup. Чистит secret, backupCodes, ставит enabled=false | ↑ |
| POST | `/auth/2fa/backup-codes/regenerate` | Выпуск новой пачки backup-кодов: `{ password, code }`. **Принимает только TOTP**, не backup-код (защита: утёкший backup не должен позволять выпустить новую пачку — нужно доказательство живого аутентификатора). Старые хеши перезаписываются мгновенно. Ответ: `{ ok, backupCodes: string[], count: 10 }` | ↑ |

Пароли хешируются `scrypt` из встроенного `node:crypto` (см. [services/password.ts](apps/api/src/services/password.ts)). JWT собирается руками — HS256, base64url, HMAC-SHA256 — см. [services/jwt.ts](apps/api/src/services/jwt.ts). TTL: access — 15 минут, refresh — 30 дней.

### Источники

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/sources` | Список источников пользователя | [routes/sources.ts](apps/api/src/routes/sources.ts) |
| POST | `/sources` | Добавить источник `{ name, url, kind?, category? }` | ↑ |
| DELETE | `/sources/:id` | Удалить источник + связанные статьи | ↑ |
| POST | `/sources/:id/refresh` | Дёрнуть ML-сервис, выкачать свежие статьи | ↑ |
| POST | `/sources/discover-rss` | Auto-discover RSS-фидов по URL сайта. Прокси к ML `/discover-rss`. Body: `{ siteUrl }`, ответ: `{ candidates: [{ url, title, kind }] }`. Пустой массив — норма (страница без объявленных фидов) | ↑ |
| POST | `/sources/opml` | Массовый импорт RSS-источников из OPML. Body: `{ opml: "<xml>...</xml>" }`. Парсит `<outline xmlUrl="..." text="..." />` regex'ом без XML-зависимостей. Дедупликация по `(userId, url)`. Ответ: `{ added, skipped, total }` | ↑ |
| POST | `/sources/suggest` | **Публичный** (без `requireAuth`): по `{ topics: string[] }` возвращает дедуплицированный список рекомендованных RSS из курируемой карты [`data/topicSuggestions.ts`](apps/api/src/data/topicSuggestions.ts). Используется на 3-м шаге `RegisterPage` для превью источников ДО создания аккаунта. Монтируется отдельным `publicSourcesRouter` до `requireAuth`-блока в [index.ts](apps/api/src/index.ts) | ↑ |
| POST | `/sources/reorder` | Перезаписать порядок источников после drag-and-drop. Body: `{ ids: string[] }` — полный список id источников пользователя в новом визуальном порядке. Валидация: все id валидные ObjectId + принадлежат пользователю + количество совпадает с числом источников пользователя (защита от частичной перезаписи при параллельных вкладках). Запись — единый `bulkWrite` с `$set: { order: index }`. См. §6.4 | ↑ |

### Лента

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/feed?limit=50` | Лента из всех активных источников, ранжированная | [routes/feed.ts](apps/api/src/routes/feed.ts) |

Ответ: массив с `id, sourceId, sourceName, title, snippet, url, publishedAt, topics, readingTimeMin, score`.

### События

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| POST | `/events` | Зафиксировать событие `{ articleId, kind }`, пересчитать веса. При `kind='hide'` — дополнительно upsert в `HiddenArticle` (жёсткое скрытие, статья не появится в `/feed` и сводках) | [routes/events.ts](apps/api/src/routes/events.ts) |

Где `kind` — `'view' | 'click' | 'save' | 'read'`. Ответ содержит обновлённый `newSourceWeight` и `affectedTopics` для немедленной визуализации на фронте.

> На фронте этот эндпоинт используется только для `click` (открытие статьи). Для `save` используется `POST /saved/:articleId` — он сам пишет Event и обновляет веса.

### Сохранённое

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/saved` | Список закладок пользователя (FeedItem[], свежее сверху) | [routes/saved.ts](apps/api/src/routes/saved.ts) |
| POST | `/saved/:articleId` | Добавить закладку (идемпотентно) + Event `save` + обновление весов | ↑ |
| DELETE | `/saved` | «Архивировать всё» — массовое удаление закладок пользователя. Не пишет события и не меняет веса. Ответ `{ ok, removed: number }`. См. 6.6 | ↑ |
| DELETE | `/saved/:articleId` | Убрать закладку (без события и без изменения весов) | ↑ |

Архитектурное решение: закладки хранятся в отдельной коллекции `SavedArticle` (а не вычисляются из `events`). Подробное обоснование — в шапке файла [`models/SavedArticle.ts`](apps/api/src/models/SavedArticle.ts).

### Скрытое

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/hidden` | Список жёстко скрытых статей пользователя (FeedItem[], `hiddenAt` desc). Заготовка под будущий UI «Скрытые / восстановить» | [routes/hidden.ts](apps/api/src/routes/hidden.ts) |
| DELETE | `/hidden` | Массовое восстановление: убрать ВСЕ записи `HiddenArticle` пользователя. Накопленный негативный сигнал к весам не откатывается. Ответ `{ ok, removed: number }` | ↑ |
| DELETE | `/hidden/:articleId` | Вернуть одну статью в ленту. Идемпотентно (200 даже если записи не было) | ↑ |

Точка скрытия — `POST /events { kind: 'hide' }` (см. таблицу «События»), а не `POST /hidden`: при скрытии важно атомарно сделать Event + пересчёт весов + upsert HiddenArticle. Отдельный POST раздробил бы единый сигнал на два запроса с риском неконсистентности.

### Статьи (Reading pane)

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/articles/:id/content` | Полный «читабельный» HTML статьи для Reading pane. При первом обращении API дёргает ML `/extract` (trafilatura), результат кешируется в `Article.contentHtml`. Ответ: `{ html, readingTimeMin, cached, fetchedAt }`. Коды: 422 — страница не парсится (UI показывает fallback на оригинал), 502 — ML недоступен | [routes/articles.ts](apps/api/src/routes/articles.ts) |

Авторизация — горизонтальная: статья доступна только если её `sourceId` принадлежит текущему пользователю. Иначе 404 (не «раскрываем» факт существования чужой статьи). Поле `Article.contentHtml` объявлено как `select: false` — обычные find'ы (лента, аналитика) его не таскают, нужно явно `.select('+contentHtml')`.

### Интересы

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/interests` | Все веса тем пользователя (без `muted: true`), по убыванию | [routes/interests.ts](apps/api/src/routes/interests.ts) |
| POST | `/interests/explicit` | Сохранить стартовые темы из онбординга (`TopicWeight` с `explicit:true, weight:0.7`); идемпотентно. На уже существующих темах сбрасывает `muted` в `false` (канал восстановления удалённой темы) | ↑ |
| PATCH | `/interests/auto-mode` | Переключить `User.interestMode`: `{ mode: 'auto' \| 'manual' }`. В manual режиме events.ts не обновляет TopicWeight автоматически | ↑ |
| GET | `/interests/muted` | Список «тихих тем» — `TopicWeight` с `muted: true`. Используется в табе «Чтение» (6.8) | ↑ |
| POST | `/interests/mute` | Добавить тему в тихие: `{ topic: string }`. Если темы у пользователя нет — создаёт с `weight=0.5, explicit=false, muted=true`. Если есть — выставляет `muted=true`, вес не трогает (история накопленного сигнала сохраняется) | ↑ |
| DELETE | `/interests/mute/:topic` | Убрать тему из тихих (`muted=false`). Намеренно НЕ помечает `explicit=true` — это «верни как было до заглушения», а не «сделай активной». Канал восстановления, отличный от `POST /interests/explicit` | ↑ |
| PATCH | `/interests/:topic` | Прямая правка веса темы: `{ weight: number }`. Используется слайдером в manual режиме InterestsPage (debounce 400 мс). На бэке не требует manual-режима — авто-режим фронта блокирует слайдеры через `disabled` | ↑ |
| DELETE | `/interests/:topic` | Soft-delete темы (`TopicWeight.muted = true`). Тема перестаёт показываться и учитываться в формуле, но документ остаётся (история весов в `WeightSnapshot` валидна) | ↑ |

### Аналитика

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/analytics/hero` | 4 KPI (`articlesRead`, `readingMinutes`, `avgMinutesPerDay`, `trendPercent`) + bar-chart `weeklyBars[7]` за последние 7 дней. Параметр `period=7d\|30d\|all` влияет только на KPI; `weeklyBars` всегда за 7 дней (паттерн недели). `trendPercent: null` для `'all'` и при делении на 0 | [routes/analytics.ts](apps/api/src/routes/analytics.ts) |
| GET | `/analytics/source-weights` | Снимок весов активных источников (для bar chart) | ↑ |
| GET | `/analytics/topic-distribution` | Распределение времени чтения по темам за 30 дней | ↑ |
| GET | `/analytics/top-week` | Топ-5 источников + топ-10 тем по событиям за 7 дней | ↑ |
| GET | `/analytics/activity` | Матрица 7×24 «день × час» по событиям за 30 дней | ↑ |
| GET | `/analytics/weight-history` | Time-series весов источников и тем (для line-chart). Параметры: `period=24h|7d|30d`, `limit=5`. Источник данных — коллекция `WeightSnapshot`, заполняется cron'ом `5 * * * *` | ↑ |

Все эндпоинты, кроме `weight-history`, читают преимущественно из `events` (журнал поведенческих сигналов) — это академически важно: журнал событий — единственный честный источник истории, а веса и закладки — производные состояния. `weight-history` — исключение: для line-chart нужны исторические значения весов в дискретных точках времени, реконструкция из `events` была бы дорога и хрупка, поэтому используется отдельный лог снимков.

`hero` использует уникальность по `articleId` через `$group { _id: '$articleId' }` — это та же академическая позиция, что в `/auth/me/stats`: «прочитано» = разные статьи, а не количество событий.

### Уведомления

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/notifications/settings` | Настройки таба «Уведомления» — какие триггеры включены и канал | [routes/notifications.ts](apps/api/src/routes/notifications.ts) |
| PATCH | `/notifications/settings` | Частичное обновление: `{ daily?, weekly?, sourceProblems?, weightChange?, channel? }` | ↑ |
| GET | `/notifications?limit&unreadOnly` | Список уведомлений по `createdAt:-1`. Используется в bell-dropdown | ↑ |
| GET | `/notifications/unread-count` | Только число непрочитанных — отдельный лёгкий запрос для bell-badge (раз в 60 сек) | ↑ |
| POST | `/notifications/:id/read` | Пометить одно как прочитанное (идемпотентно) | ↑ |
| POST | `/notifications/read-all` | Пометить все непрочитанные как прочитанные | ↑ |
| DELETE | `/notifications/:id` | Удалить уведомление | ↑ |

### Служебные

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/health` | Проверка живости API |
| POST | `/admin/decay` | Ручной триггер ежедневного затухания весов (для демо) |
| POST | `/admin/backfill-embeddings` | Допросчитать `Article.embedding` для статей без эмбеддинга. Body: `{ batchSize?, maxArticles? }` |
| POST | `/admin/snapshot` | Ручной триггер снимка весов в `WeightSnapshot` (новая точка на line-chart эволюции весов сразу же) |
| POST | `/admin/poll` | Ручной триггер обхода всех активных источников (cron делает то же раз в час в `:00`). Возвращает `PollResult` с числом обработанных/упавших/вставленных |
| POST | `/admin/notifications` | Ручной триггер генераторов уведомлений. Body: `{ kind?: 'daily' \| 'weekly' \| 'source-problems' \| 'weight-changes' \| 'all' }`. Дедупликация внутри генераторов защищает от дублей при повторных нажатиях |

**Доступ к `/admin/*`** — двухступенчатая защита: `requireAuth` (JWT) + [`requireAdmin`](apps/api/src/middleware/admin.ts), который проверяет `User.role === 'admin'`. Кто становится админом — описано в [`services/adminBootstrap.ts`](apps/api/src/services/adminBootstrap.ts): на старте API пользователи с email из `.env.ADMIN_EMAILS` (CSV) получают `role='admin'`. Пустой список — `/admin/*` для всех закрыт (defaults secure). Bootstrap идёт по принципу «only promote»: пользователи, выпавшие из списка, НЕ разжалуются обратно в `'user'` — это намеренно, чтобы случайный rollback `.env` не сорвал доступ.

### TBD (доделать)

- ✅ Refresh-token-flow и серверный отзыв токенов. Реализовано через access (15 мин) + refresh (30 дней) + серверную коллекцию `sessions`. `POST /auth/logout` теперь мгновенно делает access невалидным (middleware проверяет, что Session ещё жива). См. раздел «Аутентификация» выше и [`models/Session.ts`](apps/api/src/models/Session.ts), [`services/session.ts`](apps/api/src/services/session.ts).

**Эндпоинты для не реализованных экранов (см. разделы 6.1, 6.4, 6.5, 6.8, 6.9):**

- **Профиль и сессии** (ProfileScreen, табы «Аккаунт», «Чтение», «Безопасность»):
  - ✅ `PATCH /auth/me { name? }` — частичное обновление профиля. Имя — отдельный явный «Сохранить»-flow, чтобы переименование шло осознанным шагом.
  - ✅ Смена email: `POST /auth/email/change-request { newEmail, currentPassword }` + `POST /auth/email/confirm { token }` + страница [`ConfirmEmailPage`](apps/web/src/pages/ConfirmEmailPage.tsx) на `/confirm-email?token=...` (под `ProtectedRoute`). Модель `email_change_tokens` (TTL 1 ч), привязка токена к userId на confirm'е, повторная проверка занятости адреса (race-protection), реальная отправка через `sendEmail` (или graceful `[email-stub]` console.log при пустом SMTP-конфиге) + security-уведомление на старый адрес. Сессии при смене email НЕ отзываются (это переименование, не утрата доверия к устройствам).
  - ✅ `PATCH /auth/me/preferences { dailyGoal?, readingTime?, recalcWindowDays?, hideRead?, language?, theme?, timezone? }` — настройки табов «Чтение» и «Аккаунт». Реально подменяют поведение `recalcWindowDays` (→ `userTaste.ts` + `analytics/topic-distribution`), `hideRead` (→ `feed.ts`), `language` (→ i18n-словарь), `theme` (→ ThemeProvider + tokens.css `[data-theme="ink"]`), `timezone` (→ cron'ы уведомлений). Остаются как задел `dailyGoal` и `readingTime` — UI пишет выбор в БД, чтобы при подключении бокового виджета «5/6 на сегодня» / time-of-day boost'а в формуле не потребовалась миграция данных.
  - ✅ `POST /auth/password { currentPassword, newPassword }` — смена пароля с проверкой старого через timing-safe `verifyPassword`. После успеха отзывает все остальные сессии пользователя.
  - ✅ `DELETE /auth/me` — каскадное удаление аккаунта (`User + Source + Event + TopicWeight + WeightSnapshot + SavedArticle + HiddenArticle + Article` для статей осиротевших источников + все `Session`).
  - ✅ 2FA полностью реализована (TOTP + 10 одноразовых backup-кодов). Пять эндпоинтов: `POST /auth/2fa/setup` (re-auth паролем → secret + QR), `POST /auth/2fa/enable` (secret + code → сохранение + 10 backup-кодов, отзыв других сессий), `POST /auth/2fa/verify` (challengeToken + code → сессия), `POST /auth/2fa/disable` (password + code, требует оба фактора), `POST /auth/2fa/backup-codes/regenerate` (password + TOTP, **не** backup — защита от утёкших кодов). `POST /auth/login` при `twoFactor.enabled` возвращает `{ requires2FA, challengeToken }` (5-мин JWT с `typ:'2fa_challenge'`) вместо сессии. TOTP-реализация — руками на `node:crypto` (HMAC-SHA1, base32, RFC 6238): [`services/totp.ts`](apps/api/src/services/totp.ts) с защитой от replay через `lastUsedTotpStep` и окном дрейфа ±1 шаг. Backup-коды — формат `xxxx-xxxx`, scrypt-хеши; consume сравнивает все хеши за константное время против timing-атаки ([`services/backupCodes.ts`](apps/api/src/services/backupCodes.ts)). Challenge-токен — отдельный signing-purpose ([`services/twoFactorChallenge.ts`](apps/api/src/services/twoFactorChallenge.ts)). QR — через `qrcode` (единственная новая npm-зависимость, остальное руками). UI: `EnableTwoFactorModal` (3 шага: password → QR+code → backup-codes), `DisableTwoFactorModal`, `RegenerateBackupCodesModal` в [`components/TwoFactorModals/`](apps/web/src/components/TwoFactorModals/); `LoginPage` стала двухшаговой при включённом 2FA с переключателем «использовать резервный код».
  - ✅ `GET /auth/sessions` / `DELETE /auth/sessions/:id` — список живых сессий пользователя с флагом `current` + завершение чужой сессии. Реализовано через `listUserSessions` и `revokeSessionByUser` в [`services/session.ts`](apps/api/src/services/session.ts). UI — карточка «Активные сессии» в табе «Безопасность» ProfilePage с парсингом User-Agent в человеко-читаемое «Chrome на macOS» и относительным временем «5 мин назад» (см. 6.8).

- **Интересы** (InterestsScreen с manual mode):
  - ✅ `PATCH /interests/auto-mode { mode: 'auto' | 'manual' }` — в `manual` режиме events.ts пропускает блок обновления `TopicWeight.weight`, события всё равно пишутся в `events`.
  - ✅ `PATCH /interests/:topic { weight }` — прямая правка веса (canonical-канал для слайдера в manual режиме).
  - ✅ `DELETE /interests/:topic` — soft-delete темы (флаг `TopicWeight.muted`).
  - ✅ `GET /interests/muted`, `POST /interests/mute { topic }`, `DELETE /interests/mute/:topic` — «тихие темы» для таба «Чтение». Реализовано на том же флаге `TopicWeight.muted` — формула фильтрует и активные муты, и тихие, одинаково. Семантика двух UI-инициаторов: «×» в InterestsPage — удаление активной темы, «+ Добавить» в Profile — заглушение конкретной темы по имени (даже если её ещё нет в профиле). Канал восстановления `DELETE /interests/mute/:topic` намеренно не делает тему `explicit`.

- **Источники** (3-й шаг регистрации, остальные TBD):
  - ✅ `POST /sources/discover-rss { siteUrl }` — auto-discover фидов через ML `/discover-rss` (regex по `<link rel="alternate">`).
  - ✅ `POST /sources/opml` — bulk-insert из OPML (JSON-payload `{ opml: "<xml>..." }`, regex-парсер без XML-зависимостей).
  - ✅ Статус `'updating'` в enum `Source.status` (выставляется в начале `refreshOneSource()`).
  - ✅ `POST /sources/suggest { topics: string[] }` — публичный (без auth) эндпоинт для 3-го шага регистрации; курируемая карта тема → 2-4 RSS лежит в [`data/topicSuggestions.ts`](apps/api/src/data/topicSuggestions.ts), результат дедуплицирован по URL с агрегированным `topics: string[]`.

- **Уведомления** (ProfileScreen → таб «Уведомления», CLAUDE.md 6.8) — ✅ реализовано:
  - `GET /notifications/settings`, `PATCH /notifications/settings { daily?, weekly?, sourceProblems?, weightChange?, channel? }`.
  - `GET /notifications?limit&unreadOnly`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `DELETE /notifications/:id` — для bell-dropdown в Sidebar.
  - Cron'ы: `0 8 * * *` (daily summary), `0 8 * * 0` (weekly digest), `15 * * * *` (source-problems), `0 9 * * *` (weight-changes).
  - `POST /admin/notifications { kind }` — ручной триггер для демо.
  - ✅ Реальный SMTP — подключён через nodemailer в [`services/email.ts`](apps/api/src/services/email.ts). Конфиг — `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` в `.env`. При пустых креденшлах сервис деградирует в `[email-stub]` console.log — продукт запускается «из коробки» без настройки. `deliverNotification()` в [`services/notifications.ts`](apps/api/src/services/notifications.ts) строит rich-HTML тело письма под `kind` (daily/weekly со списком статей, source-error с CTA в /sources, weight-change с CTA в /analytics).

- **События** (`POST /events`):
  - ✅ Расширен enum `kind` значением `'hide'` (см. [models/Event.ts](apps/api/src/models/Event.ts), [routes/events.ts](apps/api/src/routes/events.ts)). `EVENT_DELTA.hide = -0.10` в [ranking.ts](apps/api/src/services/ranking.ts) — единственный отрицательный delta, симметричный `save` (+0.10). Понижает `Source.weight` и (в auto-режиме) веса каждой темы статьи; clamp в `applyDelta` защищает от ухода ниже 0.

---

## 8. Алгоритм ранжирования — академическое ядро

Файл: [`apps/api/src/services/ranking.ts`](apps/api/src/services/ranking.ts).

### Формула

```
score(article, user) = w_source(user) × w_topic(article, user) × freshness(article) × (1 + boost)
```

Где:

- **`w_source(user)`** — вес источника статьи у пользователя, `[0..1]`. Хранится в `Source.weight`.
- **`w_topic(article, user)`** — среднее весов тем статьи у пользователя. Незнакомые темы получают нейтральное 0.5.
- **`freshness(article)`** — экспоненциальное затухание по возрасту. `exp(-age_hours / 48)` — за 48 часов значение делится примерно на e ≈ 2.718.
- **`boost`** — гибридный поведенческий бонус, [0..0.7]:
  - **Тематический сигнал**: `+0.2`, если хотя бы одна тема статьи имеет вес > 0.7 у пользователя.
  - **Семантический сигнал**: `+ max(0, cos(article.embedding, user_taste_vector)) × 0.5`. Эмбеддинг статьи и `user_taste_vector` (взвешенное среднее эмбеддингов положительно оценённых статей за 30 дней) — см. [`services/userTaste.ts`](apps/api/src/services/userTaste.ts).

### Обновление весов

Каждое событие меняет веса источника и каждой темы статьи:

```
EVENT_DELTA = {
  view:  0.00,
  click: 0.05,
  save:  0.10,
  read:  0.15,
  hide: -0.10,
}
```

После прибавки — clamp в `[0..1]`. Файл: `applyDelta()` в [`ranking.ts`](apps/api/src/services/ranking.ts).

### Затухание

Раз в сутки все веса умножаются на `DAILY_DECAY = 0.99`. За 30 дней без событий вес уменьшается примерно в 0.74 раза. Цель — «забывание» старых предпочтений за ~3 месяца.

### Защита формулы

Преимущества формулы для академического контекста:
- **Прозрачность.** Каждый коэффициент имеет осмысленную интерпретацию.
- **Объяснимость.** Можно показать пользователю, почему статья наверху ленты.
- **Управляемость.** Каждый параметр (halfLife, EVENT_DELTA, DAILY_DECAY) — отдельная гипотеза, можно изолированно тестировать.
- **Расширяемость.** `boost` инкапсулирует «нелинейные» сигналы — туда сейчас падает гибридная схема (горячие темы + семантическая близость).

### Семантический boost — эмбеддинги статей и taste-вектор

**Эмбеддинги статей.** Считаются в Python-сервисе моделью `paraphrase-multilingual-MiniLM-L12-v2` (384 измерения, понимает русский и английский). Реализация — [`apps/ml/analyzers/embedder.py`](apps/ml/analyzers/embedder.py): lazy-загрузка модели при первом обращении, батчевый encode для производительности, кеш модели в именованном volume `foru-ml-hf-cache` (живёт между ребилдами образа).

**Когда считаются:**
- При парсинге источника — флаг `embed=true` в `POST /parse` (включён по умолчанию). Эмбеддинги уезжают в Mongo одной транзакцией с самой статьёй.
- Постфактум — `POST /admin/backfill-embeddings { batchSize?, maxArticles? }`. Идёт по статьям без `embedding`, бьёт их батчами в `POST /embed` и пишет векторы через `bulkWrite`. Нужно один раз — при первом включении ML-обогащения, чтобы накопленный фид не был «слепым».

**Taste-вектор пользователя.** [`services/userTaste.ts`](apps/api/src/services/userTaste.ts) — взвешенное среднее эмбеддингов статей с положительными событиями (`click/save/read`) за последние 30 дней. Вес каждой статьи — `EVENT_DELTA[kind] × exp(-age_days / 15)`, чтобы свежие и сильные сигналы перевешивали старые. На одну статью учитывается её максимальный сигнал (был и click, и save → только save), чтобы повторные view не «перевешивали» в усреднении.

In-memory TTL cache на 5 минут — лента строится часто, считать вектор на каждый запрос дорого. После любого нового `click/save/read` явный `invalidateTasteCache(userId)` чистит запись пользователя — свежее событие сразу влияет на следующий запрос ленты.

**Если у пользователя мало истории (< 2 положительных событий с эмбеддингами) — `getUserTasteVector` возвращает `null`, и семантический слагаемый в `behaviorBoost` отсутствует.** Это нужно для «холодного старта»: случайные клики в первые часы аккаунта не должны перекашивать ленту.

### Развитие после защиты

- Заменить теги-из-RSS на классификатор тем по содержанию (scikit-learn поверх тех же эмбеддингов).
- Telegram-парсер (Telethon).

---

## 9. Поведенческий цикл

Файл: [`routes/events.ts`](apps/api/src/routes/events.ts).

При получении `POST /events`:

1. Достаётся статья → её источник и темы.
2. Создаётся документ `Event` — для аналитики и истории.
2.5. Если `kind === 'hide'` — `HiddenArticle.updateOne({ userId, articleId }, { $setOnInsert: { sourceId, hiddenAt } }, { upsert: true })`. Это «жёсткий» канал: статья после этого выпадает из `/feed` и daily/weekly сводок (фильтр через `$nin`). Параллельно работает пункт 3 — мягкий сигнал к весам.
3. Если `kind ≠ 'view'`:
   - `Source.weight += EVENT_DELTA[kind]` (с clamp). Делаем в обоих режимах — управление источниками не зависит от режима интересов.
   - Загружаем `User.interestMode` для текущего пользователя.
   - Если `interestMode === 'auto'`: для каждой темы статьи `TopicWeight.weight += EVENT_DELTA[kind]` (с upsert и clamp). Заглушённые темы (`muted: true`) пропускаются — автомат не «воскрешает» удалённые.
   - Если `interestMode === 'manual'`: блок обновления тем пропускается полностью (Event и Source.weight уже учтены — это сохраняет аналитику и не отменяет работу с источниками).
4. Ответ содержит новый `newSourceWeight`, `affectedTopics` (пустой массив в manual режиме) и `interestMode` — фронт может сразу подсветить изменения или, в manual, не дёргать `/interests` для перерисовки.

Та же логика дублируется в `POST /saved/:articleId` ([routes/saved.ts](apps/api/src/routes/saved.ts)): создание закладки тоже пишет `Event { kind: 'save' }` и обновляет веса, и тот же режим определяет, трогаем ли мы TopicWeight.

Периодические задачи (cron в API через `node-cron`):
- Раз в сутки в 03:00 UTC — `applyDailyDecay()` умножает все `Source.weight` и `TopicWeight.weight` на `DAILY_DECAY`. См. [`services/decay.ts`](apps/api/src/services/decay.ts).
- Раз в час в `:00` — `pollAllSources()` проходит по всем активным `Source` всех пользователей, дёргает `/parse` через ML-сервис, делает upsert новых статей в `articles`. Лента «живёт» сама. См. [`services/poll.ts`](apps/api/src/services/poll.ts).
- Раз в час в `:05` — `captureWeightSnapshot()` пишет точку в `WeightSnapshot` для line-chart «эволюция весов». См. [`services/snapshot.ts`](apps/api/src/services/snapshot.ts).

---

## 10. Парсинг источников (Python ML)

Папка [`apps/ml/parsers/`](apps/ml/parsers/). Универсальный сервис: на входе `url + kind`, на выходе массив структурированных статей.

### Парсеры

- **[`rss.py`](apps/ml/parsers/rss.py)** — универсальный RSS / Atom через `feedparser`. Используем `httpx.AsyncClient` с настраиваемым User-Agent и таймаутом 15 с. Описание чистится от HTML, сниппет = первые 300 символов. Время чтения = `len(words) / 250`.
- **[`reddit.py`](apps/ml/parsers/reddit.py)** — Reddit отдаёт RSS, но требует явный User-Agent (без него режет с 429). Делегирует в `parse_rss` с правильным агентом.
- **[`mastodon.py`](apps/ml/parsers/mastodon.py)** — `https://<instance>/@<user>.rss` — стандартный RSS, делегирует в `parse_rss`.
- **`telegram.py`** (после защиты) — `Telethon` для MTProto. Требует авторизации пользователя по номеру телефона и сохранения сессии.

### FastAPI

[`apps/ml/main.py`](apps/ml/main.py) — четыре эндпоинта:

- `POST /parse { url, kind, embed? }` — парсит источник. По умолчанию `embed=true`, и каждая статья получает поле `embedding: list[float] | null`. На любую ошибку парсинга — 502, чтобы Node понял «проблема в источнике, не во мне». Падение модели эмбеддингов не валит парсинг — статьи возвращаются с `embedding: null`.
- `POST /embed { items: [{title, snippet}] }` — батчевый расчёт эмбеддингов для уже сохранённых статей. Используется бэкфиллом `POST /admin/backfill-embeddings`. На недоступность модели — 503.
- `POST /extract { url }` — извлечение «читабельного» HTML статьи по URL (для Reading pane в Feed / Saved). Возвращает `{ html, textLength, readingTimeMin, lang }`. На страницы, которые принципиально не парсятся (JS-only, paywall, 403) — 422; на внутреннюю ошибку — 500. Использует trafilatura — современный экстрактор, гарантирует чистый HTML без скриптов и инлайн-стилей.
- `POST /discover-rss { url }` — auto-discover RSS-фидов по URL сайта. Качает страницу, парсит `<link rel="alternate" type="application/rss+xml">` regex'ом (без bs4), абсолютизирует относительные href через `urljoin`, дедуплицирует кандидатов. Если Content-Type — application/rss+xml / atom+xml / xml или тело начинается с `<rss`/`<feed` — возвращает один кандидат (URL сам — фид). Ответ: `{ candidates: [{ url, title, kind }] }`. На сетевые ошибки — 422 (UI показывает «не удалось загрузить»). Пустой `candidates` — НЕ ошибка (страница без фидов).

### Анализаторы

- **[`analyzers/embedder.py`](apps/ml/analyzers/embedder.py)** — sentence-transformers (`paraphrase-multilingual-MiniLM-L12-v2`, 384 dim, мультиязычная). Lazy-загрузка модели (с double-checked locking для thread-safe инициализации), батчевый `embed_batch`, нормализация векторов на стороне Python (`normalize_embeddings=True`).
- **[`analyzers/extractor.py`](apps/ml/analyzers/extractor.py)** — обёртка над `trafilatura`. Качает HTML страницы (`httpx`, тот же User-Agent, что у RSS-парсера), вызывает `trafilatura.extract(output_format='html', favor_recall=True, include_images=False)`. Картинки выключены — большинство `src` в RSS-постах относительные или приватные. Возвращает чистый размеченный HTML (p / h2-h4 / ul / ol / blockquote / code / table). Бросает `ExtractionError` на сетевые ошибки и пустой output trafilatura — main.py заворачивает в 422.
- **[`parsers/discover.py`](apps/ml/parsers/discover.py)** — auto-discover RSS из HTML по `<link rel="alternate" type="application/rss+xml">`. Простой regex-парсер без bs4 — теги `<link>` самозакрывающиеся и регулярные, atom/rss/xml MIME-типы фиксированные. Бросает `DiscoveryError` на сетевые ошибки и пустые ответы — main.py заворачивает в 422.

Swagger UI: http://localhost:8000/docs — там можно интерактивно тестить парсеры, `/embed`, `/extract`, `/discover-rss`.

### Поддерживаемые источники

| Категория | Примеры URL |
|---|---|
| **Российские медиа** | `kommersant.ru/RSS/news.xml`, `meduza.io/rss/all`, `rbcrss`, `forbes.ru/newrss.xml`, `thebell.io/feed` |
| **Беларусь** | `onliner.by/feed`, `news.zerkalo.io/rss/all.rss`, `nashaniva.com/rss`, `euroradio.fm/rss`, `belsat.eu/ru/feed/`, `belta.by/rss`, `sb.by/rss/all.rss` |
| **Технологии и наука RU** | `habr.com/ru/rss/best/`, `nplus1.ru/rss`, `postnauka.ru/feed`, `vc.ru/rss/all`, `dtf.ru/rss/all` |
| **Reddit** | `reddit.com/r/MachineLearning/.rss`, `r/programming/.rss`, `r/science/.rss` и пр. |
| **arXiv** | `export.arxiv.org/rss/cs.LG`, `cs.AI`, `cs.CL`, `physics.gen-ph` и пр. |
| **Международные** | BBC News, BBC Russian, Guardian, Reuters, The Verge, Wired, MIT Technology Review, TechCrunch, NYT |
| **Mastodon** | `mastodon.social/@<user>.rss`, `fosstodon.org/@<user>.rss` |

Twitter не интегрирован: API стал платным с 2023, неофициальные обходы (Nitter) нестабильны. Альтернатива — Mastodon (открытый протокол, стабильный RSS).

---

## 11. Запуск

Всё в Docker. Одна команда:

```bash
docker compose up --build
```

Сервисы:
- http://localhost:5173 — фронт (Vite, HMR)
- http://localhost:4000 — API (`/health`, `/feed`, `/sources`, `/events`, `/interests`)
- http://localhost:8000 — ML (`/`, `/parse`, `/docs`)
- mongodb://foru:foru@localhost:27017 — БД (Compass подключается сюда)

Удобные шорткаты в корневом `package.json`:

```bash
npm run up              # = docker compose up --build
npm run up:detached     # в фоне
npm run down            # остановить
npm run down:clean      # + стереть volume Mongo

npm run logs            # все логи
npm run logs:api        # только API
npm run logs:ml         # только ML
npm run logs:web        # только фронт
npm run logs:mongo      # только Mongo

npm run restart:api     # перезапустить один сервис
```

Hot-reload работает во всех трёх приложениях: Vite HMR (web), `tsx watch` с polling (api), `uvicorn --reload` (ml).

---

## 12. Структура проекта

```
/Users/anna/Documents/ForU/
├── README.md                          ← публичное описание проекта
├── CLAUDE.md                          ← этот файл
├── docker-compose.yml                 ← оркестрация всех сервисов
├── .env.example                       ← шаблон env
├── .gitignore
├── .dockerignore                      ← в корне + в каждом сервисе
├── package.json                       ← корневые npm-шорткаты
│
├── apps/
│   ├── web/                           ← React + TS + Vite
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   ├── vite.config.ts             (host:true, usePolling — для Docker)
│   │   ├── tsconfig.json
│   │   ├── index.html                 (шрифты, favicon)
│   │   ├── public/
│   │   │   ├── logo-mark.svg
│   │   │   └── logo-wordmark.svg
│   │   └── src/
│   │       ├── main.tsx               ← точка входа React
│   │       ├── App.tsx                ← роутинг + общая раскладка
│   │       ├── App.module.css
│   │       ├── styles/
│   │       │   ├── tokens.css         ← копия colors_and_type.css
│   │       │   └── global.css
│   │       ├── components/
│   │       │   ├── Sidebar/           (по preview/14-sidebar.html)
│   │       │   ├── FeedCard/          (по preview/13-feed-card.html)
│   │       │   ├── ReadingPane/       ⭐ split-view читалка (Feed + Saved)
│   │       │   ├── SourceRow/         (используется в SourcesPage)
│   │       │   ├── Button/, Input/, TopicChip/, WeightBar/
│   │       ├── pages/
│   │       │   ├── FeedPage           (главная — лента)
│   │       │   ├── SourcesPage        (управление источниками)
│   │       │   ├── InterestsPage      (профиль интересов)
│   │       │   ├── SavedPage          (сохранённое)
│   │       │   ├── AnalyticsPage      (аналитика)
│   │       │   ├── LoginPage, RegisterPage
│   │       ├── api/client.ts          ← HTTP-обёртка
│   │       └── types/index.ts         ← общие TS-типы
│   │
│   ├── api/                           ← Node + Express + Mongoose
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts               ← bootstrap, подключение роутов
│   │       ├── config.ts              ← чтение .env
│   │       ├── db.ts                  ← подключение Mongoose
│   │       ├── models/
│   │       │   ├── Source.ts
│   │       │   ├── Article.ts
│   │       │   ├── Event.ts
│   │       │   └── TopicWeight.ts
│   │       ├── routes/
│   │       │   ├── feed.ts
│   │       │   ├── sources.ts
│   │       │   ├── events.ts
│   │       │   ├── articles.ts        ← GET /articles/:id/content (Reading pane)
│   │       │   └── interests.ts
│   │       └── services/
│   │           ├── ranking.ts         ⭐ формула ранжирования
│   │           ├── userTaste.ts       ⭐ taste-вектор пользователя + TTL cache
│   │           ├── vector.ts          ← cosine similarity (общий для ranking + userTaste)
│   │           ├── decay.ts           ← ежедневное затухание весов
│   │           └── mlClient.ts        ← HTTP-клиент к Python (parse + embed + extract)
│   │
│   └── ml/                            ← Python + FastAPI
│       ├── Dockerfile                 (CPU-only torch + cache HF в volume)
│       ├── requirements.txt
│       ├── main.py                    ← FastAPI: POST /parse, POST /embed, POST /extract
│       ├── README.md
│       ├── parsers/
│       │   ├── rss.py                 ← универсальный RSS / Atom
│       │   ├── reddit.py              ← с правильным User-Agent
│       │   └── mastodon.py
│       └── analyzers/
│           ├── embedder.py            ⭐ sentence-transformers, lazy + batch
│           └── extractor.py           ⭐ trafilatura → читабельный HTML статьи
│
└── docs/
    └── architecture.md                ← заготовка для пояснительной записки
```

---

## 13. Правила кода

### Общие

- **Комментарии — подробные, на русском.** Это диплом, Анна по ним готовится к защите. Перед каждым нетривиальным блоком — объяснение зачем и как. Для алгоритмов (формулы, веса, decay) комментировать математику, а не только синтаксис.
- TypeScript — `strict: true`.
- Имена файлов: `PascalCase` для React-компонентов, `camelCase` для утилит, `snake_case` для Python.

### Frontend

- Функциональные компоненты + hooks. Без классов.
- Каждый компонент: папка `Foo/` с `Foo.tsx` + `Foo.module.css`. Если компонент сложный — рядом `Foo.test.tsx` (тесты после защиты).
- Стили опираются на CSS-переменные из `tokens.css`. Хардкод цветов / размеров — только если в дизайн-системе нет токена (и тогда в комментарий, чтобы Анна знала, что добавить в исходный файл).
- API-вызовы — только через [`src/api/client.ts`](apps/web/src/api/client.ts). Не использовать `fetch` напрямую в компонентах.
- Inline styles допустимы только в page-stubs (LoginPage, RegisterPage пока) — в production-компонентах только CSS-модули.

### Backend (Node)

- Mongoose-схемы с `timestamps: true` по умолчанию.
- Все обработчики оборачивать в `try/catch`, на ошибке — `res.status(...).json({ error })` с человеческим сообщением.
- `userId` берётся из middleware `requireAuth` ([middleware/auth.ts](apps/api/src/middleware/auth.ts)) — каждый защищённый роут использует `req.user!.id` (ObjectId). Никакого `MOCK_USER_ID` в коде быть не должно.
- Индексы — только через схему, не через `db.collection.createIndex` вручную.
- Бизнес-логика — в `services/`, не в `routes/`. Роуты только парсят запрос → вызывают сервис → сериализуют ответ.

### Backend (Python)

- Async везде: `async def`, `await`, `httpx.AsyncClient`.
- Парсеры в `parsers/` возвращают единый формат `dict` (см. `parsers/rss.py` docstring).
- Pydantic для request/response моделей FastAPI.
- Структурированное логирование (после защиты — `structlog`).

---

## 14. Текущее состояние реализации

| Компонент | Состояние | Что доделать |
|---|---|---|
| Sidebar | ✅ Готово | Темы и счётчики (источники + сохранённое) из API |
| FeedPage | ✅ Готово | Подключена к `/feed`; «сохранить» идёт через `/saved/:id`; кнопка «Скрыть» (Lucide eye-off) шлёт `POST /events { kind: 'hide' }` — оптимистичное удаление карточки, негативный `EVENT_DELTA.hide = -0.10` + upsert в `HiddenArticle` (статья больше не появится ни в ленте, ни в daily/weekly сводках) |
| SourcesPage | ✅ Готово | — |
| InterestsPage | ✅ Готово | — |
| SavedPage | ✅ Готово | Подключена к `/saved`, оптимистичное удаление, переход в `/` из пустого состояния, кнопка «⊟ Архивировать всё» с подтверждением через `ArchiveAllModal` → `DELETE /saved` (массовое) |
| AnalyticsPage | ✅ Готово | 5 блоков на тёмном фоне (в т.ч. line-chart «эволюция весов»); графики на CSS + inline SVG, без сторонних библиотек |
| LoginPage | ✅ Готово | Подключена к `/auth/login` через `AuthContext`, валидация ошибок, ссылка «Забыли пароль?» → `/forgot-password` |
| ForgotPasswordPage + ResetPasswordPage | ✅ Готово | `POST /auth/password/forgot` (защита от enumeration, TTL 1 ч), `POST /auth/password/reset`. Email — реальная отправка через [`services/email.ts`](apps/api/src/services/email.ts) (SMTP по `SMTP_*` в `.env`); при пустом конфиге — `[email-stub]` console.log. Маршруты `/forgot-password` и `/reset-password?token=...` под `GuestRoute` |
| RegisterPage | ✅ Готово | Двух-шаговый wizard: анкета → сетка чипов → POST `/interests/explicit` |
| Auth (бэк) | ✅ Готово | scrypt-хеши, HS256 JWT в HttpOnly cookie (`token`, 15 мин) + opaque refresh (`refresh_token`, 30 дней); коллекция `sessions` для серверного отзыва; `POST /auth/refresh` для прозрачного продления; `POST /auth/logout` мгновенно делает access невалидным; смена пароля отзывает другие сессии, reset по почте — все |
| ML-эмбеддинги | ✅ Готово | `paraphrase-multilingual-MiniLM-L12-v2`, расчёт при `POST /parse`, бэкфилл через `POST /admin/backfill-embeddings`, taste-вектор + cosine boost в `services/userTaste.ts` |
| ML-классификация тем | ❌ Нет | scikit-learn поверх существующих эмбеддингов, scope «после защиты» |
| Telegram-парсер | ❌ Нет | Telethon + UX для авторизации |
| Периодический пулл источников | ✅ Готово | Cron `0 * * * *` в API + ручной `POST /admin/poll`; общий хелпер `refreshOneSource()` в `services/poll.ts` используют и cron, и `POST /sources/:id/refresh` |
| Daily decay весов | ✅ Готово | Cron `0 3 * * *` + ручной `POST /admin/decay` |
| Сохранённое (Mongo-коллекция) | ✅ Готово | Отдельная коллекция `SavedArticle` (обоснование — в шапке модели) |
| Скрытое (HiddenArticle) | ✅ Готово | Отдельная коллекция [`HiddenArticle`](apps/api/src/models/HiddenArticle.ts) — жёсткое скрытие. Upsert в `POST /events { kind:'hide' }`, фильтрация в `/feed` и daily/weekly сводках через `$nin`. CRUD: `GET /hidden`, `DELETE /hidden/:articleId`, `DELETE /hidden`. Каскад в `DELETE /sources/:id` (по индексу userId+sourceId) и `DELETE /auth/me`. UI «Скрытые / восстановить» пока не сделан — задел |
| Снимки весов (`WeightSnapshot`) | ✅ Готово | Cron `5 * * * *` + ручной `POST /admin/snapshot`; материал для line-chart `GET /analytics/weight-history` |
| **ProfilePage** | ✅ Готово | Header card + 4 таба. Все табы работают: смена имени (`PATCH /auth/me`), смена пароля (`POST /auth/password`), **смена email** через подтверждение по ссылке (`POST /auth/email/change-request` + `POST /auth/email/confirm` + [`ConfirmEmailPage`](apps/web/src/pages/ConfirmEmailPage.tsx)), удаление аккаунта (`DELETE /auth/me`), выход через `LogoutModal`, **таб «Чтение»**, **таб «Уведомления»**, **таб «Аккаунт»** (язык / тема / часовой пояс сохраняются в `preferences` через debounced PATCH; UI пока RU-only и Paper-only — бейджи «в разработке» сняты не везде), **«Активные сессии»** (`GET /auth/sessions`, `DELETE /auth/sessions/:id`), **2FA** (TOTP + 10 backup-кодов, 5 эндпоинтов `/auth/2fa/*`, 3 модалки в [`components/TwoFactorModals/`](apps/web/src/components/TwoFactorModals/)). См. 6.8 |
| **LogoutModal + GoodbyeScreen** | ✅ Готово | Модалка с stats-summary и опциями «Запомнить email / Очистить кэш» + прощальный экран на `--night-0`. Общий `components/Modal/`, бэк-эндпоинт `GET /auth/me/stats`. См. 6.9 |
| **Reading pane (Feed + Saved)** | ✅ Готово | Split-view: лента 440 px слева, reader 620 px справа. Контент через `GET /articles/:id/content` → ML `/extract` (trafilatura), кеш в `Article.contentHtml`. Sticky-шапка: «Закрыть», «Сохранить / Сохранено» (тоггл), «Оригинал». Fallback на 422 → кнопка «Открыть оригинал в браузере». См. 6.3, 6.6 |
| **Register 3-й шаг (suggested sources)** | ✅ Готово | Wizard стал трёх-шаговым: анкета → чипы → превью подобранных источников с чекбоксами. Публичный `POST /sources/suggest { topics }` отдаёт дедуплицированный список из курируемой карты [`data/topicSuggestions.ts`](apps/api/src/data/topicSuggestions.ts) (20 тем × 2-4 RSS). На «Открыть ленту» — `register → /interests/explicit → POST /sources × N`. См. 6.1 |
| **SourcesPage: поиск / категории / OPML / AddSourceModal** | ✅ Готово | Поиск по имени+URL, чипы категорий с счётчиками (`Source.category`), импорт OPML через regex-парсер, `AddSourceModal` с auto-discover (фазы enter-url/searching/choose/manual). Бейдж `'updating'` с пульсирующей точкой. См. 6.4 |
| **SourcesPage: drag-and-drop переупорядочивания** | ✅ Готово | Нативный HTML5 DnD без библиотек. Поле `Source.order` (default `-Date.now()`, бэкфилл для старых документов на старте API). `POST /sources/reorder { ids }` — полный список в новом порядке, единый bulkWrite. DnD активен только при пустых фильтрах. Drop-индикатор — тонкая линия `--bord-400` через `::before`, midpoint-логика, отдельная «хвостовая» drop-зона под последней строкой |
| **InterestsPage: auto/manual mode + слайдеры** | ✅ Готово | Pill-toggle «Авто / Вручную» (PATCH `/interests/auto-mode`), `<input type="range">` с debounced PATCH `/interests/:topic` (400 мс), кнопка `×` → DELETE `/interests/:topic` (soft-delete через `TopicWeight.muted`). Поля `User.interestMode` и `TopicWeight.muted`. events.ts и saved.ts проверяют режим и пропускают TopicWeight в manual. См. 6.5 |
| **AnalyticsPage: hero-карточка с 4 KPI** | ✅ Готово | Hero на `--night-1` поверх 5 блоков. 4 KPI на Fraunces `opsz 144` (`articlesRead`, `readingMinutes`, `avgMinutesPerDay`, `trendPercent`), pill-switcher периода (7д/30д/Всё время), bar-chart «минуты по дням недели за 7 дней» снизу. Эндпоинт `GET /analytics/hero?period=...`. См. 6.7 |
| **Уведомления (in-app + email)** | ✅ Готово | 4 триггера: daily/weekly/source-problems/weight-changes (cron'ы 08:00, вс 08:00, :15, 09:00). Канал inapp/email/both. Коллекция `notifications`, bell-иконка в Sidebar с dropdown'ом. Email — **реальная отправка** через [`services/email.ts`](apps/api/src/services/email.ts) (nodemailer + SMTP). При пустых SMTP-креденшлах в `.env` — graceful degradation в `[email-stub]` console.log |
| **Активные сессии** | ✅ Готово | `GET /auth/sessions` + `DELETE /auth/sessions/:id`. Карточка в табе «Безопасность» парсит User-Agent в «Chrome на macOS», показывает IP + относительное last-seen. Текущая сессия — тэг «Активна»; остальные — кнопка «Завершить» с оптимистичным удалением. См. 6.8 |
| **2FA (TOTP + backup-коды)** | ✅ Готово | RFC 6238 TOTP на `node:crypto` руками (HMAC-SHA1 + base32, защита от replay через `lastUsedTotpStep`, окно дрейфа ±1 шаг). 10 одноразовых backup-кодов формата `xxxx-xxxx` со scrypt-хешами; consume в константное время. Login-flow двухшаговый при `twoFactor.enabled` (`requires2FA` → `/auth/2fa/verify` с 5-мин challenge-JWT, `typ:'2fa_challenge'`). 3 модалки на фронте: enable (3 шага: password → QR + код → backup-codes), disable (оба фактора), regenerate (TOTP only — защита от утёкших backup). QR — единственная новая dep `qrcode` на бэке, остальное руками. Включение отзывает другие сессии (OWASP «новый фактор = выкинуть остальные»). См. 6.8 и [`services/totp.ts`](apps/api/src/services/totp.ts), [`services/backupCodes.ts`](apps/api/src/services/backupCodes.ts), [`services/twoFactorChallenge.ts`](apps/api/src/services/twoFactorChallenge.ts) |
| **Удаление аккаунта** | ✅ Готово | `DELETE /auth/me` каскадно сносит `User + Source + Event + TopicWeight + WeightSnapshot + SavedArticle + Article` (статьи осиротевших источников). Модалка с защитой через ввод email |
| **Сайдбар: клик по профильному блоку → ProfilePage** | ✅ Готово | Блок разделён на 2 кнопки: основная часть → `/profile` с активным состоянием `--ember-50`/`--bord-50`, ⎋ → `LogoutModal` |
| **Сайдбар: кнопка «Выйти» → LogoutModal** | ✅ Готово | Иконка ⎋ открывает `LogoutModal`; сам `logout()` зовётся внутри модалки после подтверждения |
| **i18n веб-клиента (RU/EN)** | ✅ Готово | Двуязычный UI через собственный словарь без сторонних библиотек: [`apps/web/src/i18n/`](apps/web/src/i18n/) — `dict.ts` (плоские карты ru+en), `LanguageContext` (провайдер + хук `useT()`), `relativeTime.ts` (общий «5 мин назад / 5 min ago»). Источник правды — `User.preferences.language`, синхронизация после `/auth/me`; гостевые экраны полагаются на `localStorage['foru-lang']`. Все 20+ экранов и модалок переведены. Бейдж «в разработке» с переключателя языка снят |
| **Тёмная тема** | ✅ Готово | Свой `ThemeProvider` в [`apps/web/src/theme/`](apps/web/src/theme/) — три значения `paper`/`ink`/`auto`, проставляет `data-theme` на `<html>`. Палитра — блок `[data-theme="ink"]` в [tokens.css](apps/web/src/styles/tokens.css), переопределяет И сырые `--paper-*`/`--ink-*` (срабатывает на ~190 мест без миграции), И семантические `--bg-*`/`--fg-*`/`--accent-*`/тени. Для «всегда-белого текста на бордо-кнопке» введён фиксированный `--text-on-accent` (21 место мигрированы с `var(--paper-1)`). Always-dark экраны (AnalyticsPage, GoodbyeScreen) используют `--night-*` + `--always-paper`/`--always-dim`. Режим `auto` слушает `prefers-color-scheme: dark` через `matchMedia` и переключается живьём. Защита от FOUC — синхронная установка `data-theme` в [main.tsx](apps/web/src/main.tsx) ДО `ReactDOM.render`. Источник правды — `User.preferences.theme`, fallback на `localStorage['foru-theme']` для гостевых экранов |

Mock'и и заглушки специально оставлены — не «исправлять молча» в общем рефакторинге. Когда что-то нужно сделать «настоящим» — это явный шаг, а не побочная правка.

---

## 15. Диагностика

| Симптом | Где смотреть |
|---|---|
| Фронт не достучался до API | `npm run logs:api` + проверить `VITE_API_URL` в env web-сервиса |
| API не достучался до Mongo | `npm run logs:mongo` + проверить `MONGO_URI` (внутри Docker должно быть `mongo:27017`, не `localhost`) |
| API не достучался до ML | `npm run logs:ml` + проверить `ML_SERVICE_URL=http://ml:8000` в api-сервисе |
| Парсер RSS падает | http://localhost:8000/docs → POST /parse — потыкать интерактивно |
| Стили выглядят «голыми» | Проверить, что `tokens.css` импортирован раньше `global.css` в `main.tsx` |
| Hot-reload не работает на macOS | Polling уже включён в `vite.config.ts` (`usePolling: true`) и в API (`CHOKIDAR_USEPOLLING=true` через env Docker) |
| Compass не подключается | Строка `mongodb://foru:foru@localhost:27017/?authSource=admin` (с хоста — `localhost`, не `mongo`) |
| `docker compose up --build` падает на `apps/web` | Удалить `apps/web/node_modules` (если он создавался локально) — анонимный volume в compose не «затрёт» местный |

---

## 16. Стоп-лист — что не делать без согласования

- Не менять стек («давайте на Next.js / Prisma / Tailwind / Tauri»).
- Не выбрасывать русские комментарии «для краткости».
- Не отходить от палитры дизайн-системы.
- Не добавлять анимации с bounces / springs (см. README дизайна — «продукт не виляет»).
- Не подключать платные API.
- Не добавлять зависимости вне текущего скоупа («поставлю-ка sentry заодно»).
- Не объединять три сервиса в один процесс — трёхслойность защищается на комиссии.
- Не делать большие архитектурные перестройки в последнюю неделю перед защитой.
- Не переименовывать роуты и модели без обновления всех потребителей.

---

## 17. Журнал проекта — MEMORY.md

В корне есть [`MEMORY.md`](MEMORY.md) — хронологический журнал реализации. Туда пишутся записи о каждой значимой фиче / решении / баг-фиксе в формате:

```
### YYYY-MM-DD — Краткий заголовок

**Что сделано:** ...
**Файлы:** путь — что изменилось
**Почему:** мотивация, альтернативы
```

**Протокол для агента:**

- После завершения значимой работы (новая фича, бэкенд-маршрут, экран, решение архитектурной развилки) — добавить запись в начало раздела «Хронология» в `MEMORY.md`.
- «Значимая» = тянет на абзац в пояснительной записке или на вопрос комиссии. Опечатки и форматирование — не фиксируем.
- Обновлять таблицу «Текущий статус» в верхней части файла, когда меняется состояние компонентов (🟡 → ✅).
- Не переписывать старые записи — они исторические. Если решение поменялось — новая запись, со ссылкой на старую.

Этот файл — рабочая память для пояснительной записки и защиты.

---

## 18. Полезные ссылки

- **Дизайн-система:** `/Users/anna/Downloads/Поток Design System (1)/README.md`
- **Публичный README:** `./README.md` (для Анны и комиссии)
- **Журнал проекта:** `./MEMORY.md` (что когда сделано)
- **README ML-сервиса:** `./apps/ml/README.md`
- **Заготовка для пояснительной записки:** `./docs/architecture.md`
- **Lucide иконки:** https://lucide.dev/
- **Mongoose docs:** https://mongoosejs.com/
- **FastAPI docs:** https://fastapi.tiangolo.com/
- **feedparser docs:** https://feedparser.readthedocs.io/
