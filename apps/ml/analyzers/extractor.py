"""
analyzers/extractor.py — извлечение «читаемой» версии статьи из URL.

Задача: по ссылке на страницу получить только основной текст (без шапки,
сайдбара, рекламы, баннеров cookie и прочего «обвеса»). Это нужно для
Reading pane в Feed / Saved — пользователь хочет читать сам материал,
а не интерфейс сайта-источника.

Под капотом — `trafilatura`. Это современный экстрактор, лучше всех
известных опен-сорс-альтернатив (включая readability-lxml, который был
первым кандидатом). Преимущества:
  - Высокая точность на новостных и блоговых сайтах (включая русскоязычные)
  - Поддержка нескольких форматов вывода (txt, html, xml, markdown)
  - Гарантированно «безопасный» HTML на выходе: trafilatura возвращает
    набор размеченных абзацев / заголовков / списков / blockquote'ов
    без скриптов, инлайн-стилей и event-атрибутов. Это позволяет
    рендерить результат на фронте через dangerouslySetInnerHTML без
    дополнительной санитизации.

Возвращаемый dict повторяет «контракт» Article-модели бэка плюс пара
полей, помогающих UI:
  - html               : основной текст в очищенном HTML
  - textLength         : длина чистого текста (для оценки чтения)
  - readingTimeMin     : ~250 слов/мин
  - lang               : ISO-код языка (если trafilatura смог определить)

Если экстракция не удалась (страница защищена, JS-only сайт и т.п.) —
функция бросает `ExtractionError`. main.py заворачивает её в 422,
чтобы Node-API мог отличить «сайт принципиально не парсится» от
сетевой ошибки.
"""
from __future__ import annotations

import asyncio
import logging
import re
from typing import Optional, TypedDict

import httpx
import trafilatura

logger = logging.getLogger(__name__)


# --- Контракт результата ---------------------------------------------


class ExtractedArticle(TypedDict):
    html: str
    textLength: int
    readingTimeMin: int
    lang: Optional[str]


class ExtractionError(RuntimeError):
    """Бросается, когда страница не поддаётся извлечению содержимого."""


# --- Константы --------------------------------------------------------

# Тот же User-Agent, что использует парсер RSS — пусть сайты видят нас
# как единый клиент, не два разных бота. Это уменьшает шанс блокировки.
_USER_AGENT = "ForU/0.1 (+thesis-project)"

# Таймаут запроса страницы. Поскольку Reading pane вызывает /extract
# синхронно при первом открытии статьи, держим разумно-короткий бюджет.
_HTTP_TIMEOUT = 20.0

# Регэксп для подсчёта слов — то же определение, что в parsers/rss.py
# (по пробелам). Этого достаточно для оценки времени чтения.
_TAG_RE = re.compile(r"<[^>]+>")


# --- Утилиты ----------------------------------------------------------


def _reading_time(plain_text: str) -> int:
    """Минут чтения при ~250 слов/мин, минимум 1."""
    words = len(plain_text.split())
    return max(1, round(words / 250))


def _strip_tags(html: str) -> str:
    """Очень простая очистка от тегов — только для подсчёта длины текста."""
    return _TAG_RE.sub(" ", html)


# --- Основная функция -------------------------------------------------


async def extract_article(url: str) -> ExtractedArticle:
    """
    Качает страницу по URL и извлекает основной контент.

    Шаги:
      1. httpx.AsyncClient с follow_redirects=True — многие сайты
         публикуют статьи через короткие редиректы (utm-параметры и т.п.).
      2. trafilatura.extract(...) — основной экстрактор. Параметры:
            output_format='html'   — нам нужен размеченный текст
                                      (абзацы, заголовки, списки), а не plain.
            include_comments=False — Habr/Reddit-комментарии в reader не нужны.
            include_tables=True    — таблицы важны для научных постов.
            include_images=False   — изображения в reading view пока скрываем
                                      (большая часть src в RSS-постах — относительные
                                      или приватные хотлинки). Можно вернуть после
                                      защиты, если найдём способ переписывать src.
            favor_recall=True      — лучше «лишний абзац», чем потерянный
                                      основной текст: интерфейс справится, а
                                      пропущенный контент пользователь не вернёт.

    Возвращает ExtractedArticle. Бросает ExtractionError, если страница
    отказалась грузиться или из неё не удалось вытащить осмысленный текст.
    """
    # 1. Скачиваем страницу. Используем тот же User-Agent, что в RSS-парсере.
    try:
        async with httpx.AsyncClient(
            timeout=_HTTP_TIMEOUT,
            headers={"User-Agent": _USER_AGENT},
            follow_redirects=True,
        ) as client:
            response = await client.get(url)
            response.raise_for_status()
            page_html = response.text
    except httpx.HTTPError as err:
        # Ошибки сети / 4xx / 5xx — все идут наверх как ExtractionError.
        # main.py их завернёт в 422 (а не 502), потому что причина не в нас.
        raise ExtractionError(f"Не удалось загрузить страницу: {err}") from err

    # Защита от пустого ответа: некоторые сайты возвращают 200 без тела
    # (или с body=None после редиректа в случае gzip-сбоя). trafilatura
    # на None-аргументе падает TypeError'ом — лучше отвечать ExtractionError'ом,
    # который main.py заворачивает в 422 и UI показывает «открыть оригинал».
    if not page_html or not page_html.strip():
        raise ExtractionError(f"Пустой ответ от {url}")

    # 2. Извлекаем содержимое. trafilatura.extract — СИНХРОННЫЙ CPU-bound
    #    вызов: парсит HTML-дерево, вычисляет density-метрики и т.д. На крупной
    #    странице (5-10 МБ) это занимает 0.2-3 секунды на одно ядро. Если
    #    вызывать его напрямую в async-функции, он блокирует весь asyncio loop
    #    uvicorn'а: пока экстракт идёт, другие запросы (/parse, /discover-rss,
    #    даже /healthcheck) встают в очередь и при невезении ловят deadlock.
    #    asyncio.to_thread() переносит вызов в отдельный поток из default
    #    executor — event loop остаётся свободным.
    #
    # trafilatura иногда падает TypeError/ValueError на конкретных HTML
    # (внутренние None-значения в её собственном коде на нестандартной
    # разметке). Ловим все эти случаи как ExtractionError(422) — для
    # пользователя это семантически «страница не парсится», что соответствует
    # реальности и триггерит fallback «открыть оригинал» в UI.
    try:
        extracted_html = await asyncio.to_thread(
            trafilatura.extract,
            page_html,
            output_format="html",
            include_comments=False,
            include_tables=True,
            include_images=False,
            include_links=True,
            favor_recall=True,
            url=url,
        )
    except (TypeError, ValueError) as err:
        raise ExtractionError(
            f"trafilatura не смогла обработать разметку страницы: {err}"
        ) from err

    if not extracted_html:
        # Сайт мог отдать «пустую заглушку для бота» или иметь
        # принципиально нестандартную разметку. Сообщаем явно.
        raise ExtractionError(
            "trafilatura не смогла извлечь основной текст со страницы"
        )

    # 3. Доп. метаданные (язык). Это «бесплатные» поля, не валим если их нет.
    #    extract_metadata тоже sync — оборачиваем тем же приёмом.
    lang: Optional[str] = None
    try:
        metadata = await asyncio.to_thread(trafilatura.extract_metadata, page_html)
        if metadata and metadata.language:
            lang = metadata.language
    except Exception as err:  # noqa: BLE001 — на чужих метаданных лучше не падать
        logger.debug("Не удалось вытащить метаданные для %s: %s", url, err)

    # 4. Считаем длину чистого текста и время чтения.
    plain_text = _strip_tags(extracted_html)
    text_length = len(plain_text)

    return ExtractedArticle(
        html=extracted_html,
        textLength=text_length,
        readingTimeMin=_reading_time(plain_text),
        lang=lang,
    )
