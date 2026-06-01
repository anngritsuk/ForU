"""
main.py — точка входа Python ML-сервиса.

FastAPI-приложение. Три эндпоинта:

    POST /parse    — парсинг источника (RSS / Reddit / Mastodon),
                     опционально с расчётом эмбеддингов статей.
    POST /embed    — батчевый расчёт эмбеддингов для уже сохранённых
                     в Mongo статей (используется бэкфиллом).
    POST /extract  — извлечение полного текста статьи по URL
                     (для Reading pane в Feed / Saved).

Запуск:
    cd apps/ml
    uvicorn main:app --reload --port 8000

или из корня монорепо:  npm run ml

После запуска доступны:
    http://localhost:8000/         — healthcheck
    http://localhost:8000/docs     — автоматический Swagger UI (FastAPI)
"""
from __future__ import annotations

import asyncio
import logging
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, HttpUrl

from analyzers.embedder import embed_batch
from analyzers.extractor import ExtractionError, extract_article
from parsers.discover import DiscoveryError, discover_rss
from parsers.mastodon import parse_mastodon
from parsers.reddit import parse_reddit
from parsers.rss import parse_rss

logger = logging.getLogger(__name__)

app = FastAPI(
    title="ForU ML Service",
    description="Парсинг источников, расчёт эмбеддингов, извлечение текста статей и auto-discover RSS.",
    version="0.4.0",
)


# --- Pydantic-модели для запросов и ответов --------------------------


class ParseRequest(BaseModel):
    """Тело POST /parse."""
    url: HttpUrl
    kind: Literal["rss", "reddit", "mastodon", "telegram"] = "rss"
    # Отдельный флаг для отключения эмбеддингов: при перезаливке источника,
    # когда тяжёлая модель не нужна, можно поставить false и сэкономить время.
    embed: bool = True


class ParsedArticle(BaseModel):
    """Одна статья в стандартизированном виде."""
    externalId: str
    title: str
    snippet: str
    url: str
    publishedAt: str
    topics: list[str]
    readingTimeMin: int
    # Эмбеддинг — None, если embed=false или модель не смогла обработать текст.
    embedding: Optional[list[float]] = None


class ParseResponse(BaseModel):
    """Ответ POST /parse — список статей."""
    articles: list[ParsedArticle]


class EmbedItem(BaseModel):
    """Один элемент батча для расчёта эмбеддингов."""
    title: str
    snippet: str = ""


class EmbedRequest(BaseModel):
    """Тело POST /embed."""
    items: list[EmbedItem]


class EmbedResponse(BaseModel):
    """Ответ POST /embed — список векторов (или None для пустых текстов)."""
    embeddings: list[Optional[list[float]]]


class ExtractRequest(BaseModel):
    """Тело POST /extract — URL статьи, для которой надо вытащить текст."""
    url: HttpUrl


class ExtractResponse(BaseModel):
    """
    Ответ POST /extract — очищенный «читабельный» HTML статьи
    плюс пара дополнительных полей. См. analyzers/extractor.py.
    """
    html: str
    textLength: int
    readingTimeMin: int
    lang: Optional[str] = None


class DiscoverRequest(BaseModel):
    """Тело POST /discover-rss — URL сайта, на котором ищем RSS-фиды."""
    url: HttpUrl


class DiscoverCandidate(BaseModel):
    """Один кандидат, найденный auto-discovery."""
    url: str
    title: str
    kind: Literal["rss", "reddit", "mastodon", "telegram"]


class DiscoverResponse(BaseModel):
    """Ответ POST /discover-rss — список найденных фидов (может быть пустым)."""
    candidates: list[DiscoverCandidate]


# --- Эндпоинты -------------------------------------------------------


@app.get("/")
async def root() -> dict:
    """Healthcheck. Node.js может пинговать, чтобы понять, жив ли сервис."""
    return {"ok": True, "service": "foru-ml", "version": "0.4.0"}


@app.post("/parse", response_model=ParseResponse)
async def parse(req: ParseRequest) -> ParseResponse:
    """
    Парсит источник и возвращает свежие статьи.

    Выбор парсера определяется полем `kind`:
      - rss      → универсальный feedparser
      - reddit   → тот же feedparser, но с правильным User-Agent
      - mastodon → RSS Mastodon-аккаунта (тоже feedparser)
      - telegram → пока не реализовано (нужен Telethon, появится после защиты)

    Если флаг `embed=true` (по умолчанию), сервис дополнительно считает
    эмбеддинг каждой статьи через analyzers.embedder. Делается это
    одним батчем (быстрее, чем поштучный encode), и устойчиво к ошибкам:
    если модель эмбеддингов недоступна, статьи всё равно вернутся —
    просто без поля embedding.
    """
    try:
        if req.kind == "rss":
            articles = await parse_rss(str(req.url))
        elif req.kind == "reddit":
            articles = await parse_reddit(str(req.url))
        elif req.kind == "mastodon":
            articles = await parse_mastodon(str(req.url))
        elif req.kind == "telegram":
            raise HTTPException(
                status_code=501,
                detail="Парсер Telegram ещё не реализован",
            )
        else:
            raise HTTPException(status_code=400, detail=f"Неизвестный kind: {req.kind}")
    except HTTPException:
        raise
    except Exception as err:
        # Любая ошибка парсинга — заворачиваем в 502, чтобы Node.js понял,
        # что проблема в источнике, а не в самом ML-сервисе.
        raise HTTPException(status_code=502, detail=f"Парсинг не удался: {err}") from err

    # Расчёт эмбеддингов делаем после успешного парсинга. Падение модели
    # не должно приводить к потере данных — статьи без эмбеддингов
    # всё равно полезны (формула ранжирования отрабатывает на w_topic).
    #
    # embed_batch — синхронная функция (model.encode из sentence-transformers
    # блокирующий CPU-вызов). Через asyncio.to_thread выносим её в отдельный
    # поток, чтобы не вешать event loop uvicorn'а — иначе параллельные
    # /extract или /discover-rss встанут в очередь до окончания encode.
    if req.embed and articles:
        try:
            pairs = [(a["title"], a["snippet"]) for a in articles]
            vectors = await asyncio.to_thread(embed_batch, pairs)
            for article, vec in zip(articles, vectors):
                article["embedding"] = vec
        except Exception as err:
            logger.warning("Не удалось посчитать эмбеддинги при /parse: %s", err)
            for article in articles:
                article.setdefault("embedding", None)
    else:
        for article in articles:
            article.setdefault("embedding", None)

    return ParseResponse(articles=[ParsedArticle(**a) for a in articles])


@app.post("/embed", response_model=EmbedResponse)
async def embed(req: EmbedRequest) -> EmbedResponse:
    """
    Батчевый расчёт эмбеддингов. Используется бэкфиллом API
    (POST /admin/backfill-embeddings): Node.js шлёт пачки уже сохранённых
    статей, получает векторы, записывает в Article.embedding.

    Возвращает массив того же размера, что и items.
    Если текст пустой или модель не смогла обработать — на месте элемента
    будет null. Это не ошибка: статью без полезного текста (например,
    если RSS не вернул description) пропускаем без обвала всего батча.
    """
    if not req.items:
        return EmbedResponse(embeddings=[])

    try:
        pairs = [(item.title, item.snippet) for item in req.items]
        # См. комментарий в /parse: model.encode — sync, через to_thread
        # выносим в отдельный поток, чтобы не блокировать event loop.
        vectors = await asyncio.to_thread(embed_batch, pairs)
        return EmbedResponse(embeddings=vectors)
    except Exception as err:
        # На /embed модель — обязательная зависимость, без неё эндпоинт
        # не имеет смысла. Падаем 503, чтобы Node.js понял, что нужно
        # повторить позже (например, после прогрева модели).
        logger.error("POST /embed упал: %s", err)
        raise HTTPException(
            status_code=503,
            detail=f"Сервис эмбеддингов недоступен: {err}",
        ) from err


@app.post("/extract", response_model=ExtractResponse)
async def extract(req: ExtractRequest) -> ExtractResponse:
    """
    Извлекает основной текст статьи по URL.

    Используется Reading pane: пользователь кликнул на карточку в ленте →
    Node API дёргает этот эндпоинт → результат кешируется в Article.contentHtml,
    чтобы при повторных открытиях не ходить во внешний сайт ещё раз.

    Различаем три типа ошибок:
      400 — некорректный URL (отсечёт сам Pydantic через HttpUrl).
      422 — страница загружена, но trafilatura не смогла извлечь содержимое
            (JS-only сайт, блок «Cloudflare-проверка», 403 от источника и т.п.).
            UI Reading pane на 422 покажет «оригинал в новой вкладке» — fallback.
      500 — внутренняя ошибка нашего кода (баг или OOM).
    """
    try:
        result = await extract_article(str(req.url))
    except ExtractionError as err:
        # 422 Unprocessable Entity — семантически точно: запрос корректен,
        # но содержимое нельзя обработать. UI ловит этот код отдельно.
        raise HTTPException(status_code=422, detail=str(err)) from err
    except Exception as err:  # noqa: BLE001 — последний барьер
        logger.exception("POST /extract упал: %s", err)
        raise HTTPException(
            status_code=500,
            detail=f"Внутренняя ошибка экстрактора: {err}",
        ) from err

    return ExtractResponse(**result)


@app.post("/discover-rss", response_model=DiscoverResponse)
async def discover(req: DiscoverRequest) -> DiscoverResponse:
    """
    Auto-discover RSS-фидов по URL сайта.

    Сценарий: пользователь в AddSourceModal вводит «https://habr.com»
    (а не URL фида). Сервис скачивает страницу, парсит
    `<link rel="alternate" type="application/rss+xml">` из <head>
    и возвращает кандидатов; UI показывает их списком — пользователь
    тыкает «Подключить» на нужный.

    Если URL сам — фид (Content-Type: application/rss+xml), возвращает
    его как единственный кандидат, чтобы UX был одинаковый для обоих случаев.

    Коды:
        400 — некорректный URL (Pydantic / HttpUrl).
        422 — сетевая ошибка / страница не существует / пустой ответ.
              UI показывает «не удалось загрузить страницу».
        500 — внутренняя ошибка (неожиданная — баг или OOM).

    Пустой список кандидатов (`candidates: []`) — это НЕ ошибка: страница
    загрузилась, но фидов на ней не объявлено. UI говорит «не нашли фидов»
    и предлагает ввести URL вручную.
    """
    try:
        candidates = await discover_rss(str(req.url))
    except DiscoveryError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    except Exception as err:  # noqa: BLE001
        logger.exception("POST /discover-rss упал: %s", err)
        raise HTTPException(
            status_code=500,
            detail=f"Внутренняя ошибка discovery: {err}",
        ) from err

    return DiscoverResponse(candidates=[DiscoverCandidate(**c) for c in candidates])
