// =====================================================================
// FeedPage — главный экран приложения, лента статей.
//
// Загружает ленту из API: GET /feed (ранжированные по score статьи всех
// активных источников пользователя). Каждый клик/сохранение отправляет
// событие в POST /events — это «питает» поведенческую модель:
// после события веса источника и тем обновляются на бэке, а следующий
// запрос ленты вернёт другой порядок карточек.
//
// Раскладка:
//   - Когда ни одна статья не открыта — список занимает всю ширину
//     (max-width 880px, центрирован).
//   - Когда статья выбрана — split-view: слева узкая колонка списка
//     (440px), справа Reading pane. Внутри ReadingPane живёт контент
//     статьи (полный HTML, извлечённый trafilatura).
//
// Состояния экрана:
//   loading → показываем мягкий placeholder вместо списка
//   error   → показываем сообщение и кнопку «Повторить»
//   empty   → подсказку с переходом к /sources (нет источников/статей)
//   ready   → отрисовываем список FeedCard, отсортированный по score
// =====================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import FeedCard from '../components/FeedCard/FeedCard';
import ReadingPane from '../components/ReadingPane/ReadingPane';
import { api } from '../api/client';
import type { FeedItem } from '../types';
import { useT } from '../i18n';
import styles from './FeedPage.module.css';

/** Сколько статей запросить за раз — совпадает с дефолтом сервера. */
const FEED_LIMIT = 50;

/** Ответ GET /feed с курсорной пагинацией (см. apps/api/src/routes/feed.ts). */
interface FeedResponse {
  items: FeedItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export default function FeedPage() {
  const { t } = useT();
  // Текущее состояние ленты. Сортировка по score сделана на бэке внутри
  // каждой страницы. При infinite scroll новые батчи просто приклеиваются
  // в конец массива (каждый батч ранжирован внутри себя — см. комментарии
  // в feed.ts о компромиссе с глобальной сортировкой).
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Пагинация: курсор и флаг «есть ещё страницы».
  // cursor === null + hasMore === false ⇒ лента закончилась, показываем
  // финальный блок «Свежее появится позже».
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Открытая в Reading pane статья. null → split-view не активен,
  // лента занимает всю ширину.
  const [openItem, setOpenItem] = useState<FeedItem | null>(null);

  // Локальный набор id «сохранённых» статей — оптимистическое состояние
  // для тогглинга кнопки save/saved в Reading pane. Загружается одним
  // запросом параллельно с лентой, чтобы при открытии панели сразу
  // знать, надо ли подсветить «Сохранено».
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());

  // Ref на sentinel-элемент внизу списка. IntersectionObserver следит
  // за ним: когда он попадает в viewport — пора грузить следующую страницу.
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Защита от гонок: если пользователь быстро скроллит, IntersectionObserver
  // может выстрелить раньше, чем предыдущий запрос вернётся. Используем ref
  // (а не state), чтобы значение читалось синхронно — setState батчит
  // обновления и оставляет окно для двойного запроса.
  const loadingMoreRef = useRef(false);

  /**
   * Первая загрузка ленты + списка id сохранённых.
   * Дёргается при монтировании и при кнопке «Повторить».
   */
  const loadFeed = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [feedResp, saved] = await Promise.all([
        api<FeedResponse>(`/feed?limit=${FEED_LIMIT}`),
        // savedAt сюда не нужен — нужны только id для подсветки в Reading pane.
        // Используем тот же роут GET /saved, что и SavedPage.
        api<FeedItem[]>('/saved').catch(() => [] as FeedItem[]),
      ]);
      setFeed(feedResp.items);
      setCursor(feedResp.nextCursor);
      setHasMore(feedResp.hasMore);
      setSavedIds(new Set(saved.map((s) => s.id)));
    } catch (e) {
      // Ошибка может быть сетевой или серверной — для пользователя
      // разделение не важно, показываем общий текст и логируем детали.
      console.error('[FeedPage] load failed:', e);
      setError(t('feed.error'));
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Подгрузка следующей страницы. Триггерится IntersectionObserver'ом
   * на sentinel'е.
   *
   * Защита от двойного вызова — через loadingMoreRef (синхронный),
   * а не loadingMore state (асинхронный из-за батчинга React).
   */
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    if (!hasMore || !cursor) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const url = `/feed?limit=${FEED_LIMIT}&before=${encodeURIComponent(cursor)}`;
      const resp = await api<FeedResponse>(url);
      // Дедупликация на всякий случай: если бэк по какой-то причине
      // вернул статью, уже бывшую в feed (race с cron'ом, например),
      // не плодим дубль React-ключей.
      setFeed((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const fresh = resp.items.filter((i) => !seen.has(i.id));
        return [...prev, ...fresh];
      });
      setCursor(resp.nextCursor);
      setHasMore(resp.hasMore);
    } catch (e) {
      console.error('[FeedPage] loadMore failed:', e);
      // Не показываем глобальную ошибку — это «вспомогательная» загрузка,
      // пользователь не должен ради неё видеть полный экран ошибки.
      // hasMore оставляем как есть: следующий триггер observer'а попробует
      // снова. Если 4xx — бэк просто отдаст пустую страницу, и hasMore
      // обновится на false естественным путём.
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, hasMore]);

  // Первая загрузка — при монтировании.
  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  // IntersectionObserver на sentinel. Перерегистрируется при изменении
  // loadMore (а оно меняется при смене cursor/hasMore), чтобы observer
  // всегда указывал на актуальный колбэк.
  //
  // root: null — viewport. Можно было бы привязаться к .listColumn
  // (он скроллится внутри в split-view), но IntersectionObserver с
  // root=null корректно работает и для вложенных scroll-контейнеров,
  // если sentinel физически попадает в видимую область viewport'а.
  // rootMargin: '400px' — начинаем грузить, когда sentinel ещё за 400px
  // ниже viewport'а. Так подгрузка ощущается мгновенной, и пользователь
  // не видит «дна» ленты.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    if (!hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void loadMore();
          }
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore, hasMore]);

  /**
   * Клик по карточке — открывает её в Reading pane и шлёт событие 'click'.
   * Ответ события содержит обновлённый вес источника, но для UI он сейчас
   * не нужен — порядок обновится при следующем заходе на ленту.
   *
   * Ошибки события глушим: контент Reading pane всё равно загрузится,
   * портить UX из-за упавшего тика поведения смысла нет.
   */
  const handleCardClick = (item: FeedItem) => {
    setOpenItem(item);
    api('/events', {
      method: 'POST',
      body: { articleId: item.id, kind: 'click' },
    }).catch((e) => console.error('[FeedPage] event click failed:', e));
  };

  /**
   * Сохранение «на потом» по клику на ⊕ в карточке. На бэке
   * POST /saved/:articleId одновременно создаёт закладку (SavedArticle)
   * и эмитит Event { kind: 'save' }, который обновляет веса источника и
   * тем (+0.10 по EVENT_DELTA).
   *
   * Эндпоинт идемпотентен: повторный клик не приводит к двойному сигналу
   * в модели интересов и не плодит дубль в SavedArticle.
   *
   * Оптимистично добавляем id в savedIds, чтобы Reading pane (если он
   * открыт по этой статье) сразу отрисовал «Сохранено».
   */
  const handleSave = (item: FeedItem) => {
    setSavedIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
    api(`/saved/${item.id}`, {
      method: 'POST',
    }).catch((e) => {
      console.error('[FeedPage] save failed:', e);
      // Откатываем оптимистичное состояние.
      setSavedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    });
  };

  /**
   * Скрыть карточку — кнопка eye-off в FeedCard.
   *
   * Поведение:
   *   1. Оптимистично убираем статью из локального feed, чтобы пользователь
   *      сразу увидел эффект (иначе «скрыл, но всё ещё висит» — UX-баг).
   *   2. Если эта статья сейчас открыта в Reading pane — закрываем панель,
   *      чтобы не оставлять «осиротевшего» reader'а.
   *   3. POST /events { articleId, kind: 'hide' }. На бэке это:
   *        - Создаёт Event { kind: 'hide' } для аналитики и истории.
   *        - Понижает Source.weight на 0.10 (EVENT_DELTA.hide = -0.10).
   *        - В auto-режиме — понижает веса тем этой статьи на 0.10.
   *      Следующий запрос /feed вернёт другой порядок: материалы из этого
   *      источника и по этим темам будут ранжированы ниже.
   *   4. На ошибке откатываем: возвращаем статью в feed.
   *
   * NB: на этой версии hide — это СИГНАЛ, не «жёсткий бан». Если через
   * /feed придёт та же статья снова (например, при рефреше), она появится.
   * Жёсткое скрытие конкретной статьи — отдельная задача (потребует
   * коллекции HiddenArticle или поля User.hiddenArticleIds).
   */
  const handleHide = (item: FeedItem) => {
    const prevFeed = feed;
    setFeed((current) => current.filter((f) => f.id !== item.id));
    if (openItem?.id === item.id) {
      setOpenItem(null);
    }
    api('/events', {
      method: 'POST',
      body: { articleId: item.id, kind: 'hide' },
    }).catch((e) => {
      console.error('[FeedPage] hide failed:', e);
      // Откат: возвращаем feed как был. openItem не восстанавливаем
      // (если пользователь успел продолжить взаимодействие — не путаем его).
      setFeed(prevFeed);
    });
  };

  /**
   * Тоггл «Сохранено» из Reading pane. Снимать с сохранённого с этой
   * кнопки тоже можно: иначе пользователю пришлось бы переходить на
   * /saved только ради unsave, что неудобно для read-and-decide флоу.
   */
  const handleToggleSaveInPane = (item: FeedItem) => {
    const isCurrentlySaved = savedIds.has(item.id);
    if (isCurrentlySaved) {
      // Unsave: оптимистично снимаем, на ошибке восстанавливаем.
      setSavedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      api(`/saved/${item.id}`, { method: 'DELETE' }).catch((e) => {
        console.error('[FeedPage] unsave failed:', e);
        setSavedIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
      });
    } else {
      // Save: переиспользуем уже существующий обработчик.
      handleSave(item);
    }
  };

  // Признак split-view: открыта ли статья в Reading pane.
  // Используем для смены раскладки страницы (CSS-grid на 2 колонки).
  const splitView = openItem !== null;

  return (
    <div className={`${styles.page} ${splitView ? styles.pageSplit : ''}`}>
      <div className={styles.listColumn}>
        {/* Шапка экрана: заголовок + подзаголовок с количеством. */}
        <header className={styles.header}>
          <h1 className={styles.title}>{t('feed.title')}</h1>
          <p className={styles.subtitle}>
            {loading
              ? t('feed.loading')
              : error
                ? t('feed.error')
                : feed.length === 0
                  ? t('common.empty')
                  : `${feed.length} · ${t('feed.score')}`}
          </p>
        </header>

        {/* Состояние ошибки — простой блок с действием «повторить». */}
        {error && !loading && (
          <div
            style={{
              padding: 16,
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              background: 'var(--bg-surface)',
              color: 'var(--ink-1)',
              fontSize: 13,
            }}
          >
            <div style={{ marginBottom: 8 }}>{error}</div>
            <button
              type="button"
              onClick={() => void loadFeed()}
              style={{
                fontFamily: 'var(--font-body)',
                fontSize: 12,
                fontWeight: 600,
                padding: '6px 12px',
                borderRadius: 6,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface)',
                color: 'var(--ink-0)',
                cursor: 'pointer',
              }}
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {/* Пустое состояние — у пользователя нет источников или статей. */}
        {!loading && !error && feed.length === 0 && (
          <div
            style={{
              padding: 24,
              border: '1px dashed var(--border-default)',
              borderRadius: 10,
              background: 'var(--bg-surface)',
              color: 'var(--ink-2)',
              fontSize: 13,
              textAlign: 'center',
            }}
          >
            <p style={{ marginBottom: 8 }}>{t('feed.empty.body')}</p>
            <Link
              to="/sources"
              style={{
                color: 'var(--ember-500)',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              {t('feed.empty.cta')} →
            </Link>
          </div>
        )}

        {/* Сам список карточек. */}
        {!error && feed.length > 0 && (
          <div className={styles.list}>
            {feed.map((item) => (
              <FeedCard
                key={item.id}
                item={item}
                onClick={handleCardClick}
                onSave={handleSave}
                onHide={handleHide}
                openExternal={false}
                active={openItem?.id === item.id}
              />
            ))}

            {/* Индикатор подгрузки следующей страницы. Видим только когда
                реально идёт запрос — между запросами место занимает
                sentinel (невидимый) или блок «лента закончилась». */}
            {loadingMore && (
              <div className={styles.loadingMore}>{t('common.loading')}</div>
            )}

            {/* Sentinel для IntersectionObserver. Рендерим только пока
                есть что грузить — иначе observer бессмысленно дёргается
                при каждом ресайзе viewport'а. */}
            {hasMore && !loadingMore && (
              <div ref={sentinelRef} className={styles.sentinel} aria-hidden />
            )}

            {/* Финальный блок: лента закончилась. Показываем только когда
                реально дошли до конца архива (а не во время первой
                загрузки или ошибки). Свежие материалы появятся через час
                по cron'у; кнопка «Обновить» дёргает loadFeed заново. */}
            {!hasMore && !loading && (
              <div className={styles.endOfFeed}>
                <p className={styles.endOfFeedTitle}>{t('common.empty')}</p>
                <p className={styles.endOfFeedBody}>{t('feed.empty.body')}</p>
                <button
                  type="button"
                  className={styles.endOfFeedButton}
                  onClick={() => void loadFeed()}
                >
                  {t('feed.refresh')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Reading pane — справа в split-view, занимает оставшееся место. */}
      {openItem && (
        <div className={styles.paneColumn}>
          <ReadingPane
            item={openItem}
            isSaved={savedIds.has(openItem.id)}
            onClose={() => setOpenItem(null)}
            onToggleSave={() => handleToggleSaveInPane(openItem)}
          />
        </div>
      )}
    </div>
  );
}
