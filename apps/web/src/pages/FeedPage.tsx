// =====================================================================
// FeedPage — главный экран приложения, лента статей.
//
// На этапе предзащиты использует МОКОВЫЕ данные. Когда подключим API,
// заменим MOCK_FEED на вызов api<FeedItem[]>('/feed').
//
// Что показывает на демо:
//   1. Заголовок «Лента» с подсчётом новых статей
//   2. Список карточек FeedCard, отсортированных по score (убывание)
//   3. Ember-полоса слева у каждой карточки кодирует релевантность
// =====================================================================

import { useState } from 'react';
import FeedCard from '../components/FeedCard/FeedCard';
import type { FeedItem } from '../types';
import styles from './FeedPage.module.css';

/**
 * Моковые данные для предзащиты. Подобраны так, чтобы:
 *   - Были разные источники (Habr, N+1, Reddit, BBC) — показывает разнообразие
 *   - Были разные score → ember-полосы разной плотности
 *   - Были разные темы → теги в карточках
 *   - Время публикации было свежим → relative time выглядит реалистично
 */
const MOCK_FEED: FeedItem[] = [
  {
    id: '1',
    sourceId: 's1',
    sourceName: 'Habr',
    title: 'Длинный контекст без квадратичной памяти: разбор state space models',
    snippet:
      'Модели на основе SSM показывают O(n) сложность по длине последовательности и при этом сохраняют качество, сопоставимое с трансформерами на задачах языкового моделирования.',
    url: 'https://habr.com/',
    publishedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(), // 2 ч назад
    topics: ['машинное обучение', 'архитектура'],
    readingTimeMin: 14,
    score: 0.92,
  },
  {
    id: '2',
    sourceId: 's2',
    sourceName: 'N+1',
    title: 'Астрономы зафиксировали редкую вспышку у нейтронной звезды',
    snippet:
      'Магнетар SGR 1935+2154 выдал серию рентгеновских вспышек с энергетическим спектром, не описанным в текущих моделях магнитосфер.',
    url: 'https://nplus1.ru/',
    publishedAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
    topics: ['астрономия', 'физика'],
    readingTimeMin: 8,
    score: 0.78,
  },
  {
    id: '3',
    sourceId: 's3',
    sourceName: 'Reddit · r/MachineLearning',
    title: 'Discussion: When does a 70B model actually beat a fine-tuned 7B?',
    snippet:
      'Длинный тред с эмпирическими данными о том, что размер модели не всегда выигрывает у качественного домен-специфичного файнтюна.',
    url: 'https://reddit.com/r/MachineLearning/',
    publishedAt: new Date(Date.now() - 8 * 3600 * 1000).toISOString(),
    topics: ['машинное обучение', 'обсуждение'],
    readingTimeMin: 6,
    score: 0.71,
  },
  {
    id: '4',
    sourceId: 's4',
    sourceName: 'Краснослов',
    title: 'Заметки о вёрстке книги «Тёмное место»',
    snippet:
      'Когда серия прозы выходит в одном размере, дизайн обложки определяет больше, чем кажется на первый взгляд.',
    url: '#',
    publishedAt: new Date(Date.now() - 26 * 3600 * 1000).toISOString(), // вчера
    topics: ['типографика', 'книги'],
    readingTimeMin: 4,
    score: 0.52,
  },
  {
    id: '5',
    sourceId: 's5',
    sourceName: 'BBC News',
    title: 'Central banks signal cautious approach to rate cuts',
    snippet:
      'ECB and Fed officials struck similar notes this week, suggesting that disinflation progress has stalled in the services sector.',
    url: 'https://bbc.com/',
    publishedAt: new Date(Date.now() - 12 * 3600 * 1000).toISOString(),
    topics: ['экономика', 'политика'],
    readingTimeMin: 5,
    score: 0.38,
  },
  {
    id: '6',
    sourceId: 's6',
    sourceName: 'arXiv cs.LG',
    title: 'Sparse Mixture of Experts for Long-Context Reasoning',
    snippet:
      'We propose a routing strategy that activates a tiny fraction of experts per token while preserving downstream task quality across a 32K context.',
    url: 'https://arxiv.org/',
    publishedAt: new Date(Date.now() - 1 * 3600 * 1000).toISOString(),
    topics: ['машинное обучение', 'архитектура'],
    readingTimeMin: 22,
    score: 0.81,
  },
];

export default function FeedPage() {
  // Локальное состояние ленты — пока моки, потом будет ответ API.
  const [feed, setFeed] = useState<FeedItem[]>(
    // Сортируем по score (убывание) — самое релевантное наверху.
    [...MOCK_FEED].sort((a, b) => b.score - a.score)
  );

  /**
   * Обработка клика по карточке.
   * Сейчас просто залогируем — позже здесь будет POST /api/events
   * с типом 'click', и веса источника/тем обновятся на бэке.
   */
  const handleCardClick = (item: FeedItem) => {
    console.log('[FeedPage] click:', item.id, item.title);
    // TODO: api('/events', { method: 'POST', body: { articleId: item.id, kind: 'click' } });
  };

  /**
   * Обработка «сохранить на потом».
   * Аналогично — позже пойдёт в /api/events с типом 'save'.
   */
  const handleSave = (item: FeedItem) => {
    console.log('[FeedPage] save:', item.id, item.title);
    // TODO: api('/events', { method: 'POST', body: { articleId: item.id, kind: 'save' } });
  };

  return (
    <div className={styles.page}>
      {/* Шапка экрана: заголовок + подзаголовок с количеством. */}
      <header className={styles.header}>
        <h1 className={styles.title}>Лента</h1>
        <p className={styles.subtitle}>
          {feed.length} материалов, отсортированы по релевантности
        </p>
      </header>

      {/* Сам список карточек. */}
      <div className={styles.list}>
        {feed.map((item) => (
          <FeedCard
            key={item.id}
            item={item}
            onClick={handleCardClick}
            onSave={handleSave}
          />
        ))}
      </div>
    </div>
  );
}
