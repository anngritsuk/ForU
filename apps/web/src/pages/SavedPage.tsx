// =====================================================================
// SavedPage — экран «Сохранённое» (закладки «прочитать позже»).
//
// Логика проста: GET /saved → массив FeedItem'ов с серверным порядком
// (свежее сверху, по savedAt — см. routes/saved.ts). На каждой карточке
// кнопка справа — «убрать»: DELETE /saved/:id, элемент уходит из списка.
//
// Намеренные отличия от FeedPage:
//   - НЕТ score-сортировки. Закладки — это явный выбор пользователя,
//     порядок «свежие сохранения сверху» интуитивнее.
//   - Клик по карточке всё равно генерирует событие 'click': если человек
//     открывает закладку — это нормальный поведенческий сигнал, такой же
//     как клик из ленты. Веса источника и тем плюсуются на +0.05.
//   - Кнопка справа в карточке делает DELETE: оптимистично убираем
//     элемент из состояния, а параллельно идёт запрос. На ошибке откат.
//
// Reading pane:
//   - Открывается так же, как в FeedPage: клик по карточке → split-view.
//   - Внутри панели isSaved=true всегда (мы же на /saved), кнопка
//     «Сохранено» при клике убирает закладку — те же DELETE-семантики,
//     что и × в карточке.
//
// Состояния: loading / error / empty / ready — те же, что в FeedPage.
// =====================================================================

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import FeedCard from '../components/FeedCard/FeedCard';
import ReadingPane from '../components/ReadingPane/ReadingPane';
import ArchiveAllModal from '../components/ArchiveAllModal/ArchiveAllModal';
import { api } from '../api/client';
import type { FeedItem } from '../types';
import { useT } from '../i18n';
import styles from './FeedPage.module.css';
import savedStyles from './SavedPage.module.css';

export default function SavedPage() {
  const { t } = useT();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openItem, setOpenItem] = useState<FeedItem | null>(null);
  // Модалка «Архивировать всё» — массовое DELETE /saved.
  // Подтверждение нужно: пользователь может одним кликом сжечь
  // месяцы накопленных закладок, поэтому без явного «да-да» обходиться нельзя.
  const [archiveOpen, setArchiveOpen] = useState(false);

  const loadSaved = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<FeedItem[]>('/saved');
      setItems(data);
    } catch (e) {
      console.error('[SavedPage] load failed:', e);
      setError(t('common.networkError'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  /**
   * Клик по карточке закладки. Открывает её в Reading pane (без перехода
   * на сторонний сайт). Параллельно шлём событие 'click' — закладка
   * остаётся в списке, открытие не считается «прочитано до конца».
   */
  const handleCardClick = (item: FeedItem) => {
    setOpenItem(item);
    api('/events', {
      method: 'POST',
      body: { articleId: item.id, kind: 'click' },
    }).catch((e) => console.error('[SavedPage] event click failed:', e));
  };

  /**
   * Убрать из закладок. Оптимистично удаляем элемент из стейта,
   * затем шлём DELETE. На ошибке — возвращаем элемент обратно
   * и показываем сообщение в верхнем блоке ошибки.
   *
   * Если убираем именно ту статью, что сейчас открыта в панели —
   * закрываем панель: оставлять «осиротевший» reader странно.
   */
  const handleRemove = (item: FeedItem) => {
    const prev = items;
    setItems((curr) => curr.filter((x) => x.id !== item.id));
    if (openItem?.id === item.id) {
      setOpenItem(null);
    }
    api(`/saved/${item.id}`, { method: 'DELETE' }).catch((e) => {
      console.error('[SavedPage] remove failed:', e);
      setItems(prev);
      setError(t('saved.removeError'));
    });
  };

  const splitView = openItem !== null;

  return (
    <div className={`${styles.page} ${splitView ? styles.pageSplit : ''}`}>
      <div className={styles.listColumn}>
        <header className={styles.header}>
          <div className={savedStyles.headerRow}>
            <div>
              <h1 className={styles.title}>{t('saved.title')}</h1>
              <p className={styles.subtitle}>
                {loading
                  ? t('common.loading')
                  : error
                    ? t('common.error')
                    : items.length === 0
                      ? t('saved.empty.body')
                      : `${items.length} · ${t('saved.subtitle')}`}
              </p>
            </div>
            {/* Кнопка появляется только при наличии закладок — пустую
                страницу нечем «архивировать», и кнопка-призрак сбивала бы. */}
            {items.length > 0 && !loading && !error && (
              <button
                type="button"
                className={savedStyles.archiveAllBtn}
                onClick={() => setArchiveOpen(true)}
                title={t('saved.archiveAll')}
              >
                {t('saved.archiveAll')}
              </button>
            )}
          </div>
        </header>

        {/* Состояние ошибки — общее с FeedPage по стилю. */}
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
              onClick={() => void loadSaved()}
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

        {/* Пустое состояние — пользователь пока ничего не сохранил. */}
        {!loading && !error && items.length === 0 && (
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
            <p style={{ marginBottom: 8 }}>{t('saved.empty.body')}</p>
            <Link
              to="/"
              style={{
                color: 'var(--ember-500)',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              {t('saved.empty.cta')} →
            </Link>
          </div>
        )}

        {/* Список карточек закладок. */}
        {!error && items.length > 0 && (
          <div className={styles.list}>
            {items.map((item) => (
              <FeedCard
                key={item.id}
                item={item}
                onClick={handleCardClick}
                onSave={handleRemove}
                actionIcon="×"
                actionLabel={t('card.removeFromSaved')}
                openExternal={false}
                active={openItem?.id === item.id}
              />
            ))}
          </div>
        )}
      </div>

      {/* Reading pane: для SavedPage всё, что здесь открыто — уже сохранено,
          поэтому isSaved=true, и кнопка «Сохранено» работает как «убрать». */}
      {openItem && (
        <div className={styles.paneColumn}>
          <ReadingPane
            item={openItem}
            isSaved={true}
            onClose={() => setOpenItem(null)}
            onToggleSave={() => handleRemove(openItem)}
          />
        </div>
      )}

      <ArchiveAllModal
        open={archiveOpen}
        count={items.length}
        onClose={() => setArchiveOpen(false)}
        onSuccess={() => {
          // Сервер уже удалил всё. Чистим локальный стейт и закрываем
          // Reading pane, если в нём была открыта одна из удалённых статей
          // (а это любая, поскольку всё ушло).
          setItems([]);
          setOpenItem(null);
          setArchiveOpen(false);
        }}
      />
    </div>
  );
}
