// =====================================================================
// DisableTwoFactorModal — отключение 2FA.
//
// Требует ОБА фактора: текущий пароль + код (TOTP или backup). Без этого
// угнанная сессия с известным паролем могла бы выключить 2FA одним
// запросом — позиция GitHub: «disable требует второй фактор».
//
// На успехе: user.twoFactor.enabled = false, secret и backupCodes
// очищены в БД, модалка закрывается.
// =====================================================================

import { useState } from 'react';
import Modal from '../Modal/Modal';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './TwoFactorModals.module.css';

interface DisableTwoFactorModalProps {
  open: boolean;
  onClose: () => void;
}

export default function DisableTwoFactorModal({ open, onClose }: DisableTwoFactorModalProps) {
  const { disableTwoFactor } = useAuth();
  const { t } = useT();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function reset() {
    setPassword('');
    setCode('');
    setError(null);
    setSubmitting(false);
  }

  function handleClose() {
    if (submitting) return;
    reset();
    onClose();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await disableTwoFactor(password, code.trim());
      reset();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('modal.2fa.disable.error'));
        } catch {
          setError(t('modal.2fa.disable.error'));
        }
      } else {
        setError(t('common.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.2fa.disable.title')}>
      <form className={styles.container} onSubmit={handleSubmit}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>⛨</div>
          <div>
            <h2 className={styles.title}>{t('modal.2fa.disable.title')}</h2>
            <p className={styles.subtitle}>{t('modal.2fa.disable.body')}</p>
          </div>
        </header>

        <div className={styles.fields}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t('modal.2fa.disable.password')}</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className={styles.input}
              required
            />
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t('modal.2fa.disable.code')}</span>
            <input
              type="text"
              inputMode="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              className={`${styles.input} ${styles.codeInput}`}
              placeholder={t('auth.login.2fa.codePlaceholder')}
              maxLength={16}
              required
            />
          </label>
        </div>

        {error && (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        )}

        <footer className={styles.footer}>
          <span className={styles.hint} />
          <div className={styles.actions}>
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
              disabled={submitting || !password || !code}
            >
              {submitting ? t('common.loading') : t('modal.2fa.disable.submit')}
            </button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}
