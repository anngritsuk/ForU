"""
parsers/rss.py — универсальный RSS / Atom парсер.

Используем библиотеку `feedparser` — она понимает оба формата (RSS 0.91/2.0
и Atom 1.0), а также большую часть нестандартных расширений (Dublin Core,
Media RSS и т.п.). Внутри пакета — устойчивый код для большинства фидов
"из коробки".

Что возвращает парсер:
    список словарей, каждый — одна статья в формате:
    {
        "externalId": str,        # уникальный id внутри источника (GUID или URL)
        "title":      str,
        "snippet":    str,        # первые ~300 символов описания, без HTML
        "url":        str,        # ссылка на оригинал
        "publishedAt": str,       # ISO 8601 (UTC)
        "topics":     list[str],  # теги из <category> или RSS-расширений
        "readingTimeMin": int,    # оценка по объёму описания
    }
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

import feedparser
import httpx


# --- Утилиты ---------------------------------------------------------

# Регэксп для удаления HTML-тегов из описаний.
# Простой подход без bs4; покрывает >95% случаев в реальных RSS-фидах.
_HTML_TAG_RE = re.compile(r"<[^>]+>")


def _strip_html(text: str | None) -> str:
    """Удаляет HTML-теги и обрезает лишние пробелы."""
    if not text:
        return ""
    cleaned = _HTML_TAG_RE.sub("", text)
    # Сжимаем повторяющиеся пробелы в один.
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.strip()


def _parse_date(entry: Any) -> datetime:
    """
    Достаёт дату публикации из RSS-записи.
    feedparser кладёт распарсенный struct_time в .published_parsed или .updated_parsed.
    Если ни того, ни другого нет — берём «сейчас» как fallback.
    """
    for attr in ("published_parsed", "updated_parsed"):
        struct = getattr(entry, attr, None)
        if struct:
            # struct_time в feedparser — всегда UTC.
            return datetime(*struct[:6], tzinfo=timezone.utc)
    # Если даты нет в фиде — лучше показать как «только что», чем потерять.
    return datetime.now(timezone.utc)


def _reading_time(text: str) -> int:
    """
    Оценка времени чтения в минутах при средней скорости ~250 слов/мин.
    Минимум 1 минута — чтобы в UI не было «0 мин чтения».
    """
    words = len(text.split())
    return max(1, round(words / 250))


# --- Основная функция ------------------------------------------------


async def parse_rss(url: str, user_agent: str = "ForU/0.1 (+thesis-project)") -> list[dict]:
    """
    Парсит RSS / Atom фид по URL и возвращает список статей.

    Используем httpx, чтобы:
      1. Контролировать User-Agent — некоторые источники режут запросы без него.
      2. Иметь таймаут на отдельный фид (чтобы один сломанный не подвесил всё).
    Затем передаём текст в feedparser — он сам разберётся с форматом.
    """
    async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": user_agent}) as client:
        response = await client.get(url, follow_redirects=True)
        response.raise_for_status()
        feed = feedparser.parse(response.text)

    articles: list[dict] = []
    for entry in feed.entries:
        # Поле id может называться по-разному в зависимости от формата.
        external_id = getattr(entry, "id", None) or getattr(entry, "link", None)
        if not external_id:
            # Совсем «бракованная» запись — пропускаем.
            continue

        title = _strip_html(getattr(entry, "title", "") or "(без заголовка)")
        # Description / summary / content — порядок попыток.
        raw_body = (
            getattr(entry, "summary", "")
            or getattr(entry, "description", "")
            or (entry.content[0].value if getattr(entry, "content", None) else "")
        )
        body = _strip_html(raw_body)
        # Сниппет = первые ~300 символов чистого текста.
        snippet = body[:300] + ("…" if len(body) > 300 else "")

        # Темы / категории — feedparser кладёт в entry.tags как объекты с .term.
        topics: list[str] = []
        for tag in getattr(entry, "tags", []) or []:
            term = getattr(tag, "term", None) or (tag.get("term") if isinstance(tag, dict) else None)
            if term:
                topics.append(term.strip().lower())

        articles.append(
            {
                "externalId": external_id,
                "title": title,
                "snippet": snippet,
                "url": getattr(entry, "link", ""),
                "publishedAt": _parse_date(entry).isoformat(),
                "topics": topics,
                "readingTimeMin": _reading_time(body),
            }
        )

    return articles
