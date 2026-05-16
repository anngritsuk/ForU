// =====================================================================
// FeedCard — карточка одной статьи в ленте.
//
// Точная реализация макета /preview/13-feed-card.html:
//   - Слева: ember-полоса «температуры» (heat-edge), толщина 3px
//   - В центре: метаданные, заголовок (Fraunces), сниппет, теги
//   - Справа: кнопки действий (открыть в новой вкладке, сохранить)
//
// «Температура» карточки определяется по score:
//   score >= 0.7 → горячая (ember-400) — основной приоритет
//   score >= 0.4 → средняя (ember-200)
//   score <  0.4 → холодная (heat-edge не рисуется или ink-3)
//
// Это и есть визуализация «weight motif» из README дизайн-системы.
// ====================================================================

import type { FeedItem } from '../../types';
import styles from './FeedCard.module.css';

interface FeedCardProps {
  item: FeedItem;
  /** Колбэк на клик по карточке — нужен для отслеживания поведения. */
  onClick?: (item: FeedItem) => void;
  /** Колбэк на сохранение в «Прочитать позже». */
  onSave?: (item: FeedItem) => void;
}

/**
 * Возвращает CSS-класс для heat-edge на основе score.
 * Логика та же, что в Sidebar для точек тем — чтобы быть консистентной.
 */
function heatEdgeClass(score: number): string {
  if (score >= 0.7) return styles.heatEdgeHot;
  if (score >= 0.4) return styles.heatEdgeMid;
  return styles.heatEdgeCold;
}

/**
 * Форматирует ISO-дату в «человекочитаемое» относительное время.
 * Примеры: «только что», «5 мин назад», «2 ч назад», «вчера», «3 дня назад».
 * Тон взят из README: «Russian-style relative time».
 */
function formatRelativeTime(iso: string): string {
  const now = Date.now();
  const then = new Date(iso).getTime();
  const diffSec = Math.floor((now - then) / 1000);

  if (diffSec < 60) return 'только что';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} мин назад`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} ч назад`;
  if (diffSec < 172800) return 'вчера';
  return `${Math.floor(diffSec / 86400)} дн назад`;
}

export default function FeedCard({ item, onClick, onSave }: FeedCardProps) {
  /** Обработчик клика по карточке — открывает оригинал + шлёт событие. */
  const handleClick = () => {
    onClick?.(item);
    // Открываем оригинальную статью в новой вкладке.
    window.open(item.url, '_blank', 'noopener,noreferrer');
  };

  /** Обработчик клика по «сохранить» — событие save. */
  const handleSave = (e: React.MouseEvent) => {
    // Останавливаем всплытие, чтобы не сработал handleClick карточки.
    e.stopPropagation();
    onSave?.(item);
  };

  return (
    <article className={styles.card} onClick={handleClick}>
      {/* Ember-полоса слева — кодирует релевантность визуально. */}
      <div className={`${styles.heatEdge} ${heatEdgeClass(item.score)}`} />

      <div className={styles.body}>
        {/* Метаданные: источник · время чтения · когда опубликовано. */}
        <div className={styles.meta}>
          <span className={styles.source}>{item.sourceName}</span>
          {item.readingTimeMin && (
            <>
              <span className={styles.metaDot} />
              <span>{item.readingTimeMin} мин чтения</span>
            </>
          )}
          <span className={styles.metaDot} />
          <span>{formatRelativeTime(item.publishedAt)}</span>
        </div>

        <h3 className={styles.title}>{item.title}</h3>
        <p className={styles.snippet}>{item.snippet}</p>

        {/* Теги темы. Первый тег подсвечен ember — это «доминирующая» тема. */}
        {item.topics.length > 0 && (
          <div className={styles.tags}>
            {item.topics.map((topic, idx) => (
              <span
                key={topic}
                className={`${styles.tag} ${idx === 0 ? styles.tagEmber : ''}`}
              >
                {topic}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className={styles.actions}>
        {/* Кнопка «сохранить на потом». На предзащите — просто икона. */}
        <button
          className={styles.actionButton}
          onClick={handleSave}
          title="Сохранить на потом"
          aria-label="Сохранить на потом"
        >
          ⊕
        </button>
      </div>
    </article>
  );
}
