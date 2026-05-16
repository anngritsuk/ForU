# CLAUDE.md — гайд для агента в проекте ForU

> Этот файл — постоянная память по проекту. Читай его в начале каждой новой сессии. Здесь живут: продукт, архитектура, дизайн-протокол, модель данных, все экраны, все эндпоинты, формулы ранжирования, правила кода и стоп-лист.

---

## 1. Продукт

**ForU** — веб-приложение, персонализированный агрегатор информационных потоков. Дипломный проект Анны.

Ключевая идея: статьи из множества разнородных источников (RSS, Reddit, Mastodon, Telegram) ранжируются по индивидуальной модели интересов, которая обучается на поведении пользователя — кликах, сохранениях и фактах «дочитал до конца». Модель интересов прозрачна, объяснима, видима в интерфейсе через визуальный язык «тепло = релевантность».

### Аудитория и стилистика

Русскоязычные исследователи, аспиранты, knowledge workers. Стиль продукта — спокойный, signal-over-noise, ближе к Reeder / Linear / Readwise, чем к Twitter / Reddit. Эстетика «тёплая бумага и чернила» с единственным акцентным цветом ember.

### Сроки

- **Предзащита:** 2026-05-19 — нужна рабочая логика end-to-end.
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

После предзащиты добавляются: `sentence-transformers`, `scikit-learn`, `Telethon`, `bcrypt`, JWT.

---

## 5. Модель данных

Пять коллекций в MongoDB.

### `users`

Зарегистрированный пользователь. На текущем этапе захардкожен один пользователь с `_id = 000000000000000000000001`.

```
{
  _id: ObjectId,
  email: string,
  passwordHash: string,   // bcrypt
  name: string,
  createdAt: Date,
}
```

### `sources` — [`apps/api/src/models/Source.ts`](apps/api/src/models/Source.ts)

Источник информации, добавленный пользователем.

```
{
  _id: ObjectId,
  userId: ObjectId,                              // владелец
  name: string,                                  // «Habr · Лучшее»
  url: string,                                   // URL фида
  kind: 'rss'|'reddit'|'mastodon'|'telegram',
  weight: number,                                // [0..1], копит от поведения
  active: boolean,                               // включён ли в ленту
  status: 'ok'|'error'|'pending',                // последняя проверка
  lastFetchedAt: Date,
  createdAt, updatedAt: Date,
}
```

Индексы: `{ userId, url }` уникальный.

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
  createdAt, updatedAt: Date,
}
```

Индексы: `{ userId, topic }` уникальный.

---

## 6. Экраны

Семь поверхностей. Все используют общий компонент [`Sidebar`](apps/web/src/components/Sidebar/Sidebar.tsx), кроме `LoginPage` и `RegisterPage`.

### 6.1 Регистрация — [`RegisterPage.tsx`](apps/web/src/pages/RegisterPage.tsx)

Создание аккаунта, шаг выбора стартовых интересов.

- Форма: имя, email, пароль.
- (После предзащиты) Второй шаг — сетка чипов с темами, пользователь отмечает интересы → создаются `TopicWeight` с `explicit: true, weight: 0.7`.
- POST `/auth/register` (TBD) → создание `User`, выдача JWT.

### 6.2 Вход — [`LoginPage.tsx`](apps/web/src/pages/LoginPage.tsx)

- Форма: email, пароль.
- POST `/auth/login` (TBD) → JWT в HttpOnly cookie.

### 6.3 Лента — [`FeedPage.tsx`](apps/web/src/pages/FeedPage.tsx)

Главный экран. Список статей всех активных источников пользователя, отсортированных по `score` (см. раздел 8).

- GET `/feed?limit=50` → массив `FeedItem[]` с уже рассчитанными `score`.
- Каждая статья рендерится через [`FeedCard`](apps/web/src/components/FeedCard/FeedCard.tsx) по макету `preview/13-feed-card.html`.
- Слева у карточки ember-полоса «температуры» — кодирует `score`.
- Клик по карточке → POST `/events { kind: 'click' }` + открытие оригинала в новой вкладке.
- Клик «сохранить» (⊕) → POST `/events { kind: 'save' }`.
- После события веса источника и тем обновляются на бэке; следующий запрос ленты возвращает новый порядок.

### 6.4 Источники — [`SourcesPage.tsx`](apps/web/src/pages/SourcesPage.tsx)

Управление источниками. Полностью реализовано по макету `preview/15-source-rows.html`.

- GET `/sources` → список источников пользователя.
- Кнопка «Добавить источник» — раскрывает inline-форму (name, url, kind).
- POST `/sources { name, url, kind }` → новый источник.
- Каждая строка содержит: drag-handle, favicon-плашка с первой буквой имени, имя, URL (моноширинно), бейдж статуса, **полоса веса** с ember-заливкой, кнопки «Обновить» и «Удалить».
- POST `/sources/:id/refresh` → API дёргает ML-сервис, парсит свежие статьи, кладёт в Mongo.
- DELETE `/sources/:id` → удаление источника + всех его статей.
- Пустое состояние по `preview/17-empty-state.html`.

### 6.5 Профиль интересов — [`InterestsPage.tsx`](apps/web/src/pages/InterestsPage.tsx)

Полностью реализовано. Показывает текущую модель интересов пользователя.

- GET `/interests` → массив `TopicWeight[]`, отсортирован по убыванию веса.
- Полосы весов тем (по `preview/12-weight-motif.html`): каждая тема — строка с названием, полосой и числовым весом. Цвет полосы зависит от значения (горячий бордо / средний / холодный).
- Чипы активных тем (вес ≥ 0.5 или `explicit: true`).
- Explainer-блок — описание формулы: какие события дают какой бонус, какой коэффициент затухания. Это «защитный» блок: на демо ткнул — комиссия увидела, как считается.
- Если данных нет (новый пользователь) — показываются моковые темы для демонстрации.

### 6.6 Сохранённое — [`SavedPage.tsx`](apps/web/src/pages/SavedPage.tsx)

«Прочитать позже». Лента из статей, по которым было событие `save`.

- GET `/feed/saved` (TBD) → массив `FeedItem[]` отфильтрованный по сохранённым.
- Тот же компонент `FeedCard`, но кнопка действия — «Убрать из сохранённого».
- Пустое состояние: «Здесь будут материалы, которые вы отложите на потом».

### 6.7 Аналитика — [`AnalyticsPage.tsx`](apps/web/src/pages/AnalyticsPage.tsx)

Дашборд читательских привычек. На тёмном фоне `--night` по README дизайн-системы.

Полная реализация будет содержать:
- График эволюции весов источников за 30 дней (одна линия = один источник).
- Распределение времени чтения по темам (горизонтальные полосы).
- «Самое читаемое за неделю» — топ-5 источников + топ-10 тем.
- Тепловая карта активности по часам.
- GET `/analytics/weights-evolution` (TBD), `/analytics/topic-distribution` (TBD).

---

## 7. API — полная справка

Базовый URL: `http://localhost:4000`. Все запросы JSON.

### Источники

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/sources` | Список источников пользователя | [routes/sources.ts](apps/api/src/routes/sources.ts) |
| POST | `/sources` | Добавить источник `{ name, url, kind }` | ↑ |
| DELETE | `/sources/:id` | Удалить источник + связанные статьи | ↑ |
| POST | `/sources/:id/refresh` | Дёрнуть ML-сервис, выкачать свежие статьи | ↑ |

### Лента

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/feed?limit=50` | Лента из всех активных источников, ранжированная | [routes/feed.ts](apps/api/src/routes/feed.ts) |

Ответ: массив с `id, sourceId, sourceName, title, snippet, url, publishedAt, topics, readingTimeMin, score`.

### События

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| POST | `/events` | Зафиксировать событие `{ articleId, kind }`, пересчитать веса | [routes/events.ts](apps/api/src/routes/events.ts) |

Где `kind` — `'view' | 'click' | 'save' | 'read'`. Ответ содержит обновлённый `newSourceWeight` и `affectedTopics` для немедленной визуализации на фронте.

### Интересы

| Метод | Путь | Назначение | Файл |
|---|---|---|---|
| GET | `/interests` | Все веса тем пользователя, по убыванию | [routes/interests.ts](apps/api/src/routes/interests.ts) |

### Служебные

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/health` | Проверка живости API |

### TBD (доделать)

- `POST /auth/register`, `POST /auth/login` — аутентификация.
- `GET /feed/saved` — сохранённые статьи.
- `GET /analytics/*` — данные для дашборда.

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
- **`boost`** — поведенческий бонус. Сейчас: `+0.2`, если хотя бы одна тема статьи имеет вес > 0.7 у пользователя. После защиты — косинусная близость эмбеддинга статьи к «среднему вектору» прочитанного.

### Обновление весов

Каждое событие меняет веса источника и каждой темы статьи:

```
EVENT_DELTA = {
  view:  0.00,
  click: 0.05,
  save:  0.10,
  read:  0.15,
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
- **Расширяемость.** `boost` инкапсулирует «нелинейные» сигналы — туда сейчас падает простая логика, после защиты — эмбеддинги.

### Развитие после защиты

- Заменить теги-из-RSS на классификатор тем по содержанию (scikit-learn).
- Эмбеддинги статей (sentence-transformers), хранение в `Article.embedding`.
- `boost = cosine_similarity(article_embedding, user_taste_vector)`, где `user_taste_vector` — взвешенное среднее эмбеддингов положительно оценённых статей за 30 дней.

---

## 9. Поведенческий цикл

Файл: [`routes/events.ts`](apps/api/src/routes/events.ts).

При получении `POST /events`:

1. Достаётся статья → её источник и темы.
2. Создаётся документ `Event` — для аналитики и истории.
3. Если `kind ≠ 'view'`:
   - `Source.weight += EVENT_DELTA[kind]` (с clamp).
   - Для каждой темы статьи: `TopicWeight.weight += EVENT_DELTA[kind]` (с upsert и clamp).
4. Ответ содержит новый `newSourceWeight` и `affectedTopics` — фронт может сразу подсветить изменения.

Будущая периодическая задача (cron в `apps/ml` или отдельный worker в `apps/api`):
- Раз в сутки: умножить все `Source.weight` и `TopicWeight.weight` на `DAILY_DECAY`.
- Раз в час: пройти по всем активным источникам, дёрнуть `/parse` через ML-сервис, обновить статьи.

---

## 10. Парсинг источников (Python ML)

Папка [`apps/ml/parsers/`](apps/ml/parsers/). Универсальный сервис: на входе `url + kind`, на выходе массив структурированных статей.

### Парсеры

- **[`rss.py`](apps/ml/parsers/rss.py)** — универсальный RSS / Atom через `feedparser`. Используем `httpx.AsyncClient` с настраиваемым User-Agent и таймаутом 15 с. Описание чистится от HTML, сниппет = первые 300 символов. Время чтения = `len(words) / 250`.
- **[`reddit.py`](apps/ml/parsers/reddit.py)** — Reddit отдаёт RSS, но требует явный User-Agent (без него режет с 429). Делегирует в `parse_rss` с правильным агентом.
- **[`mastodon.py`](apps/ml/parsers/mastodon.py)** — `https://<instance>/@<user>.rss` — стандартный RSS, делегирует в `parse_rss`.
- **`telegram.py`** (после защиты) — `Telethon` для MTProto. Требует авторизации пользователя по номеру телефона и сохранения сессии.

### FastAPI

[`apps/ml/main.py`](apps/ml/main.py) — один эндпоинт `POST /parse`. Принимает `{ url, kind }`, возвращает `{ articles: [...] }`. На любую ошибку парсинга — 502, чтобы Node понял «проблема в источнике, не во мне».

Swagger UI: http://localhost:8000/docs — там можно интерактивно тестить парсеры.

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
│   │       │   └── interests.ts
│   │       └── services/
│   │           ├── ranking.ts         ⭐ формула ранжирования
│   │           └── mlClient.ts        ← HTTP-клиент к Python
│   │
│   └── ml/                            ← Python + FastAPI
│       ├── Dockerfile
│       ├── requirements.txt
│       ├── main.py                    ← FastAPI-приложение
│       ├── README.md
│       ├── parsers/
│       │   ├── rss.py                 ← универсальный RSS / Atom
│       │   ├── reddit.py              ← с правильным User-Agent
│       │   └── mastodon.py
│       └── analyzers/                 ← для эмбеддингов и классификации (post-defense)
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
- `userId` сейчас захардкожен `MOCK_USER_ID` — после подключения auth заменить на `req.user.id` из middleware.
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
| Sidebar | ✅ Готово | Динамические темы из `/interests` (сейчас моковые в компоненте) |
| FeedPage | 🟡 Mock | Заменить `MOCK_FEED` на `api<FeedItem[]>('/feed')` |
| SourcesPage | ✅ Готово | — |
| InterestsPage | ✅ Готово | — |
| SavedPage | ⏳ Заглушка | Создать `/feed/saved` на бэке, подключить |
| AnalyticsPage | ⏳ Заглушка | Бэк + графики (recharts / visx) |
| LoginPage | 🟡 Mock | Создать `/auth/login`, JWT, middleware |
| RegisterPage | 🟡 Mock | + шаг выбора интересов |
| Auth (бэк) | ❌ Нет | bcrypt + JWT + middleware |
| ML-эмбеддинги | ❌ Нет | sentence-transformers, обновить `Article.embedding` при парсинге |
| ML-классификация тем | ❌ Нет | scikit-learn или нулевая модель TF-IDF |
| Telegram-парсер | ❌ Нет | Telethon + UX для авторизации |
| Периодический пулл | ❌ Нет | Cron в ML или worker в API |
| Daily decay весов | ❌ Нет | Cron-задача в API |
| Сохранённое (Mongo-коллекция) | ❌ Нет | Либо отдельная коллекция, либо производное от `events` с `kind=save` |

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
