"""
main.py — точка входа Python ML-сервиса.

FastAPI-приложение с одним основным эндпоинтом /parse:
    Node.js шлёт сюда { url, kind } — сервис возвращает массив
    распарсенных статей в стандартизированном формате.

Запуск:
    cd apps/ml
    uvicorn main:app --reload --port 8000

или из корня монорепо:  npm run ml

После запуска доступны:
    http://localhost:8000/         — healthcheck
    http://localhost:8000/docs     — автоматический Swagger UI (FastAPI)
"""
from __future__ import annotations

from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, HttpUrl

from parsers.rss import parse_rss
from parsers.reddit import parse_reddit
from parsers.mastodon import parse_mastodon

app = FastAPI(
    title="ForU ML Service",
    description="Парсинг источников и (в дальнейшем) ML-обработка статей.",
    version="0.1.0",
)


# --- Pydantic-модели для запросов и ответов --------------------------


class ParseRequest(BaseModel):
    """Тело POST /parse."""
    url: HttpUrl
    kind: Literal["rss", "reddit", "mastodon", "telegram"] = "rss"


class ParsedArticle(BaseModel):
    """Одна статья в стандартизированном виде."""
    externalId: str
    title: str
    snippet: str
    url: str
    publishedAt: str
    topics: list[str]
    readingTimeMin: int


class ParseResponse(BaseModel):
    """Ответ POST /parse — список статей."""
    articles: list[ParsedArticle]


# --- Эндпоинты -------------------------------------------------------


@app.get("/")
async def root() -> dict:
    """Healthcheck. Node.js может пинговать, чтобы понять, жив ли сервис."""
    return {"ok": True, "service": "foru-ml", "version": "0.1.0"}


@app.post("/parse", response_model=ParseResponse)
async def parse(req: ParseRequest) -> ParseResponse:
    """
    Парсит источник и возвращает свежие статьи.

    Выбор парсера определяется полем `kind`:
      - rss      → универсальный feedparser
      - reddit   → тот же feedparser, но с правильным User-Agent
      - mastodon → RSS Mastodon-аккаунта (тоже feedparser)
      - telegram → пока не реализовано (нужен Telethon, появится после защиты)
    """
    try:
        if req.kind == "rss":
            articles = await parse_rss(str(req.url))
        elif req.kind == "reddit":
            articles = await parse_reddit(str(req.url))
        elif req.kind == "mastodon":
            articles = await parse_mastodon(str(req.url))
        elif req.kind == "telegram":
            # Заглушка — для предзащиты вернём 501.
            raise HTTPException(
                status_code=501,
                detail="Парсер Telegram появится между предзащитой и защитой",
            )
        else:
            # Pydantic уже отфильтровал, но на всякий случай.
            raise HTTPException(status_code=400, detail=f"Неизвестный kind: {req.kind}")

        return ParseResponse(articles=[ParsedArticle(**a) for a in articles])
    except HTTPException:
        raise
    except Exception as err:
        # Любая ошибка парсинга — заворачиваем в 502, чтобы Node.js понял,
        # что проблема в источнике, а не в самом ML-сервисе.
        raise HTTPException(status_code=502, detail=f"Парсинг не удался: {err}") from err
