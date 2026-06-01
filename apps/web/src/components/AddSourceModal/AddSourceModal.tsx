// =====================================================================
// AddSourceModal — модалка добавления источника с auto-discover RSS.
//
// Поток:
//   1. Пользователь вводит URL — может быть сайтом ("habr.com")
//      или фидом ("habr.com/ru/rss/best/"). Модалка не различает.
//   2. На "Найти фиды" → POST /sources/discover-rss → ML парсит HTML
//      и возвращает массив кандидатов (если URL сам — фид, кандидат один).
//   3. Пользователь выбирает имя + категорию для каждого нужного кандидата,
//      тыкает "Подключить". POST /sources × N. Дубликаты (по url) сервер
//      отбрасывает с 409 — глотаем тихо.
//   4. После успеха модалка возвращает добавленные Source-документы
//      через onAdded(sources[]) — родительский SourcesPage добавляет
//      их в свой стейт без перезагрузки списка.
//
// Запасной путь: если discovery упало (422 от ML) или вернуло пустой
// список — показываем форму «ввести URL фида вручную» (имя + URL + kind
// + category), которая идёт прямым POST /sources без discovery.
// =====================================================================

import { useState, useEffect } from 'react';
import Modal from '../Modal/Modal';
import { api, ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './AddSourceModal.module.css';

/** Категория источника — совпадает с SourceCategory на бэке. */
export type SourceCategory = 'tech' | 'science' | 'culture' | 'news' | 'other';

/** Тип источника — совпадает с SourceKind на бэке. */
export type SourceKind = 'rss' | 'reddit' | 'mastodon';

/** Документ источника в том виде, как его возвращает POST /sources. */
export interface SourceDoc {
  _id: string;
  name: string;
  url: string;
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram';
  category: SourceCategory;
  weight: number;
  active: boolean;
  status: 'ok' | 'error' | 'pending' | 'updating';
  lastFetchedAt?: string;
}

interface DiscoveredFeed {
  url: string;
  title: string;
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram';
}

interface AddSourceModalProps {
  open: boolean;
  onClose: () => void;
  /** Колбек после успешного добавления — родитель обновляет список. */
  onAdded: (sources: SourceDoc[]) => void;
}

// Категории — храним ключи перевода вместо хардкода RU-лейблов, чтобы
// переключение языка не требовало пересоздания модалки.
const CATEGORY_OPTIONS: { value: SourceCategory; key: string }[] = [
  { value: 'tech', key: 'sources.cat.tech' },
  { value: 'science', key: 'sources.cat.science' },
  { value: 'culture', key: 'sources.cat.culture' },
  { value: 'news', key: 'sources.cat.news' },
  { value: 'other', key: 'sources.cat.other' },
];

export default function AddSourceModal({ open, onClose, onAdded }: AddSourceModalProps) {
  const { t } = useT();
  // Этап работы модалки. Имена осмысленные — UI ветвится по ним.
  type Phase = 'enter-url' | 'searching' | 'choose' | 'manual';
  const [phase, setPhase] = useState<Phase>('enter-url');

  // Поля шага «введите URL».
  const [siteUrl, setSiteUrl] = useState('');
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  // Результаты discovery + локальные выборы пользователя.
  const [candidates, setCandidates] = useState<DiscoveredFeed[]>([]);
  /** Для каждого кандидата: выбран ли, какое имя и какая категория. */
  interface Choice {
    selected: boolean;
    name: string;
    category: SourceCategory;
  }
  const [choices, setChoices] = useState<Record<string, Choice>>({});

  // Поля ручного режима (если discovery пусто или 422).
  const [manualName, setManualName] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const [manualKind, setManualKind] = useState<SourceKind>('rss');
  const [manualCategory, setManualCategory] = useState<SourceCategory>('other');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Сбрасываем стейт при каждом открытии — пользователь начинает заново.
  useEffect(() => {
    if (open) {
      setPhase('enter-url');
      setSiteUrl('');
      setDiscoverError(null);
      setCandidates([]);
      setChoices({});
      setManualName('');
      setManualUrl('');
      setManualKind('rss');
      setManualCategory('other');
      setSubmitting(false);
      setSubmitError(null);
    }
  }, [open]);

  function handleClose() {
    if (submitting) return;
    onClose();
  }

  /** Шаг 1 → 2: дёргаем /sources/discover-rss. */
  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setDiscoverError(null);

    const trimmed = siteUrl.trim();
    if (!trimmed) return;

    // Префиксуем https:// если пользователь ввёл «habr.com» без схемы —
    // ML-сервис с HttpUrl-валидацией без схемы вернёт 400.
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

    setPhase('searching');
    try {
      const data = await api<{ candidates: DiscoveredFeed[] }>('/sources/discover-rss', {
        method: 'POST',
        body: { siteUrl: normalized },
      });

      if (data.candidates.length === 0) {
        // Страница загрузилась, но фидов не нашли — предлагаем ручной режим.
        setDiscoverError(t('modal.addSource.manualHint'));
        setManualUrl(normalized);
        setPhase('manual');
        return;
      }

      // Инициализируем выборы: первый кандидат выбран, остальные нет.
      // Это разумный дефолт — обычно у сайта один или два фида, и
      // первый — главный.
      const initialChoices: Record<string, Choice> = {};
      data.candidates.forEach((c, idx) => {
        initialChoices[c.url] = {
          selected: idx === 0,
          name: c.title,
          category: 'other',
        };
      });
      setCandidates(data.candidates);
      setChoices(initialChoices);
      setPhase('choose');
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setDiscoverError(parsed.error ?? t('modal.addSource.discoverError'));
        } catch {
          setDiscoverError(t('modal.addSource.discoverError'));
        }
      } else {
        setDiscoverError(t('modal.addSource.networkError'));
      }
      // На любой ошибке откатываем фазу к вводу URL — пользователь может
      // поправить и попробовать снова, или переключиться в ручной режим
      // через кнопку «ввести вручную».
      setPhase('enter-url');
    }
  }

  function toggleSelected(url: string) {
    setChoices((prev) => ({
      ...prev,
      [url]: { ...prev[url], selected: !prev[url].selected },
    }));
  }

  function updateChoice(url: string, patch: Partial<Choice>) {
    setChoices((prev) => ({ ...prev, [url]: { ...prev[url], ...patch } }));
  }

  /** Шаг 2 → submit: POST /sources × N. */
  async function handleConnect() {
    setSubmitError(null);
    setSubmitting(true);

    const selected = candidates.filter((c) => choices[c.url]?.selected);
    if (selected.length === 0) {
      setSubmitError(t('common.required'));
      setSubmitting(false);
      return;
    }

    const created: SourceDoc[] = [];
    const errors: string[] = [];

    // Последовательно — параллельный POST на одну коллекцию у Mongoose
    // не даст выигрыша, а ошибки удобнее показывать одну за одной.
    for (const cand of selected) {
      const choice = choices[cand.url];
      try {
        const src = await api<SourceDoc>('/sources', {
          method: 'POST',
          body: {
            name: choice.name.trim() || cand.title,
            url: cand.url,
            kind: cand.kind,
            category: choice.category,
          },
        });
        created.push(src);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          // Дубль — глотаем тихо, ничего страшного.
          continue;
        }
        errors.push(cand.title);
      }
    }

    setSubmitting(false);

    if (errors.length > 0 && created.length === 0) {
      setSubmitError(`${t('common.saveError')}: ${errors.join(', ')}`);
      return;
    }

    onAdded(created);
    onClose();
  }

  /** Ручной режим — прямой POST /sources без discovery. */
  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitting(true);

    try {
      const src = await api<SourceDoc>('/sources', {
        method: 'POST',
        body: {
          name: manualName.trim(),
          url: manualUrl.trim(),
          kind: manualKind,
          category: manualCategory,
        },
      });
      onAdded([src]);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setSubmitError(parsed.error ?? t('common.saveError'));
        } catch {
          setSubmitError(t('common.saveError'));
        }
      } else {
        setSubmitError(t('common.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.addSource.title')}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>+</div>
          <div>
            <h2 className={styles.title}>{t('modal.addSource.title')}</h2>
            <p className={styles.subtitle}>{t('modal.addSource.chooseHint')}</p>
          </div>
        </header>

        {/* ── Шаг 1: ввод URL ─────────────────────────────────────── */}
        {(phase === 'enter-url' || phase === 'searching') && (
          <form onSubmit={handleSearch} className={styles.section}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('modal.addSource.urlLabel')}</span>
              <input
                type="text"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder={t('modal.addSource.urlPlaceholder')}
                className={styles.input}
                autoFocus
                disabled={phase === 'searching'}
              />
              <span className={styles.fieldHint}>{t('modal.addSource.chooseHint')}</span>
            </label>

            {discoverError && (
              <div role="alert" className={styles.error}>{discoverError}</div>
            )}

            <div className={styles.actionsRow}>
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => setPhase('manual')}
                disabled={phase === 'searching'}
              >
                {t('modal.addSource.manualTitle')}
              </button>
              <div className={styles.actionsGroup}>
                <button
                  type="button"
                  className={styles.ghost}
                  onClick={handleClose}
                  disabled={phase === 'searching'}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className={styles.primary}
                  disabled={phase === 'searching' || !siteUrl.trim()}
                >
                  {phase === 'searching' ? t('modal.addSource.searching') : t('modal.addSource.search')}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* ── Шаг 2: выбор кандидатов ─────────────────────────────── */}
        {phase === 'choose' && (
          <div className={styles.section}>
            <div className={styles.candList}>
              {candidates.map((c) => {
                const choice = choices[c.url];
                return (
                  <div
                    key={c.url}
                    className={`${styles.candRow} ${choice?.selected ? styles.candRowSelected : ''}`}
                  >
                    <label className={styles.candCheck}>
                      <input
                        type="checkbox"
                        checked={choice?.selected ?? false}
                        onChange={() => toggleSelected(c.url)}
                      />
                      <span className={styles.candCheckBox} aria-hidden>
                        {choice?.selected ? '✓' : ''}
                      </span>
                    </label>
                    <div className={styles.candBody}>
                      <input
                        type="text"
                        className={styles.candName}
                        value={choice?.name ?? ''}
                        onChange={(e) => updateChoice(c.url, { name: e.target.value })}
                        disabled={!choice?.selected}
                        placeholder={t('modal.addSource.nameLabel')}
                      />
                      <div className={styles.candUrl}>{c.url}</div>
                    </div>
                    <select
                      className={styles.candCat}
                      value={choice?.category ?? 'other'}
                      onChange={(e) => updateChoice(c.url, { category: e.target.value as SourceCategory })}
                      disabled={!choice?.selected}
                      aria-label={t('modal.addSource.categoryLabel')}
                    >
                      {CATEGORY_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{t(o.key)}</option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            {submitError && (
              <div role="alert" className={styles.error}>{submitError}</div>
            )}

            <div className={styles.actionsRow}>
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => setPhase('enter-url')}
                disabled={submitting}
              >
                {t('common.back')}
              </button>
              <div className={styles.actionsGroup}>
                <button
                  type="button"
                  className={styles.ghost}
                  onClick={handleClose}
                  disabled={submitting}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className={styles.primary}
                  onClick={handleConnect}
                  disabled={submitting}
                >
                  {submitting ? t('common.loading') : t('modal.addSource.connect')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Ручной режим ────────────────────────────────────────── */}
        {phase === 'manual' && (
          <form onSubmit={handleManualSubmit} className={styles.section}>
            {discoverError && (
              <div className={styles.notice}>{discoverError}</div>
            )}

            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('modal.addSource.nameLabel')}</span>
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder={t('modal.addSource.nameLabel')}
                className={styles.input}
                required
                autoFocus
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('modal.addSource.urlLabel')}</span>
              <input
                type="text"
                value={manualUrl}
                onChange={(e) => setManualUrl(e.target.value)}
                placeholder={t('modal.addSource.urlPlaceholder')}
                className={styles.input}
                required
              />
            </label>

            <div className={styles.row2}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>{t('modal.addSource.kind.rss').split(' ')[0]}</span>
                <select
                  className={styles.input}
                  value={manualKind}
                  onChange={(e) => setManualKind(e.target.value as SourceKind)}
                >
                  <option value="rss">{t('modal.addSource.kind.rss')}</option>
                  <option value="reddit">{t('modal.addSource.kind.reddit')}</option>
                  <option value="mastodon">{t('modal.addSource.kind.mastodon')}</option>
                </select>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>{t('modal.addSource.categoryLabel')}</span>
                <select
                  className={styles.input}
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value as SourceCategory)}
                >
                  {CATEGORY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{t(o.key)}</option>
                  ))}
                </select>
              </label>
            </div>

            {submitError && (
              <div role="alert" className={styles.error}>{submitError}</div>
            )}

            <div className={styles.actionsRow}>
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => setPhase('enter-url')}
                disabled={submitting}
              >
                {t('common.back')}
              </button>
              <div className={styles.actionsGroup}>
                <button
                  type="button"
                  className={styles.ghost}
                  onClick={handleClose}
                  disabled={submitting}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className={styles.primary}
                  disabled={submitting || !manualName.trim() || !manualUrl.trim()}
                >
                  {submitting ? t('common.loading') : t('modal.addSource.connect')}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
