// =====================================================================
// ArchiveAllModal — подтверждение «Архивировать все закладки».
//
// Открывается из SavedPage по клику на кнопку «Архивировать всё» в шапке
// списка. CLAUDE.md 6.6 трактует «архив» как массовое DELETE — все
// SavedArticle пользователя стираются (события и веса не трогаются:
// архив — это UI-жест, а не отрицательная оценка контента).
//
// В отличие от DeleteAccountModal — здесь НЕТ ввода email-confirm.
// Действие хоть и массовое, но обратимое («передумал — открой ленту и
// сохрани заново»). Достаточно явной кнопки «Архивировать N» с подсветкой
// числа, чтобы пользователь видел масштаб.
//
// На успехе вызывает onSuccess(removed) — родитель чистит локальный стейт
// и закрывает Reading pane. Сама модалка не делает navigate'ов.
// =====================================================================

import { useState } from 'react';
import Modal from '../Modal/Modal';
import { api, ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './ArchiveAllModal.module.css';

interface ArchiveAllModalProps {
  open: boolean;
  /** Сколько закладок будет архивировано — показываем на кнопке. */
  count: number;
  onClose: () => void;
  /** Колбек после успешного удаления, получает число фактически удалённых записей. */
  onSuccess: (removed: number) => void;
}

export default function ArchiveAllModal({
  open,
  count,
  onClose,
  onSuccess,
}: ArchiveAllModalProps) {
  const { t } = useT();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleClose() {
    if (submitting) return;
    setError(null);
    onClose();
  }

  async function handleArchive() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await api<{ ok: boolean; removed: number }>('/saved', {
        method: 'DELETE',
      });
      onSuccess(result.removed);
      setSubmitting(false);
    } catch (err) {
      console.error('[ArchiveAllModal] failed:', err);
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('common.saveError'));
        } catch {
          setError(t('common.saveError'));
        }
      } else {
        setError(t('common.networkError'));
      }
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.archive.title')}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>
            ⊟
          </div>
          <div>
            <h2 className={styles.title}>{t('modal.archive.title')}</h2>
            <p className={styles.subtitle}>{t('modal.archive.body')}</p>
          </div>
        </header>

        {error && (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        )}

        <footer className={styles.footer}>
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
            onClick={handleArchive}
            disabled={submitting || count === 0}
          >
            {submitting ? t('common.saving') : t('modal.archive.confirm', { n: count })}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
