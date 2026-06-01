// =====================================================================
// NotificationsBell — иконка-колокольчик в Sidebar.
//
// Зачем:
//   Канал доставки «в приложении» (см. ProfilePage таб «Уведомления»,
//   CLAUDE.md 6.8) требует UI, где пользователь увидит сгенерированные
//   уведомления — daily summary, weekly digest, source-error, weight-change.
//
// Поведение:
//   - Бэйдж с числом непрочитанных (скрыт при 0). Обновляется при
//     открытии/закрытии панели и каждые 60 сек поллингом.
//   - Клик по иконке открывает dropdown 360 px справа от bell.
//   - В dropdown — список последних 30 уведомлений по createdAt:-1.
//     Каждое: иконка типа, заголовок, тело, относительное время, dot
//     «непрочитано».
//   - Клик по уведомлению — `POST /notifications/:id/read` + переход
//     по link (если есть). Лента + sources — пока без deep-link, так
//     что просто markRead.
//   - «Прочитать всё» в шапке dropdown.
//   - Outside click и ESC закрывают.
//
// Иконка — inline SVG Lucide (правило дизайн-системы: «иконки только
// Lucide», без unicode-глифов и без npm-зависимости `lucide-react`).
// =====================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useT, formatRelativeTime } from '../../i18n';
import styles from './NotificationsBell.module.css';

type NotificationKind =
  | 'daily-summary'
  | 'weekly-digest'
  | 'source-error'
  | 'weight-change';

interface NotificationPayload {
  articles?: Array<{ id: string; title: string; sourceName: string; url: string }>;
  sourceId?: string;
  sourceName?: string;
  topic?: string;
  delta?: number;
  weight?: number;
}

interface NotificationItem {
  _id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  payload?: NotificationPayload;
  read: boolean;
  createdAt: string;
}

/** Опрос непрочитанных раз в минуту — баланс «свежо vs не спамим бэк». */
const UNREAD_POLL_MS = 60_000;

/** Отдельная иконка для каждого типа — UI-различимость на глаз. */
function kindIcon(kind: NotificationKind): string {
  switch (kind) {
    case 'daily-summary':
      return '◔';
    case 'weekly-digest':
      return '◕';
    case 'source-error':
      return '⚠';
    case 'weight-change':
      return '◐';
  }
}

// formatRelativeTime теперь в i18n/relativeTime.ts — общий хелпер.

export default function NotificationsBell() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  // Полное обновление при открытии: достаём список + считаем непрочитанные.
  // Иначе при первом клике пользователь видел бы «Загружаем…», что для
  // одиночного действия не критично, но тянуть лишние полсекунды зря.
  const loadList = useCallback(async () => {
    try {
      const list = await api<NotificationItem[]>('/notifications?limit=30');
      setItems(list);
    } catch (err) {
      console.error('[NotificationsBell] list failed:', err);
      setItems([]);
    }
  }, []);

  const loadUnreadCount = useCallback(async () => {
    try {
      const { count } = await api<{ count: number }>('/notifications/unread-count');
      setUnreadCount(count);
    } catch (err) {
      console.error('[NotificationsBell] unread-count failed:', err);
    }
  }, []);

  // Первоначальный счётчик + поллинг.
  useEffect(() => {
    loadUnreadCount();
    const id = setInterval(loadUnreadCount, UNREAD_POLL_MS);
    return () => clearInterval(id);
  }, [loadUnreadCount]);

  // Открытие — лениво грузим список (если ещё не было).
  useEffect(() => {
    if (open && items === null) {
      loadList();
    }
  }, [open, items, loadList]);

  // Outside click + ESC.
  useEffect(() => {
    if (!open) return;
    function onMouseDown(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function handleMarkRead(id: string) {
    // Оптимистично помечаем как прочитанное.
    setItems((prev) =>
      prev ? prev.map((n) => (n._id === id ? { ...n, read: true } : n)) : prev
    );
    setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await api(`/notifications/${id}/read`, { method: 'POST' });
    } catch (err) {
      console.error('[NotificationsBell] mark read failed:', err);
      // Откат не делаем — UX «было — стало прочитано» важнее точности счётчика.
      // На следующем поллинге unread-count выровняется.
    }
  }

  async function handleReadAll() {
    if (!items) return;
    const wasUnread = items.filter((n) => !n.read).length;
    setItems((prev) => (prev ? prev.map((n) => ({ ...n, read: true })) : prev));
    setUnreadCount(0);
    try {
      await api('/notifications/read-all', { method: 'POST' });
    } catch (err) {
      console.error('[NotificationsBell] read-all failed:', err);
      // Откатывать N документов локально — не стоит. На следующем поллинге
      // сервер сам вернёт корректное число.
      setUnreadCount(wasUnread);
    }
  }

  return (
    <div ref={containerRef} className={styles.container}>
      <button
        type="button"
        className={styles.button}
        onClick={() => setOpen((o) => !o)}
        aria-label={t('bell.title')}
        aria-haspopup="true"
        aria-expanded={open}
        title={t('bell.title')}
      >
        {/* Lucide bell, 18×18, 1.5px stroke. */}
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unreadCount > 0 && (
          <span className={styles.badge}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className={styles.panel} role="dialog" aria-label={t('bell.title')}>
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>{t('bell.title')}</span>
            {items && items.some((n) => !n.read) && (
              <button
                type="button"
                className={styles.markAllBtn}
                onClick={handleReadAll}
              >
                {t('bell.markAllRead')}
              </button>
            )}
          </div>

          <div className={styles.list}>
            {items === null && (
              <div className={styles.placeholder}>{t('common.loading')}</div>
            )}
            {items !== null && items.length === 0 && (
              <div className={styles.placeholder}>{t('bell.empty')}</div>
            )}
            {items !== null &&
              items.map((n) => (
                <button
                  key={n._id}
                  type="button"
                  className={`${styles.item} ${n.read ? '' : styles.itemUnread}`}
                  onClick={() => handleMarkRead(n._id)}
                >
                  <span className={styles.itemIcon} aria-hidden>
                    {kindIcon(n.kind)}
                  </span>
                  <div className={styles.itemBody}>
                    {/*
                      n.title и n.body генерирует бэк — они приходят на языке,
                      на котором сервер их создал (RU по умолчанию). Это
                      нормально: фронтовый словарь покрывает UI-обвязку, а
                      контент уведомлений — отдельная история (нужно
                      перевести генераторы в services/notifications.ts;
                      пока оставляем как есть, чтобы не плодить смешанный
                      bilingual текст).
                    */}
                    <div className={styles.itemTitle}>{n.title}</div>
                    <div className={styles.itemText}>{n.body}</div>
                    <div className={styles.itemMeta}>
                      {formatRelativeTime(n.createdAt, t)}
                    </div>
                  </div>
                  {!n.read && <span className={styles.unreadDot} aria-hidden />}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
