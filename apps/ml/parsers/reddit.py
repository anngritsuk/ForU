"""
parsers/reddit.py — парсер Reddit-сабреддитов.

Reddit отдаёт стандартный RSS, поэтому фактически делегируем
работу в parse_rss(). Главное отличие — Reddit требует явный
User-Agent, иначе режет запросы с кодом 429.

Использование:
    items = await parse_reddit("https://www.reddit.com/r/MachineLearning/.rss")
"""
from __future__ import annotations

from .rss import parse_rss

# Reddit рекомендует формат: <platform>:<app>:<version> (by /u/<username>).
# Для дипломного проекта подходит такой нейтральный agent.
_REDDIT_UA = "ForU/0.1 (Personal news aggregator; thesis project)"


async def parse_reddit(url: str) -> list[dict]:
    """Парсит RSS-фид сабреддита с правильным User-Agent."""
    return await parse_rss(url, user_agent=_REDDIT_UA)
