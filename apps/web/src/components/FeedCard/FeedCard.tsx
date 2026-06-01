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
import { useT, formatRelativeTime } from '../../i18n';
import styles from './FeedCard.module.css';

interface FeedCardProps {
  item: FeedItem;
  /** Колбэк на клик по карточке — нужен для отслеживания поведения. */
  onClick?: (item: FeedItem) => void;
  /** Колбэк на действие справа (по умолчанию — «сохранить»). */
  onSave?: (item: FeedItem) => void;
  /**
   * Колбэк на «Скрыть» — кнопка с иконкой eye-off рядом с «Сохранить».
   * Если не передан, кнопка не рендерится (на SavedPage она не нужна:
   * сохранённое — позитивный сигнал, скрывать его не имеет смысла).
   * POST /events { kind: 'hide' } обрабатывает родительский компонент.
   */
  onHide?: (item: FeedItem) => void;
  /**
   * Иконка кнопки действия. По умолчанию ⊕ (сохранить на потом).
   * SavedPage передаёт × — «убрать из сохранённого».
   * Если передать null — кнопка не рендерится (например, view-only режим).
   */
  actionIcon?: string | null;
  /** Подсказка/aria-label кнопки действия. */
  actionLabel?: string;
  /**
   * Открывать ли оригинал во внешней вкладке по клику на карточку.
   * По умолчанию `true` (старое поведение, чтобы ничего не сломать).
   * Reading pane — split-view — выставляет `false`: открытие идёт в
   * правую панель, без перехода на сторонний сайт.
   */
  openExternal?: boolean;
  /**
   * Подсветить карточку как «активную» (открыта в Reading pane).
   * Чисто визуально — ember-фон + бордюр.
   */
  active?: boolean;
}

/**
 * Inline-SVG иконки Lucide. Используем именно так (а не unicode), чтобы
 * не нарушать правило дизайн-системы «иконки только Lucide» и не тащить
 * зависимость на `lucide-react`. 1.5px stroke, currentColor — следуют
 * за цветом кнопки (в т.ч. при hover-эффекте). Размер 16×16 совпадает
 * с визуальным размером текстовых глифов ⊕ / × в существующей кнопке.
 */
function EyeOffIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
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

// formatRelativeTime теперь живёт в i18n/relativeTime.ts — общий хелпер.

export default function FeedCard({
  item,
  onClick,
  onSave,
  onHide,
  actionIcon = '⊕',
  actionLabel,
  openExternal = true,
  active = false,
}: FeedCardProps) {
  const { t } = useT();
  // actionLabel по умолчанию — «Сохранить на потом» из словаря. Делаем
  // именно так (а не в default-параметре), чтобы лейбл переключался при
  // смене языка без перемонтирования компонента.
  const resolvedActionLabel = actionLabel ?? t('card.save');
  /**
   * Обработчик клика по карточке. Всегда зовёт onClick (для
   * аналитики/Reading pane), а оригинал в новой вкладке открывает
   * только если openExternal=true. В split-view (Reading pane)
   * родитель ставит false: открытие идёт справа, без перехода на
   * сторонний сайт.
   */
  const handleClick = () => {
    onClick?.(item);
    if (openExternal) {
      window.open(item.url, '_blank', 'noopener,noreferrer');
    }
  };

  /** Обработчик клика по «сохранить» — событие save. */
  const handleSave = (e: React.MouseEvent) => {
    // Останавливаем всплытие, чтобы не сработал handleClick карточки.
    e.stopPropagation();
    onSave?.(item);
  };

  /**
   * Обработчик клика по «скрыть» — событие hide. Та же логика, что у
   * handleSave: не пропускаем всплытие, чтобы карточка не открылась
   * в Reading pane при нажатии на eye-off.
   */
  const handleHide = (e: React.MouseEvent) => {
    e.stopPropagation();
    onHide?.(item);
  };

  return (
    <article
      className={`${styles.card} ${active ? styles.cardActive : ''}`}
      onClick={handleClick}
    >
      {/* Ember-полоса слева — кодирует релевантность визуально. */}
      <div className={`${styles.heatEdge} ${heatEdgeClass(item.score)}`} />

      <div className={styles.body}>
        {/* Метаданные: источник · время чтения · когда опубликовано. */}
        <div className={styles.meta}>
          <span className={styles.source}>{item.sourceName}</span>
          {item.readingTimeMin && (
            <>
              <span className={styles.metaDot} />
              <span>{t('card.readTime', { n: item.readingTimeMin })}</span>
            </>
          )}
          <span className={styles.metaDot} />
          <span>{formatRelativeTime(item.publishedAt, t)}</span>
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

      {/*
        Кнопки действий справа. По умолчанию — «сохранить на потом» (⊕)
        + опционально «скрыть» (eye-off, если передан onHide).
        На SavedPage передаётся «убрать» (×) с другим лейблом, но макет
        остаётся тем же — чтобы не плодить дубль FeedCard.
        При actionIcon === null основная кнопка не рендерится.
      */}
      {(actionIcon !== null || onHide) && (
        <div className={styles.actions}>
          {actionIcon !== null && (
            <button
              className={styles.actionButton}
              onClick={handleSave}
              title={resolvedActionLabel}
              aria-label={resolvedActionLabel}
            >
              {actionIcon}
            </button>
          )}
          {onHide && (
            <button
              className={styles.actionButton}
              onClick={handleHide}
              title={t('card.hide')}
              aria-label={t('card.hide')}
            >
              <EyeOffIcon />
            </button>
          )}
        </div>
      )}
    </article>
  );
}
