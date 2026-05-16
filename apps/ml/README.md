# ForU ML Service

Python-сервис на FastAPI. Отвечает за парсинг источников (RSS, Reddit, Mastodon)
и в перспективе — за классификацию тем и эмбеддинги статей.

## Установка

```bash
cd apps/ml
python -m venv .venv
source .venv/bin/activate           # macOS / Linux
pip install -r requirements.txt
```

## Запуск

Из этой папки:

```bash
uvicorn main:app --reload --port 8000
```

Из корня монорепо:

```bash
npm run ml
```

## Проверка

- `GET  http://localhost:8000/`     → healthcheck
- `GET  http://localhost:8000/docs` → автоматический Swagger UI с интерактивным тестом
- `POST http://localhost:8000/parse` с телом `{"url": "https://habr.com/ru/rss/best/", "kind": "rss"}`

## Структура

```
apps/ml/
├── main.py            — FastAPI-приложение
├── requirements.txt
├── parsers/
│   ├── rss.py         — универсальный RSS / Atom (feedparser)
│   ├── reddit.py      — RSS Reddit с правильным User-Agent
│   └── mastodon.py    — RSS Mastodon-аккаунтов
└── analyzers/         — для будущей ML-логики (после защиты)
```
