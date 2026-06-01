// =====================================================================
// SourcesPage — экран управления источниками (v2).
//
// Расширение v1 по разделу 6.4 CLAUDE.md и десктоп-прототипу:
//   - Поиск по имени и URL (текстовое поле в шапке)
//   - Фильтры по категориям (Все / Технологии / Наука / Культура / Новости / Другое)
//   - Кнопка "Импорт OPML" в правом верхнем углу
//   - AddSourceModal с auto-discover RSS (новая кнопка "+ Добавить источник")
//   - Статус 'updating' — бейдж "обновляется" на источниках, обрабатываемых
//     прямо сейчас (cron или ручной refresh)
//   - Drag-and-drop переупорядочивание строк через нативный HTML5 DnD
//     (без зависимостей). Доступно ТОЛЬКО при пустых фильтрах: иначе
//     визуальный порядок отфильтрованного списка не совпадает с глобальным,
//     и перетаскивание дало бы непредсказуемый результат. См. dragEnabled.
//     Подробности — раздел 6.4 CLAUDE.md.
//
// Структура: rows-список сохранён (макет прототипа был таблицей, но для
// дипломного масштаба rows + drag-handle + favicon-плашка читаются так же,
// при этом не требуется переписывать всю стилистику дизайн-системы).
//
// Источник данных: GET /sources, POST /sources, DELETE /sources/:id,
//   POST /sources/:id/refresh, POST /sources/discover-rss, POST /sources/opml,
//   POST /sources/reorder.
// =====================================================================

import { useState, useEffect, useMemo, useRef } from 'react';
import { api, ApiError } from '../api/client';
import AddSourceModal, { type SourceDoc, type SourceCategory } from '../components/AddSourceModal/AddSourceModal';
import { useT } from '../i18n';
import styles from './SourcesPage.module.css';

// Локальный тип — синхронизирован с моделью на бэке.
// Используется для display, поэтому category и status могут быть undefined
// у старых документов без полей (Mongoose отдаст default — но на всякий случай).
type Source = SourceDoc;

// Список категорий и ключей в словаре. Лейблы переводятся через t() в месте
// рендера — не хардкодим RU здесь, чтобы переключение языка работало без
// перемонтирования. См. использование CATEGORY_FILTERS в filters.
const CATEGORY_FILTERS: { value: SourceCategory | 'all'; key: string }[] = [
  { value: 'all', key: 'sources.cat.all' },
  { value: 'tech', key: 'sources.cat.tech' },
  { value: 'science', key: 'sources.cat.science' },
  { value: 'culture', key: 'sources.cat.culture' },
  { value: 'news', key: 'sources.cat.news' },
  { value: 'other', key: 'sources.cat.other' },
];

// Цвета для иконок-заглушек источников. Подобраны из ink/tide/ember палитры.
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

function faviconLetter(name: string): string {
  return (name.charAt(0) || '?').toUpperCase();
}

// ── Компонент строки источника ─────────────────────────────────────

interface SourceRowProps {
  source: Source;
  onDelete: (id: string) => void;
  onRefresh: (id: string) => void;
  isDeleting: boolean;
  isRefreshing: boolean;
  // ── drag-and-drop props (см. SourcesPage) ──
  /** Включён ли DnD сейчас (пустые фильтры). */
  dragEnabled: boolean;
  /** Эта строка — та, которую сейчас тащат. */
  isDragging: boolean;
  /** Показать индикатор-линию сверху (drop сюда вставит над этой строкой). */
  showDropAbove: boolean;
  onDragStart: (e: React.DragEvent<HTMLDivElement>, id: string) => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent<HTMLDivElement>, index: number) => void;
  onDrop: (e: React.DragEvent<HTMLDivElement>) => void;
  /** Индекс строки в отфильтрованном списке — для расчёта drop-цели. */
  index: number;
}

function SourceRow({
  source,
  onDelete,
  onRefresh,
  isDeleting,
  isRefreshing,
  dragEnabled,
  isDragging,
  showDropAbove,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  index,
}: SourceRowProps) {
  const { t } = useT();
  // Цвет полосы веса (см. v1).
  const wFillClass =
    source.weight >= 0.7 ? styles.wFillHot :
    source.weight >= 0.4 ? styles.wFillMid :
    styles.wFillCold;

  // Скрипт классов: dragging — полупрозрачная плашка; dropAbove —
  // тонкая горизонтальная линия сверху (через ::before в CSS).
  const rowClasses = [
    styles.row,
    isDragging ? styles.rowDragging : '',
    showDropAbove ? styles.rowDropAbove : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClasses}
      // draggable={true} на самом div строки — drag можно начать с любого
      // места строки, а не только с handle. Handle остаётся визуальным cue
      // («это можно таскать»). Кнопки внутри строки имеют свои onClick'и
      // и при обычном клике DnD не активируется (HTML5 различает click и drag).
      draggable={dragEnabled}
      onDragStart={(e) => onDragStart(e, source._id)}
      onDragEnd={onDragEnd}
      onDragOver={(e) => onDragOver(e, index)}
      onDrop={onDrop}
    >
      <span
        className={`${styles.handle} ${!dragEnabled ? styles.handleDisabled : ''}`}
        aria-hidden
        title={dragEnabled ? '' : t('sources.dragHint')}
      >
        ⋮⋮
      </span>

      <div
        className={styles.favicon}
        style={{ background: faviconColor(source.name) }}
        aria-hidden
      >
        {faviconLetter(source.name)}
      </div>

      <div className={styles.meta}>
        <div className={styles.srcName}>{source.name}</div>
        <div className={styles.srcUrl}>{source.url}</div>
      </div>

      <div className={styles.stats}>
        <CategoryTag category={source.category} />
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

      <div className={styles.rowActions}>
        <button
          className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
          onClick={() => onRefresh(source._id)}
          disabled={isRefreshing || isDeleting}
          title={t('sources.action.refresh')}
        >
          {isRefreshing ? t('common.loading') : t('sources.action.refresh')}
        </button>
        <button
          className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`}
          onClick={() => onDelete(source._id)}
          disabled={isDeleting || isRefreshing}
          title={t('sources.action.delete')}
        >
          {isDeleting ? '…' : t('sources.action.delete')}
        </button>
      </div>
    </div>
  );
}

// ── Бейджи статуса и категории ─────────────────────────────────────

function StatusBadge({ status }: { status: Source['status'] }) {
  const { t } = useT();
  if (status === 'ok') {
    return (
      <span className={`${styles.badge} ${styles.badgeOk}`}>
        <span className={styles.dot} />{t('sources.status.ok')}
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className={`${styles.badge} ${styles.badgeErr}`}>
        <span className={styles.dot} />{t('sources.status.error')}
      </span>
    );
  }
  if (status === 'updating') {
    return (
      <span className={`${styles.badge} ${styles.badgeUpdating}`}>
        <span className={`${styles.dot} ${styles.dotPulse}`} />{t('sources.status.updating')}
      </span>
    );
  }
  // pending
  return (
    <span className={`${styles.badge} ${styles.badgePending}`}>
      <span className={styles.dot} />{t('sources.status.pending')}
    </span>
  );
}

function CategoryTag({ category }: { category: SourceCategory | undefined }) {
  const { t } = useT();
  // Старые документы без category вообще не показывают тег.
  if (!category || category === 'other') return null;
  return <span className={styles.catTag}>{t(`sources.cat.${category}`)}</span>;
}

// ── Главный компонент ──────────────────────────────────────────────

export default function SourcesPage() {
  const { t } = useT();
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // UI-стейт фильтров.
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<SourceCategory | 'all'>('all');

  // Модалка добавления.
  const [addModalOpen, setAddModalOpen] = useState(false);

  // OPML импорт — file input скрыт, кнопка триггерит его клик.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [opmlNotice, setOpmlNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Состояния загрузки отдельных строк.
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── Drag-and-drop стейт ─────────────────────────────────────
  // draggingId — id источника, который сейчас тащат (для opacity-эффекта).
  // dropIndex — индекс ВСТАВКИ в отфильтрованном списке: 0 = выше первой
  //            строки, sources.length = ниже последней. Это «куда упадёт
  //            таскаемый элемент», а не индекс строки-цели.
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  async function loadSources() {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await api<Source[]>('/sources');
      setSources(data);
    } catch (err: any) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadSources(); }, []);

  // ── Фильтрация и поиск ────────────────────────────────────────
  // Делаем в useMemo — список может быть до 50–100 строк, и пересчёт
  // на каждый keystroke поиска без мемоизации заметен.
  const filteredSources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sources.filter((s) => {
      // Категория.
      if (categoryFilter !== 'all') {
        const cat = s.category ?? 'other';
        if (cat !== categoryFilter) return false;
      }
      // Поиск — по имени и URL.
      if (q.length > 0) {
        const hay = `${s.name.toLowerCase()} ${s.url.toLowerCase()}`;
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sources, searchQuery, categoryFilter]);

  // ── Счётчики для бейджей категорий ──────────────────────────
  // Каждая чипа категории показывает число источников в этой категории
  // (или общее число для "Все").
  const categoryCounts = useMemo(() => {
    const counts: Record<SourceCategory | 'all', number> = {
      all: sources.length,
      tech: 0,
      science: 0,
      culture: 0,
      news: 0,
      other: 0,
    };
    sources.forEach((s) => {
      const cat = s.category ?? 'other';
      counts[cat]++;
    });
    return counts;
  }, [sources]);

  // ── Добавление через модалку ──────────────────────────────────
  function handleSourcesAdded(added: Source[]) {
    if (added.length === 0) return;
    setSources((prev) => [...added, ...prev]);
  }

  // ── OPML импорт ───────────────────────────────────────────────
  function handleOpmlButtonClick() {
    setOpmlNotice(null);
    fileInputRef.current?.click();
  }

  async function handleOpmlFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = ''; // сбрасываем, чтобы тот же файл можно было выбрать ещё раз

    try {
      const text = await file.text();
      const result = await api<{ added: number; skipped: number; total: number }>(
        '/sources/opml',
        { method: 'POST', body: { opml: text } }
      );
      setOpmlNotice({
        kind: 'ok',
        text: t('sources.opml.success', {
          added: result.added,
          total: result.total,
          skipped: result.skipped,
        }),
      });
      // Перезагружаем список — массовое добавление мимо обычного flow.
      await loadSources();
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setOpmlNotice({ kind: 'err', text: parsed.error ?? t('sources.opml.error') });
        } catch {
          setOpmlNotice({ kind: 'err', text: t('sources.opml.error') });
        }
      } else {
        setOpmlNotice({ kind: 'err', text: t('common.networkError') });
      }
    }
  }

  // ── Действия со строкой ───────────────────────────────────────
  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await api(`/sources/${id}`, { method: 'DELETE' });
      setSources((prev) => prev.filter((s) => s._id !== id));
    } catch (err: any) {
      console.error('[SourcesPage] ошибка удаления:', err.message);
    } finally {
      setDeletingId(null);
    }
  }

  // ── Drag-and-drop handlers ──────────────────────────────────
  // DnD доступен ТОЛЬКО при пустых фильтрах: иначе порядок отфильтрованного
  // списка не совпадает с глобальным, и перетаскивание дало бы неожиданный
  // результат (где должны оказаться скрытые источники?). При фильтрации
  // handle становится `not-allowed`, draggable={false} на строке.
  const dragEnabled = searchQuery.trim() === '' && categoryFilter === 'all';

  function handleDragStart(e: React.DragEvent<HTMLDivElement>, id: string) {
    // dataTransfer обязателен в HTML5 DnD, без `setData` Firefox не запускает
    // drag-сессию. Содержимое не используем (id уже в state), но кладём id
    // как fallback для возможного drag между вкладками — там React state
    // другой вкладки недоступен.
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
    setDraggingId(id);
  }

  function handleDragEnd() {
    // Срабатывает И при успешном drop, И при escape/отмене. Чистим стейт
    // в любом случае, чтобы UI не «застрял» в drag-режиме.
    setDraggingId(null);
    setDropIndex(null);
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>, index: number) {
    if (!draggingId) return;
    // preventDefault обязателен — без него браузер откажется вызывать onDrop
    // (по умолчанию большинство элементов не могут быть drop-target'ами).
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    // Mouse в верхней половине строки → drop попадёт ВЫШЕ этой строки.
    // Mouse в нижней половине → drop попадёт НИЖЕ (т.е. = index + 1).
    // Это даёт интуитивное «перетащил под строку — встал под ней».
    const rect = e.currentTarget.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    const target = e.clientY < midpoint ? index : index + 1;
    if (target !== dropIndex) setDropIndex(target);
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const draggedId = draggingId;
    const target = dropIndex;
    // Чистим визуальный стейт до сетевого запроса — пользователь сразу
    // увидит отзывчивость, даже если bulkWrite на бэке займёт 200мс.
    setDraggingId(null);
    setDropIndex(null);
    if (!draggedId || target === null) return;

    const currentIndex = sources.findIndex((s) => s._id === draggedId);
    if (currentIndex === -1) return;

    // Splice-логика: убрать из currentIndex, вставить в target.
    // Если target > currentIndex, после .splice(currentIndex, 1) индексы
    // справа сдвигаются на 1, поэтому реальная позиция вставки = target - 1.
    let insertAt = target;
    if (currentIndex < target) insertAt -= 1;
    if (insertAt === currentIndex) return; // drop ровно на старое место — no-op

    const prevSources = sources;
    const newSources = [...sources];
    const [moved] = newSources.splice(currentIndex, 1);
    newSources.splice(insertAt, 0, moved);
    // Оптимистичное обновление. На ошибке откатимся к prevSources.
    setSources(newSources);

    try {
      await api('/sources/reorder', {
        method: 'POST',
        body: { ids: newSources.map((s) => s._id) },
      });
    } catch (err) {
      // На любую ошибку (400/500/network) — откат и перезагрузка списка
      // с сервера. loadSources() важен: причиной 400 «список изменился»
      // могло быть параллельное добавление/удаление в другой вкладке,
      // и тогда у нас вообще не тот состав.
      console.error('[SourcesPage] reorder failed:', err);
      setSources(prevSources);
      void loadSources();
    }
  }

  async function handleRefresh(id: string) {
    setRefreshingId(id);
    // Оптимистично переводим строку в 'updating', чтобы пользователь
    // сразу увидел отклик (запрос к ML может занять 1-3 секунды).
    setSources((prev) =>
      prev.map((s) => (s._id === id ? { ...s, status: 'updating' as const } : s))
    );
    try {
      await api(`/sources/${id}/refresh`, { method: 'POST' });
    } catch (err: any) {
      console.error('[SourcesPage] ошибка обновления:', err.message);
    } finally {
      // Перезагружаем — status и lastFetchedAt обновились на сервере.
      await loadSources();
      setRefreshingId(null);
    }
  }

  const subtitle = loading
    ? t('common.loading')
    : `${sources.length} · ${t('sources.subtitle')}`;

  return (
    <div className={styles.page}>

      {/* ── Шапка ──────────────────────────────────────────────── */}
      <header className={styles.header}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>{t('sources.title')}</h1>
            <p className={styles.subtitle}>{subtitle}</p>
          </div>
          <div className={styles.headerActions}>
            <button
              className={`${styles.btn} ${styles.btnGhost}`}
              onClick={handleOpmlButtonClick}
              title={t('sources.importOPML')}
            >
              {t('sources.importOPML')}
            </button>
            {/* Скрытый file input — программно открываем диалог через ref. */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".opml,.xml,text/xml,application/xml"
              onChange={handleOpmlFileChange}
              style={{ display: 'none' }}
            />
            <button
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={() => setAddModalOpen(true)}
            >
              + {t('sources.add')}
            </button>
          </div>
        </div>

        {/* OPML notice — toast-подобное сообщение под кнопками */}
        {opmlNotice && (
          <div
            className={`${styles.opmlNotice} ${opmlNotice.kind === 'err' ? styles.opmlNoticeErr : styles.opmlNoticeOk}`}
            role="status"
          >
            <span>{opmlNotice.text}</span>
            <button
              className={styles.opmlNoticeClose}
              onClick={() => setOpmlNotice(null)}
              aria-label={t('common.close')}
            >
              ×
            </button>
          </div>
        )}

        {/* ── Поиск + фильтры категорий ───────────────────────── */}
        {sources.length > 0 && (
          <div className={styles.filters}>
            <div className={styles.searchWrapper}>
              <span className={styles.searchIcon} aria-hidden>⌕</span>
              <input
                type="text"
                className={styles.search}
                placeholder={t('sources.search.placeholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  className={styles.searchClear}
                  onClick={() => setSearchQuery('')}
                  aria-label={t('common.close')}
                >
                  ×
                </button>
              )}
            </div>

            <div className={styles.catChips}>
              {CATEGORY_FILTERS.map((f) => {
                const count = categoryCounts[f.value];
                // Скрываем пустые категории-фильтры (кроме "Все"),
                // чтобы не показывать "Наука 0".
                if (f.value !== 'all' && count === 0) return null;
                const active = categoryFilter === f.value;
                return (
                  <button
                    key={f.value}
                    className={`${styles.catChip} ${active ? styles.catChipActive : ''}`}
                    onClick={() => setCategoryFilter(f.value)}
                  >
                    {t(f.key)}
                    <span className={styles.catChipCount}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* ── Ошибка загрузки ────────────────────────────────────── */}
      {loadError && <p className={styles.pageError}>{loadError}</p>}

      {/* ── Пустое состояние (все источники) ───────────────────── */}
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
          <div className={styles.emptyTitle}>{t('sources.empty.title')}</div>
          <div className={styles.emptyMsg}>{t('sources.empty.body')}</div>
          <button
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => setAddModalOpen(true)}
          >
            {t('sources.empty.cta')}
          </button>
        </div>
      )}

      {/* ── Пустое состояние фильтра ───────────────────────────── */}
      {!loading && sources.length > 0 && filteredSources.length === 0 && (
        <div className={styles.emptyFilter}>
          <div className={styles.emptyFilterTitle}>{t('sources.emptyFiltered')}</div>
          <button
            className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
            onClick={() => { setSearchQuery(''); setCategoryFilter('all'); }}
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      {/* ── Список источников ──────────────────────────────────── */}
      {filteredSources.length > 0 && (
        <div className={styles.list}>
          {filteredSources.map((source, idx) => (
            <SourceRow
              key={source._id}
              source={source}
              index={idx}
              onDelete={handleDelete}
              onRefresh={handleRefresh}
              isDeleting={deletingId === source._id}
              isRefreshing={refreshingId === source._id}
              dragEnabled={dragEnabled}
              isDragging={draggingId === source._id}
              showDropAbove={dragEnabled && dropIndex === idx && draggingId !== source._id}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
            />
          ))}
          {/* Хвостовая drop-зона: позволяет уронить элемент НИЖЕ последней
              строки. Без неё для drop в самый конец пришлось бы целиться в
              нижнюю половину последней строки — узкая мишень. Высота 12px:
              достаточно для clientY, не «уезжает» от глаз пользователя. */}
          {dragEnabled && draggingId && (
            <div
              className={`${styles.dropTail} ${dropIndex === filteredSources.length ? styles.dropTailActive : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropIndex !== filteredSources.length) {
                  setDropIndex(filteredSources.length);
                }
              }}
              onDrop={handleDrop}
              aria-hidden
            />
          )}
        </div>
      )}

      {/* ── Модалка добавления ─────────────────────────────────── */}
      <AddSourceModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onAdded={handleSourcesAdded}
      />
    </div>
  );
}

