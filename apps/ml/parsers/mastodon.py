"""
parsers/mastodon.py — парсер Mastodon-аккаунтов.

Mastodon отдаёт RSS-фид по URL вида:
    https://mastodon.social/@username.rss

То есть фактически опять обёртка над feedparser.
Отдельный модуль выделен на будущее — если захотим тянуть
расширенные данные (boost-count, reply-count) через Mastodon API.
"""
from __future__ import annotations

from .rss import parse_rss


async def parse_mastodon(url: str) -> list[dict]:
    """Парсит RSS Mastodon-аккаунта."""
    return await parse_rss(url, user_agent="ForU/0.1 (Personal news aggregator)")
