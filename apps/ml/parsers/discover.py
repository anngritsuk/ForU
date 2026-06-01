"""
parsers/discover.py — auto-discover RSS-фидов по URL сайта.

Используется AddSourceModal на фронте: пользователь вводит URL сайта
(например, "https://habr.com"), а не URL фида напрямую. Этот модуль
ходит на страницу, парсит <link rel="alternate" type="application/rss+xml">
из <head> (стандарт RSS auto-discovery, описан в RFC «RSS Autodiscovery»
и поддерживается всеми крупными CMS и блог-движками).

Что возвращает:
    list[dict] — список кандидатов
    {
        "url":   str,   # абсолютный URL фида
        "title": str,   # имя из атрибута title, либо derived из URL
        "kind":  str,   # 'rss' (Atom тоже маппится в rss — единый парсер)
    }

Если страница сама и есть RSS-фид (Content-Type содержит xml/rss/atom),
сразу возвращаем её как единственного кандидата — пользователь мог
вставить ссылку на фид, а не на сайт.
"""
from __future__ import annotations

import re
from urllib.parse import urljoin, urlparse

import httpx

# Базовый User-Agent — тот же, что у RSS-парсера (часть сайтов режут
# anonymous-запросы, особенно с дефолтным httpx).
_UA = "ForU/0.1 (+thesis-project)"

# Регэксп для <link rel="alternate" type="application/rss+xml" href="..." title="...">.
# Простой подход без bs4: tags <link> самозакрывающиеся (в HTML5 — без `/`,
# в XHTML — со `/`), атрибуты могут идти в любом порядке. Поэтому ловим
# тег целиком, потом отдельно достаём rel/type/href/title.
_LINK_TAG_RE = re.compile(r"<link\b[^>]*?>", re.IGNORECASE)
_ATTR_RE = re.compile(r'([a-zA-Z-]+)\s*=\s*"([^"]*)"')

# Какие MIME-типы считаем фидами. application/atom+xml и application/rss+xml —
# стандарт. application/xml и text/xml встречаются на старых сайтах.
_FEED_TYPES = {
    "application/rss+xml",
    "application/atom+xml",
    "application/xml",
    "text/xml",
}


class DiscoveryError(Exception):
    """Бросаем при сетевых ошибках или принципиальной невозможности парсинга."""


def _looks_like_feed(content_type: str | None, body: str) -> bool:
    """Проверяет, не является ли сам URL RSS-фидом (а не HTML-страницей)."""
    if content_type:
        ct = content_type.split(";")[0].strip().lower()
        if ct in _FEED_TYPES:
            return True
    # Эвристика по содержимому: первые несколько сотен символов фида
    # обязательно содержат корневой тег <rss или <feed.
    head = body[:512].lower()
    return "<rss" in head or "<feed" in head


def _derive_title_from_url(url: str) -> str:
    """Простой fallback: 'https://habr.com/ru/rss/best/' → 'habr.com'."""
    host = urlparse(url).netloc or url
    # Срезаем «www.» — оно для пользователя шум.
    return host.removeprefix("www.")


async def discover_rss(url: str) -> list[dict]:
    """
    Главная функция: возвращает список кандидатов-фидов для URL.

    Алгоритм:
        1. Скачиваем страницу (или фид) с follow_redirects и таймаутом 10с.
        2. Если ответ сам — фид, возвращаем один кандидат [url].
        3. Иначе — ищем все <link rel="alternate"> с type из _FEED_TYPES.
        4. Абсолютизируем href относительно URL после редиректов.
        5. Дедуплицируем по URL (сайт может анонсировать один и тот же
           фид сразу как rss+xml и atom+xml — пользователю не нужны дубли).

    Returns:
        Пустой список — никаких фидов на странице не нашлось (это не ошибка:
        UI просто покажет «не нашли — введите URL фида вручную»).

    Raises:
        DiscoveryError: сетевая ошибка, таймаут, не-2xx HTTP, пустой ответ.
    """
    try:
        async with httpx.AsyncClient(
            timeout=10.0,
            headers={"User-Agent": _UA, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"},
        ) as client:
            response = await client.get(url, follow_redirects=True)
            response.raise_for_status()
            body = response.text
            final_url = str(response.url)  # после редиректов
            content_type = response.headers.get("content-type")
    except httpx.HTTPError as err:
        raise DiscoveryError(f"Не удалось загрузить {url}: {err}") from err

    if not body:
        raise DiscoveryError(f"Пустой ответ от {url}")

    # Если сам URL — фид: возвращаем как единственного кандидата.
    if _looks_like_feed(content_type, body):
        return [
            {
                "url": final_url,
                "title": _derive_title_from_url(final_url),
                "kind": "rss",
            }
        ]

    # Парсим HTML — ищем все <link> теги.
    candidates: list[dict] = []
    seen_urls: set[str] = set()

    for tag in _LINK_TAG_RE.findall(body):
        attrs = dict(_ATTR_RE.findall(tag))
        # rel="alternate" — стандарт. Иногда сайты пишут rel="alternate stylesheet"
        # или просто rel="alternate"; нормализуем в lowercase.
        rel = (attrs.get("rel") or "").lower()
        if "alternate" not in rel:
            continue

        link_type = (attrs.get("type") or "").lower().strip()
        if link_type not in _FEED_TYPES:
            continue

        href = attrs.get("href")
        if not href:
            continue

        # Абсолютизируем относительный URL.
        abs_url = urljoin(final_url, href)

        # Дедупликация — некоторые сайты дублируют RSS и Atom.
        if abs_url in seen_urls:
            continue
        seen_urls.add(abs_url)

        title = attrs.get("title") or _derive_title_from_url(abs_url)

        candidates.append(
            {
                "url": abs_url,
                "title": title.strip(),
                "kind": "rss",  # Atom тоже отдаём как 'rss' — feedparser ест оба
            }
        )

    return candidates
