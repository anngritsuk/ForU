# ForU

> Персонализированная агрегация информационных потоков на основе анализа пользовательского поведения.

Дипломный проект. Веб-приложение: читает RSS / Reddit / Mastodon, учится на ваших кликах и сохранениях, поднимает релевантное наверх ленты.

---

## Архитектура — три слоя

```
┌──────────────┐    HTTP     ┌──────────────┐    HTTP    ┌──────────────┐
│   apps/web   │ ──────────► │   apps/api   │ ─────────► │   apps/ml    │
│ React + Vite │             │  Node + TS   │            │  Python +    │
│  (браузер)   │             │  Express     │            │   FastAPI    │
└──────────────┘             └──────┬───────┘            └──────────────┘
                                    │
                                    ▼ Mongoose
                             ┌──────────────┐
                             │   MongoDB    │
                             │   (Docker)   │
                             └──────────────┘
```

| Слой | Папка | Что делает |
|---|---|---|
| Веб-клиент | `apps/web` | UI по дизайн-системе из `/Users/anna/Downloads/Поток Design System (1)`. React + TypeScript + Vite. CSS-модули с токенами `tokens.css`. |
| API | `apps/api` | Бизнес-логика, ранжирование статей, пересчёт весов. Node.js + Express + Mongoose. **Ядро диплома — `apps/api/src/services/ranking.ts`** |
| ML | `apps/ml` | Парсинг источников. Позже — классификация тем, эмбеддинги. Python + FastAPI. |
| БД | `docker-compose.yml` | MongoDB в Docker. Compass подключается к `localhost:27017`. |

---

## Быстрый старт

### Один раз — установка зависимостей

```bash
# 1. Поднять MongoDB
npm run db:up

# 2. Поставить зависимости фронта и бэка
npm --prefix apps/web install
npm --prefix apps/api install

# 3. Поставить Python-зависимости (виртуальное окружение)
cd apps/ml
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ../..

# 4. Скопировать .env.example → .env
cp .env.example .env
```

### Каждый день — три терминала

| Терминал | Команда | Что |
|---|---|---|
| 1 | `npm run db:up` (один раз) | Mongo в фоне |
| 2 | `npm run ml` | Python-сервис на `:8000` |
| 3 | `npm run api` | Node-API на `:4000` |
| 4 | `npm run web` | React-фронт на `:5173` |

Открываем http://localhost:5173 — должна быть лента с моковыми статьями.

### Проверка живости

- **Mongo**: открой Compass → подключение `mongodb://foru:foru@localhost:27017/?authSource=admin`
- **API**: `curl http://localhost:4000/health`
- **ML**: `curl http://localhost:8000/` или открой http://localhost:8000/docs (Swagger)
- **Web**: http://localhost:5173

---

## План на 5 дней до предзащиты

| День | Цель |
|---|---|
| 1 ✅ | Скелет проекта: 3 сервиса, Docker для Mongo, экран «Лента» с моковыми данными |
| 2 | Парсинг RSS в Python работает с реальными источниками. Источники сохраняются в Mongo. Лента показывает реальные статьи. |
| 3 | Экран «Источники» — добавление, удаление, обновление. Экран «Профиль интересов». |
| 4 | **Логика взвешивания** — клики на карточки → события → пересчёт весов → пересортировка ленты. |
| 5 | Полировка, экран «Аналитика» (хотя бы один график), вход / регистрация. Репетиция демо. |

---

## Структура проекта

```
foru/
├── README.md                       — этот файл
├── docker-compose.yml              — MongoDB в Docker
├── .env.example                    — шаблон переменных окружения
├── package.json                    — корневые npm-скрипты
│
├── apps/
│   ├── web/                        — React + TS + Vite (фронтенд)
│   │   ├── src/
│   │   │   ├── components/         — Sidebar, FeedCard, ...
│   │   │   ├── pages/              — 7 экранов из макета
│   │   │   ├── styles/tokens.css   — токены дизайн-системы
│   │   │   ├── api/client.ts       — HTTP-клиент к API
│   │   │   └── types/              — общие TS-типы
│   │
│   ├── api/                        — Node + Express + Mongoose (бэкенд)
│   │   ├── src/
│   │   │   ├── models/             — схемы MongoDB
│   │   │   ├── routes/             — HTTP-эндпоинты
│   │   │   ├── services/
│   │   │   │   ├── ranking.ts      ⭐ формула ранжирования
│   │   │   │   └── mlClient.ts     — клиент к Python-сервису
│   │   │   ├── config.ts
│   │   │   └── db.ts               — подключение к Mongo
│   │
│   └── ml/                         — Python + FastAPI (ML-сервис)
│       ├── main.py                 — точка входа
│       ├── parsers/                — RSS / Reddit / Mastodon
│       └── analyzers/              — (заглушка) эмбеддинги и темы
│
└── docs/                           — заготовки для пояснительной записки
```

---

## Где живёт «академическая» часть диплома

| Тема в пояснительной записке | Файл |
|---|---|
| Алгоритм ранжирования | `apps/api/src/services/ranking.ts` |
| Поведенческие сигналы и обновление весов | `apps/api/src/routes/events.ts` |
| Парсинг разнородных источников | `apps/ml/parsers/*.py` |
| Схема данных | `apps/api/src/models/*.ts` |
