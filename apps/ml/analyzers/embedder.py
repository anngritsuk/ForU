"""
analyzers/embedder.py — расчёт эмбеддингов статей.

Эмбеддинг — это вектор фиксированной размерности, который кодирует
семантику текста: семантически близкие тексты получают близкие векторы
(в смысле косинусной близости). Это позволяет считать «насколько похожа
эта статья на то, что пользователь обычно читает» без знания тем явно.

Зачем эмбеддинги в ForU:
    Базовая формула ранжирования использует w_topic — совпадение тем
    статьи с весами тем пользователя. Это работает, пока темы у статей
    действительно есть и они нормализованы. На практике RSS-теги
    разреженные и неаккуратные: одна статья помечена "ai", другая
    "artificial intelligence", третья — вообще без тегов.

    Эмбеддинги дают семантический сигнал, не зависящий от тегов:
    «вкусовой вектор» пользователя — среднее эмбеддингов положительно
    оценённых им статей. Косинусная близость между ним и эмбеддингом
    кандидата заменяет behavior_boost в формуле score().

Модель:
    paraphrase-multilingual-MiniLM-L12-v2
    — 384 измерения, мультиязычная, ~470 МБ. На CPU считает ~30 мс
      на короткий текст (заголовок + сниппет). Качество для
      кросс-языкового retrieval хорошее, выбор «по умолчанию» в
      sentence-transformers для подобных задач.

Lazy-загрузка:
    Модель загружается при первом обращении к embed_text/embed_batch.
    Это важно, чтобы:
      1. Старт ML-сервиса не задерживался на скачивании 470 МБ.
      2. Можно было пользоваться парсерами без эмбеддингов
         (например, на машине без выхода в интернет к HuggingFace).
"""
from __future__ import annotations

import logging
import threading
from typing import Optional

logger = logging.getLogger(__name__)

# Имя модели на HuggingFace Hub. Меняется централизованно здесь.
_MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"

# Singleton-инстанс модели и блокировка для thread-safe ленивой инициализации.
# FastAPI крутит запросы в одном процессе, но несколько запросов могут попасть
# в _get_model() одновременно — без блокировки модель может загрузиться дважды.
_model = None
_model_lock = threading.Lock()


def _get_model():
    """
    Возвращает (и при необходимости загружает) экземпляр SentenceTransformer.
    Импорт библиотеки тоже отложен — он тяжёлый (тянет за собой torch).
    """
    global _model
    if _model is not None:
        return _model

    with _model_lock:
        # Double-checked locking: пока ждали лок, другой поток мог уже загрузить.
        if _model is not None:
            return _model

        logger.info("Загрузка модели эмбеддингов: %s", _MODEL_NAME)
        # Импорт здесь — чтобы старт сервиса не тащил torch, если эмбеддинги
        # не используются.
        from sentence_transformers import SentenceTransformer

        _model = SentenceTransformer(_MODEL_NAME)
        logger.info("Модель загружена; размерность %d", _model.get_sentence_embedding_dimension())
        return _model


def embedding_dim() -> int:
    """Размерность эмбеддинга у текущей модели (для проверки на API-стороне)."""
    return _get_model().get_sentence_embedding_dimension()


def _compose_text(title: str, snippet: str) -> str:
    """
    Объединяет заголовок и сниппет в один текст для модели.
    Заголовок повторяем дважды — он несёт больше смысла, чем сниппет, и
    «весит» в усреднённом эмбеддинге сильнее. Этот трюк широко
    используется при ранжировании новостей.
    """
    title = (title or "").strip()
    snippet = (snippet or "").strip()
    return f"{title}. {title}. {snippet}" if title else snippet


def embed_text(title: str, snippet: str) -> Optional[list[float]]:
    """
    Считает эмбеддинг одной статьи.
    Возвращает None, если текст пустой — нет смысла кодировать пустоту.
    """
    text = _compose_text(title, snippet)
    if not text:
        return None
    model = _get_model()
    # encode возвращает numpy.ndarray. tolist() даёт обычный список float
    # для JSON-сериализации.
    vec = model.encode(text, normalize_embeddings=True, show_progress_bar=False)
    return vec.tolist()


def embed_batch(items: list[tuple[str, str]]) -> list[Optional[list[float]]]:
    """
    Батчевый расчёт эмбеддингов: на вход список (title, snippet),
    на выходе — список векторов того же размера. Пустые тексты дают None.

    Батч заметно быстрее, чем поштучный encode (модель проходит весь
    батч за один forward), поэтому при парсинге сразу N статей лучше
    звать embed_batch один раз.
    """
    if not items:
        return []

    texts = [_compose_text(t, s) for t, s in items]
    # Запоминаем индексы непустых текстов — модели передаём только их,
    # а в результат на пустые места кладём None.
    indices = [i for i, t in enumerate(texts) if t]
    if not indices:
        return [None] * len(items)

    model = _get_model()
    non_empty_texts = [texts[i] for i in indices]
    vectors = model.encode(
        non_empty_texts,
        normalize_embeddings=True,  # нормируем сразу — потом cosine = dot product
        show_progress_bar=False,
        batch_size=32,
    )

    result: list[Optional[list[float]]] = [None] * len(items)
    for j, i in enumerate(indices):
        result[i] = vectors[j].tolist()
    return result
