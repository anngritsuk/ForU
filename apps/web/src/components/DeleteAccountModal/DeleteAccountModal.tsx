// =====================================================================
// DeleteAccountModal — необратимое удаление аккаунта.
//
// Открывается из ProfilePage → таб «Безопасность» → опасная зона.
// Защита от случайного клика — пользователь должен ввести свой email,
// чтобы кнопка «Удалить» разблокировалась. Эта схема (как у GitHub /
// Vercel при удалении репозитория) даёт время одуматься и физически
// останавливает «прокликивание» с заблокированного экрана.
//
// После удаления — редирект на /goodbye через AuthContext.deleteAccount()
// (он сам обнулит user, и GoodbyeScreen рендерит экран без stats).
// =====================================================================

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from '../Modal/Modal';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './DeleteAccountModal.module.css';

interface DeleteAccountModalProps {
  open: boolean;
  onClose: () => void;
}

export default function DeleteAccountModal({ open, onClose }: DeleteAccountModalProps) {
  const { user, deleteAccount } = useAuth();
  const { t } = useT();
  const navigate = useNavigate();
  const [confirmText, setConfirmText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleClose() {
    if (submitting) return;
    setConfirmText('');
    setError(null);
    onClose();
  }

  // Кнопка разблокируется только когда введённый email точно совпадает
  // с email'ом текущего пользователя. Учитываем lowercase + trim, чтобы
  // не штрафовать за пробел в конце.
  const expectedEmail = user?.email?.toLowerCase() ?? '';
  const confirmMatches =
    expectedEmail.length > 0 && confirmText.trim().toLowerCase() === expectedEmail;

  async function handleDelete() {
    if (!confirmMatches || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await deleteAccount();
      // user уже null, /goodbye — публичный, попадаем без проблем.
      navigate('/goodbye', { replace: true, state: { stats: null, name: user?.name } });
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('modal.delete.error'));
        } catch {
          setError(t('modal.delete.error'));
        }
      } else {
        setError(t('common.networkError'));
      }
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.delete.title')}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>⚠</div>
          <div>
            <h2 className={styles.title}>{t('modal.delete.title')}</h2>
            <p className={styles.subtitle}>{t('modal.delete.body')}</p>
          </div>
        </header>

        <div className={styles.confirmBlock}>
          <label className={styles.confirmLabel}>
            {t('modal.delete.confirmLabel', { email: user?.email ?? '' })}
          </label>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            className={styles.input}
            autoComplete="off"
            spellCheck={false}
            placeholder={user?.email}
          />
        </div>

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
            className={styles.danger}
            onClick={handleDelete}
            disabled={!confirmMatches || submitting}
          >
            {submitting ? t('modal.delete.submitting') : t('modal.delete.submit')}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
