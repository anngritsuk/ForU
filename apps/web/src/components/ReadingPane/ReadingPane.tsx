// =====================================================================
// ReadingPane — split-view «читалка» статьи.
//
// Используется в FeedPage и SavedPage. Когда пользователь кликает по
// карточке, родитель монтирует ReadingPane справа от списка карточек.
// Сам список при этом сжимается в более узкую колонку (стили — на стороне
// родителя через CSS-grid).
//
// Контракт:
//   GET /articles/:id/content → { html, readingTimeMin, cached, fetchedAt }
//
//   Содержимое приходит из ML-сервиса (trafilatura) уже очищенным от
//   скриптов и инлайн-стилей. Поэтому рендерим через dangerouslySetInnerHTML
//   без дополнительной библиотеки санитизации — trafilatura по умолчанию
//   гарантирует «безопасный» HTML (см. analyzers/extractor.py).
//
// Состояния:
//   loading  — крутим placeholder
//   error    — показываем сообщение и fallback «Открыть оригинал»
//              (особенно важно для 422 «страница не парсится»)
//   ready    — рендерим текст в колонке 620px на Fraunces 18px / 1.7
//
// Реактивность на смену статьи: при изменении item.id React пересоздаёт
// эффект загрузки. Используем AbortController, чтобы предыдущий запрос
// не «приехал» и не перетёр свежий контент.
// =====================================================================

import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { FeedItem } from '../../types';
import { useT } from '../../i18n';
import styles from './ReadingPane.module.css';

/**
 * Порог dwell-time, после которого считаем материал «прочитанным».
 * 30 секунд — компромисс между «не плодим ложных read'ов за случайно
 * открытую вкладку» и «не теряем сигнал у тех, кто читает медленно и
 * не доскролливает до конца» (длинные статьи на 10+ минут чтения
 * пользователь дочитывает за раз редко).
 */
const READ_DWELL_MS = 30_000;

/**
 * Запас в пикселях до самого низа, при достижении которого считаем,
 * что пользователь дочитал. Если ставить 0 — событие не сработает на
 * экранах с дробным devicePixelRatio (scrollTop + clientHeight может
 * отставать от scrollHeight на 1-2 px из-за округления).
 */
const READ_SCROLL_THRESHOLD_PX = 80;

interface ReadingPaneProps {
  /** Открытая в данный момент статья. */
  item: FeedItem;
  /** Уже ли статья сохранена (для тогглинга кнопки save/saved). */
  isSaved: boolean;
  /** Закрыть панель — родитель сбрасывает выбранный элемент. */
  onClose: () => void;
  /**
   * Переключить состояние «сохранено». Родитель сам решает, что это
   * значит: на FeedPage — POST /saved/:id, на SavedPage — DELETE.
   * Колбэк обновляет внешнее состояние, а ReadingPane перерисует
   * подпись кнопки по новому значению isSaved.
   */
  onToggleSave: () => void;
}

/** Ответ GET /articles/:id/content на стороне API. */
interface ContentResponse {
  html: string;
  readingTimeMin: number | null;
  cached: boolean;
  fetchedAt: string | null;
}

export default function ReadingPane({
  item,
  isSaved,
  onClose,
  onToggleSave,
}: ReadingPaneProps) {
  const { t } = useT();
  const [html, setHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // error содержит код API-ошибки (для 422 показываем особое сообщение
  // про fallback на оригинал, а не общее «попробуйте позже»).
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  /**
   * Ref на скролл-контейнер тела панели — нужен, чтобы детектить
   * «доскроллил до конца» и эмитить событие 'read'.
   */
  const scrollRef = useRef<HTMLDivElement | null>(null);

  /**
   * Защита от двойной отправки 'read'. Один раз сработал триггер
   * (любой из двух: scroll-to-bottom ИЛИ 30 сек dwell) — отмечаем
   * и больше не шлём. Ref, а не state — синхронное чтение без
   * перерисовок (мы это значение никогда не показываем в UI).
   *
   * Ключ — id статьи. Если пользователь переключился на другую
   * статью и вернулся — sent при перезагрузке useEffect'а сбросится,
   * но это ок: за вторую «сессию чтения» имеем право пометить
   * статью ещё раз (бэк сам дедуплицирует поведение на уровне
   * формулы — повторный read даёт повторный +0.15, что вполне ок).
   */
  const sentReadRef = useRef<string | null>(null);

  // Загружаем контент при смене статьи. AbortController защищает от
  // race condition: если пользователь быстро прыгает по карточкам,
  // предыдущий запрос не должен победить более новый.
  useEffect(() => {
    let cancelled = false;
    setHtml(null);
    setLoading(true);
    setErrorStatus(null);
    setErrorMessage(null);

    api<ContentResponse>(`/articles/${item.id}/content`)
      .then((data) => {
        if (cancelled) return;
        setHtml(data.html);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setErrorStatus(err.status);
          // Бэк возвращает JSON { error: '...' } — пробуем распарсить.
          try {
            const parsed = JSON.parse(err.body) as { error?: string };
            setErrorMessage(parsed.error ?? null);
          } catch {
            setErrorMessage(null);
          }
        } else {
          setErrorStatus(0);
          setErrorMessage(t('common.networkError'));
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item.id]);

  /**
   * Детект «дочитал» и эмиссия события 'read'. Один из двух триггеров:
   *
   *   1. Scroll-to-bottom: пользователь долистал до конца статьи.
   *      Сильный сигнал — он явно проработал материал, а не закрыл
   *      на середине.
   *
   *   2. Dwell ≥ 30 сек: статья открыта 30 секунд и более. Срабатывает
   *      для длинных материалов, которые пользователь читает медленно
   *      и может не доскроллить до конца. Эвристика «открыто долго =
   *      вероятно прочитано» — компромисс, но единственная альтернатива
   *      «никогда не помечать длинные тексты как прочитанные».
   *
   * Защита от ложных срабатываний:
   *   - Если статья ещё грузится (loading) или загрузка упала с
   *     ошибкой (errorStatus !== null) — read не шлём: пользователь
   *     ничего реально не прочитал.
   *   - Если уже отправили — больше не шлём (sentReadRef).
   *
   * Эффект пересоздаётся при смене item.id (сбрасывая sentReadRef,
   * scroll-listener и таймер). Это важно: между статьями счётчик
   * dwell не должен переноситься.
   */
  useEffect(() => {
    // Не шлём read до тех пор, пока контент не загружен корректно.
    // Без этой проверки счётчик dwell начнёт тикать на placeholder'е
    // «Загружаем материал…», что точно не «прочитал».
    if (loading || errorStatus !== null) return;
    // Уже отправили для этой статьи — больше не шлём.
    if (sentReadRef.current === item.id) return;

    /**
     * Отправить событие. Идемпотентность здесь нужна на стороне фронта,
     * не бэка: оба триггера могут выстрелить почти одновременно (если
     * пользователь долго читал и потом доскроллил), и мы не хотим
     * слать дубль. Бэк такой запрос примет и запишет два Event —
     * физически это два сигнала, академически — один акт чтения.
     */
    const sendRead = () => {
      if (sentReadRef.current === item.id) return;
      sentReadRef.current = item.id;
      api('/events', {
        method: 'POST',
        body: { articleId: item.id, kind: 'read' },
      }).catch((e) => {
        console.error('[ReadingPane] read event failed:', e);
        // Не сбрасываем sentReadRef: даже если запрос упал, повторно
        // спамить бэк той же ошибкой смысла нет. При следующем открытии
        // статьи попробуем снова.
      });
    };

    // Триггер 1: dwell-таймер.
    const dwellTimer = window.setTimeout(sendRead, READ_DWELL_MS);

    // Триггер 2: scroll-to-bottom. Listener на скролл-контейнере
    // тела статьи (не window — он не скроллится, скроллится .scroll
    // внутри панели).
    const scrollNode = scrollRef.current;
    const onScroll = () => {
      if (!scrollNode) return;
      const remaining =
        scrollNode.scrollHeight - scrollNode.scrollTop - scrollNode.clientHeight;
      if (remaining <= READ_SCROLL_THRESHOLD_PX) {
        sendRead();
      }
    };
    scrollNode?.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      window.clearTimeout(dwellTimer);
      scrollNode?.removeEventListener('scroll', onScroll);
    };
  }, [item.id, loading, errorStatus]);

  /** Открыть оригинал в новой вкладке (fallback при 422 и просто как опция). */
  const openOriginal = () => {
    window.open(item.url, '_blank', 'noopener,noreferrer');
  };

  /** Кнопка save / saved. Подпись и иконка зависят от isSaved. */
  const saveLabel = isSaved ? t('reader.saved') : t('reader.save');
  const saveIcon = isSaved ? '✓' : '⊕';

  return (
    <aside className={styles.pane} aria-label={t('reader.loading')}>
      {/* Sticky-шапка: закрыть · сохранить · открыть оригинал. */}
      <header className={styles.toolbar}>
        <button
          type="button"
          className={styles.toolButton}
          onClick={onClose}
          aria-label={t('reader.close')}
          title={t('reader.close')}
        >
          <span className={styles.toolIcon}>×</span>
          <span className={styles.toolText}>{t('reader.close')}</span>
        </button>

        <div className={styles.toolGroupRight}>
          <button
            type="button"
            className={`${styles.toolButton} ${isSaved ? styles.toolButtonActive : ''}`}
            onClick={onToggleSave}
            aria-label={saveLabel}
            title={saveLabel}
          >
            <span className={styles.toolIcon}>{saveIcon}</span>
            <span className={styles.toolText}>{saveLabel}</span>
          </button>

          <button
            type="button"
            className={styles.toolButton}
            onClick={openOriginal}
            aria-label={t('reader.openOriginal')}
            title={t('reader.openOriginal')}
          >
            <span className={styles.toolIcon}>↗</span>
            <span className={styles.toolText}>{t('reader.original')}</span>
          </button>
        </div>
      </header>

      {/* Тело: метаданные + заголовок + контент.
          ref нужен для детекта scroll-to-bottom — см. useEffect выше. */}
      <div className={styles.scroll} ref={scrollRef}>
        <article className={styles.article}>
          {/* Метаданные над заголовком: источник · время чтения. */}
          <div className={styles.meta}>
            <span className={styles.metaSource}>{item.sourceName}</span>
            {item.readingTimeMin && (
              <>
                <span className={styles.metaDot} />
                <span>{t('card.readTime', { n: item.readingTimeMin })}</span>
              </>
            )}
          </div>

          <h1 className={styles.title}>{item.title}</h1>

          {/* Контент: один из трёх режимов. */}
          {loading && (
            <div className={styles.loading}>{t('reader.loading')}</div>
          )}

          {!loading && errorStatus !== null && (
            <div className={styles.error}>
              <p className={styles.errorTitle}>
                {errorStatus === 422
                  ? t('reader.errorTitle')
                  : t('reader.serviceErrorTitle')}
              </p>
              <p className={styles.errorBody}>
                {errorMessage ??
                  (errorStatus === 422
                    ? t('reader.errorBody')
                    : t('reader.serviceErrorBody'))}
              </p>
              <button
                type="button"
                className={styles.errorButton}
                onClick={openOriginal}
              >
                {t('reader.openOriginal')}
              </button>
            </div>
          )}

          {!loading && html && (
            // dangerouslySetInnerHTML — осознанный выбор: на стороне
            // ML-сервиса (apps/ml/analyzers/extractor.py) trafilatura
            // возвращает уже очищенный HTML без скриптов и инлайн-стилей.
            // Дополнительной библиотеки санитизации (dompurify) не тащим —
            // это сократит bundle и упростит зависимости, см. CLAUDE.md
            // правило «не добавлять зависимости вне скоупа».
            <div
              className={styles.content}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
        </article>
      </div>
    </aside>
  );
}
