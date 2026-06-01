// =====================================================================
// SuggestSourcesModal — модалка «подключить источники под новые темы».
//
// Открывается из InterestsPage после успешного POST /interests/explicit:
// пользователь добавил темы → мы предлагаем сразу подписаться на
// курируемые RSS под эти темы, иначе тема — только сигнал ранжированию,
// а ленты ей наполнять нечем (источники — отдельная сущность, см. §6.5).
//
// Тот же UX, что 3-й шаг RegisterPage, но как модалка для существующего
// пользователя. Все чекбоксы включены по умолчанию (UX-оптимизация:
// дешевле снять одну галочку, чем поставить пять).
//
// На «Подключить»:
//   1. Последовательно POST /sources для каждой отмеченной записи.
//      Параллельный Promise.all дал бы выигрыш в скорости, но при ошибке
//      одной записи поведение остальных стало бы непредсказуемым. Здесь
//      ошибка отдельного источника (409 на дубль и т. п.) логируется и
//      не валит весь поток — симметрично RegisterPage.finish.
//   2. На свежесозданные — POST /sources/:id/refresh, чтобы статьи появились
//      сразу, а не на следующем :00-cron'е. Параллельно, потому что ошибка
//      одного refresh уже никого не блокирует (источник создан, cron его
//      потом подхватит).
//
// На «Пропустить» — просто закрытие. Темы уже сохранены, статус-ack
// о них родитель показывает сам.
// =====================================================================

import { useEffect, useState } from 'react';
import Modal from '../Modal/Modal';
import { api, ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './SuggestSourcesModal.module.css';

/**
 * Зеркалит SuggestedSource в apps/api/src/data/topicSuggestions.ts,
 * как в RegisterPage. Не выносим в общий тип, чтобы оставить связь
 * локальной (модалка — единственный потребитель помимо register-wizard'а).
 */
interface SuggestedSource {
  name: string;
  url: string;
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram';
  category: 'tech' | 'science' | 'culture' | 'news' | 'other';
  topics: string[];
}

interface SuggestResponse {
  suggestions: SuggestedSource[];
}

interface CreatedSource {
  _id: string;
}

export interface SuggestSourcesModalProps {
  open: boolean;
  /** Темы, под которые ищем источники. Если пустой — модалку не открываем вовсе. */
  topics: string[];
  onClose: () => void;
  /**
   * Колбек после успешного подключения. `added` — сколько Source-документов
   * реально создалось (без 409-дублей). InterestsPage показывает статус.
   */
  onSuccess: (added: number) => void;
}

export default function SuggestSourcesModal({
  open,
  topics,
  onClose,
  onSuccess,
}: SuggestSourcesModalProps) {
  const { t } = useT();

  // Подгруженные кандидаты с бэка. Пустой массив — либо ещё грузим (loading),
  // либо для этих тем нет рекомендаций (карта в data/topicSuggestions.ts
  // не покрывает редкое сочетание — это норма, не ошибка).
  const [suggestions, setSuggestions] = useState<SuggestedSource[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Подгрузить рекомендации при открытии. Сбрасываем стейт на close,
  // чтобы при повторном открытии не светились прошлые suggestions.
  useEffect(() => {
    if (!open) {
      setSuggestions([]);
      setSelectedUrls(new Set());
      setError(null);
      setSubmitting(false);
      return;
    }
    if (topics.length === 0) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    api<SuggestResponse>('/sources/suggest', {
      method: 'POST',
      body: { topics },
      // Эндпоинт защищён requireAuth (в отличие от register-флоу, где он
      // публичный). 401 здесь означает, что сессия истекла — клиент сам
      // дёрнет /auth/refresh и повторит запрос. Поэтому silent401 не нужен.
    })
      .then((res) => {
        if (cancelled) return;
        setSuggestions(res.suggestions);
        // Все галочки включаем — пользователь снимет лишние.
        setSelectedUrls(new Set(res.suggestions.map((s) => s.url)));
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[SuggestSourcesModal] suggest failed:', err);
        setError(t('common.networkError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, topics, t]);

  function toggleUrl(url: string) {
    if (submitting) return;
    setSelectedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  }

  function handleClose() {
    if (submitting) return;
    onClose();
  }

  async function handleConnect() {
    if (submitting) return;
    const toCreate = suggestions.filter((s) => selectedUrls.has(s.url));
    if (toCreate.length === 0) {
      onClose();
      return;
    }

    setSubmitting(true);
    setError(null);

    let added = 0;
    const createdIds: string[] = [];

    // Шаг 1: создаём источники. Последовательно — см. шапку файла.
    for (const src of toCreate) {
      try {
        const created = await api<CreatedSource>('/sources', {
          method: 'POST',
          body: {
            name: src.name,
            url: src.url,
            kind: src.kind,
            category: src.category,
          },
        });
        added += 1;
        createdIds.push(created._id);
      } catch (e) {
        // 409 — дубль (пользователь уже подписан). Не валим UX, просто
        // продолжаем со следующим. Прочие ошибки логируем.
        if (e instanceof ApiError && e.status === 409) {
          console.info(`[SuggestSourcesModal] already subscribed: ${src.url}`);
        } else {
          console.warn(`[SuggestSourcesModal] failed to add ${src.url}:`, e);
        }
      }
    }

    // Шаг 2: дёрнуть refresh, чтобы статьи появились сразу. Параллельно —
    // ошибка одного refresh не должна блокировать остальных (источник уже
    // создан, его подхватит часовой cron pollAllSources).
    if (createdIds.length > 0) {
      await Promise.allSettled(
        createdIds.map((id) =>
          api(`/sources/${id}/refresh`, { method: 'POST' }).catch((e) => {
            console.warn(`[SuggestSourcesModal] refresh failed for ${id}:`, e);
          }),
        ),
      );
    }

    setSubmitting(false);
    onSuccess(added);
  }

  // Заголовок модалки — суммарно по теме(ам). Для одной показываем тему,
  // для нескольких — общее «для N тем» (в i18n уже есть pluralization
  // через {n}). Подзаголовок объясняет смысл шага.
  const headerTitle = t('modal.suggestSources.title');
  const headerSubtitle = t('modal.suggestSources.subtitle');

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={headerTitle}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>
            ⊕
          </div>
          <div className={styles.headerText}>
            <h2 className={styles.title}>{headerTitle}</h2>
            <p className={styles.subtitle}>{headerSubtitle}</p>
          </div>
        </header>

        {loading && (
          <div className={styles.statusBlock}>
            {t('modal.suggestSources.loading')}
          </div>
        )}

        {!loading && error && (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        )}

        {!loading && !error && suggestions.length === 0 && (
          <div className={styles.empty}>
            {t('modal.suggestSources.empty')}
          </div>
        )}

        {!loading && suggestions.length > 0 && (
          <div className={styles.list}>
            {suggestions.map((src) => {
              const isOn = selectedUrls.has(src.url);
              return (
                <label
                  key={src.url}
                  className={`${styles.row} ${isOn ? styles.rowOn : ''} ${
                    submitting ? styles.rowDisabled : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isOn}
                    onChange={() => toggleUrl(src.url)}
                    disabled={submitting}
                    className={styles.checkbox}
                  />
                  <div className={styles.rowBody}>
                    <div className={styles.name}>{src.name}</div>
                    <div className={styles.url} title={src.url}>
                      {src.url}
                    </div>
                    <div className={styles.topics}>
                      {src.topics.map((tp) => (
                        <span key={tp} className={styles.topicTag}>
                          {tp}
                        </span>
                      ))}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        )}

        {!loading && suggestions.length > 0 && (
          <p className={styles.counter}>
            {t('modal.suggestSources.selectedN', {
              picked: selectedUrls.size,
              total: suggestions.length,
            })}
          </p>
        )}

        <footer className={styles.footer}>
          <button
            type="button"
            className={styles.ghost}
            onClick={handleClose}
            disabled={submitting}
          >
            {t('modal.suggestSources.skip')}
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={handleConnect}
            disabled={submitting || loading || selectedUrls.size === 0}
          >
            {submitting
              ? t('common.saving')
              : t('modal.suggestSources.connect', { n: selectedUrls.size })}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
