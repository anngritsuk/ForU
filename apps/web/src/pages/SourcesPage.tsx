// =====================================================================
// SourcesPage — экран управления источниками.
//
// Полная реализация по макету preview/15-source-rows.html:
//   - Список строк с drag-handle, favicon, именем, URL, бейджем статуса
//   - Полоса веса (w-bar) справа — горячесть источника как у карточек ленты
//   - Кнопки «Обновить» и «Удалить» в каждой строке
//   - Форма добавления нового источника (inline, раскрывается по кнопке)
//   - Пустое состояние по макету preview/17-empty-state.html
//
// Источник данных: GET /sources, POST /sources, DELETE /sources/:id,
//   POST /sources/:id/refresh — все роуты уже реализованы в api/src/routes/sources.ts.
// =====================================================================

import { useState, useEffect } from 'react';
import { api } from '../api/client';
import styles from './SourcesPage.module.css';

// Тип источника в том виде, как его возвращает API.
// Mongo возвращает _id (не id), используем его напрямую.
interface SourceDoc {
  _id: string;
  name: string;
  url: string;
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram';
  /** Вес [0..1] — накапливается от взаимодействий пользователя. */
  weight: number;
  active: boolean;
  status: 'ok' | 'error' | 'pending';
  lastFetchedAt?: string;
}

// Цвета для иконок-заглушек источников. Подобраны из ink/tide/ember палитры,
// чтобы выглядеть органично с дизайн-системой.
const FAVICON_COLORS = [
  '#1F4C5C', // slate dark
  '#8B2E2E', // bordeaux — ember-400
  '#4F6B36', // moss
  '#6B4C5E', // muted plum
  '#4C6B8C', // steel
  '#7C5C3A', // tan
];

/** Детерминированный цвет иконки по имени источника (хэш → индекс). */
function faviconColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) & 0xffff;
  return FAVICON_COLORS[h % FAVICON_COLORS.length];
}

/** Первая буква названия как текст иконки. */
function faviconLetter(name: string): string {
  return (name.charAt(0) || '?').toUpperCase();
}

// ── Компонент строки источника ─────────────────────────────────────

interface SourceRowProps {
  source: SourceDoc;
  onDelete: (id: string) => void;
  onRefresh: (id: string) => void;
  isDeleting: boolean;
  isRefreshing: boolean;
}

function SourceRow({ source, onDelete, onRefresh, isDeleting, isRefreshing }: SourceRowProps) {
  // Цвет полосы веса:
  //   >= 0.7 → бордо (ember-400)  — источник активно читается
  //   >= 0.4 → светлый бордо (ember-200)
  //   <  0.4 → серый (ink-3)     — низкий интерес
  const wFillClass =
    source.weight >= 0.7 ? styles.wFillHot :
    source.weight >= 0.4 ? styles.wFillMid :
    styles.wFillCold;

  return (
    <div className={styles.row}>
      {/* Ручка перетаскивания — визуально, drag-and-drop после предзащиты. */}
      <span className={styles.handle} aria-hidden>⋮⋮</span>

      {/* Иконка-плашка с первой буквой названия. */}
      <div
        className={styles.favicon}
        style={{ background: faviconColor(source.name) }}
        aria-hidden
      >
        {faviconLetter(source.name)}
      </div>

      {/* Название + URL. */}
      <div className={styles.meta}>
        <div className={styles.srcName}>{source.name}</div>
        <div className={styles.srcUrl}>{source.url}</div>
      </div>

      {/* Статус + полоса веса. */}
      <div className={styles.stats}>
        <StatusBadge status={source.status} />
        <div className={styles.weightGroup}>
          <div className={styles.wBar}>
            <div
              className={`${styles.wFill} ${wFillClass}`}
              style={{ width: `${Math.round(source.weight * 100)}%` }}
            />
          </div>
          <span className={`${styles.wNum} ${source.weight < 0.4 ? styles.wNumDim : ''}`}>
            {source.weight.toFixed(1)}
          </span>
        </div>
      </div>

      {/* Действия: обновить и удалить. */}
      <div className={styles.rowActions}>
        <button
          className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
          onClick={() => onRefresh(source._id)}
          disabled={isRefreshing || isDeleting}
          title="Обновить статьи из этого источника"
        >
          {isRefreshing ? 'Загрузка...' : 'Обновить'}
        </button>
        <button
          className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`}
          onClick={() => onDelete(source._id)}
          disabled={isDeleting || isRefreshing}
          title="Удалить источник и все его статьи"
        >
          {isDeleting ? '...' : 'Удалить'}
        </button>
      </div>
    </div>
  );
}

// ── Бейдж статуса ──────────────────────────────────────────────────

function StatusBadge({ status }: { status: SourceDoc['status'] }) {
  if (status === 'ok') {
    return (
      <span className={`${styles.badge} ${styles.badgeOk}`}>
        <span className={styles.dot} />активен
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className={`${styles.badge} ${styles.badgeErr}`}>
        <span className={styles.dot} />ошибка
      </span>
    );
  }
  // pending
  return (
    <span className={`${styles.badge} ${styles.badgePending}`}>
      <span className={styles.dot} />обновляется
    </span>
  );
}

// ── Главный компонент ──────────────────────────────────────────────

export default function SourcesPage() {
  const [sources, setSources] = useState<SourceDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Форма добавления
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<'rss' | 'reddit' | 'mastodon'>('rss');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Состояния загрузки отдельных строк
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function loadSources() {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await api<SourceDoc[]>('/sources');
      setSources(data);
    } catch (err: any) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadSources(); }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      const created = await api<SourceDoc>('/sources', {
        method: 'POST',
        body: { name: name.trim(), url: url.trim(), kind },
      });
      // Добавляем новый источник в начало списка без перезагрузки.
      setSources(prev => [created, ...prev]);
      // Сбрасываем форму.
      setName('');
      setUrl('');
      setKind('rss');
      setFormOpen(false);
    } catch (err: any) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await api(`/sources/${id}`, { method: 'DELETE' });
      setSources(prev => prev.filter(s => s._id !== id));
    } catch (err: any) {
      // TODO: показать toast-уведомление. На предзащите — консоль.
      console.error('[SourcesPage] ошибка удаления:', err.message);
    } finally {
      setDeletingId(null);
    }
  }

  async function handleRefresh(id: string) {
    setRefreshingId(id);
    try {
      await api(`/sources/${id}/refresh`, { method: 'POST' });
    } catch (err: any) {
      console.error('[SourcesPage] ошибка обновления:', err.message);
    } finally {
      // Перезагружаем список — статус и lastFetchedAt могли обновиться.
      await loadSources();
      setRefreshingId(null);
    }
  }

  const subtitle = loading
    ? 'Загрузка...'
    : `${sources.length} ${pluralSources(sources.length)} подключено`;

  return (
    <div className={styles.page}>

      {/* ── Шапка ──────────────────────────────────────────────── */}
      <header className={styles.header}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Источники</h1>
            <p className={styles.subtitle}>{subtitle}</p>
          </div>
          <button
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => { setFormOpen(v => !v); setFormError(null); }}
          >
            {formOpen ? 'Отмена' : '+ Добавить источник'}
          </button>
        </div>

        {/* ── Форма добавления (раскрывается инлайн) ──────────── */}
        {formOpen && (
          <form className={styles.addForm} onSubmit={handleAdd}>
            <input
              className={styles.input}
              placeholder="Название, например «Habr · Лучшее»"
              value={name}
              onChange={e => setName(e.target.value)}
              required
              autoFocus
            />
            <input
              className={styles.input}
              placeholder="URL фида, например habr.com/ru/rss/best/"
              value={url}
              onChange={e => setUrl(e.target.value)}
              required
            />
            <div className={styles.formRow}>
              <select
                className={styles.select}
                value={kind}
                onChange={e => setKind(e.target.value as typeof kind)}
              >
                <option value="rss">RSS / Atom</option>
                <option value="reddit">Reddit</option>
                <option value="mastodon">Mastodon</option>
              </select>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={submitting}
              >
                {submitting ? 'Сохраняю...' : 'Сохранить'}
              </button>
            </div>
            {formError && <p className={styles.formError}>{formError}</p>}
          </form>
        )}
      </header>

      {/* ── Ошибка загрузки ────────────────────────────────────── */}
      {loadError && <p className={styles.pageError}>{loadError}</p>}

      {/* ── Пустое состояние ───────────────────────────────────── */}
      {!loading && sources.length === 0 && (
        <div className={styles.empty}>
          <div className={styles.emptyGlyph}>
            <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden>
              <rect x="4" y="6" width="24" height="20" rx="3"
                stroke="var(--bord-400)" strokeWidth="1.5" fill="none" />
              <path d="M10 12L22 12" stroke="var(--bord-300)"
                strokeWidth="1.5" strokeLinecap="round" />
              <path d="M10 17L18 17" stroke="var(--bord-200)"
                strokeWidth="1.5" strokeLinecap="round" />
              <path d="M24 20L28 24" stroke="var(--bord-400)"
                strokeWidth="1.5" strokeLinecap="round" />
              <circle cx="22" cy="19" r="4" stroke="var(--bord-400)"
                strokeWidth="1.5" fill="none" />
            </svg>
          </div>
          <div className={styles.emptyTitle}>Источники ещё не добавлены</div>
          <div className={styles.emptyMsg}>
            Добавьте RSS-фид, Reddit или Mastodon, и лента начнёт наполняться
            актуальными материалами.
          </div>
          <button
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => setFormOpen(true)}
          >
            Добавить первый источник
          </button>
        </div>
      )}

      {/* ── Список источников ──────────────────────────────────── */}
      {sources.length > 0 && (
        <div className={styles.list}>
          {sources.map(source => (
            <SourceRow
              key={source._id}
              source={source}
              onDelete={handleDelete}
              onRefresh={handleRefresh}
              isDeleting={deletingId === source._id}
              isRefreshing={refreshingId === source._id}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Склонение слова «источник» для подзаголовка.
function pluralSources(n: number): string {
  if (n % 10 === 1 && n % 100 !== 11) return 'источник';
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return 'источника';
  return 'источников';
}
