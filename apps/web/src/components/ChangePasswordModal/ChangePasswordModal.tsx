// =====================================================================
// ChangePasswordModal — модалка смены пароля.
//
// Открывается из ProfilePage → таб «Безопасность» → кнопка «Сменить пароль».
// Три поля: текущий, новый, подтверждение нового. Локальная валидация
// перед запросом: новый совпадает с подтверждением, длина ≥ 6.
//
// Дальше — POST /auth/password через AuthContext.changePassword().
// На 401 (неверный текущий) — сообщение под формой, поля не очищаются,
// чтобы пользователь видел, что именно вводил.
// =====================================================================

import { useState } from 'react';
import Modal from '../Modal/Modal';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './ChangePasswordModal.module.css';

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export default function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const { changePassword } = useAuth();
  const { t } = useT();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function reset() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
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

    if (newPassword.length < 6) {
      setError(t('modal.password.errors.short'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('modal.password.errors.mismatch'));
      return;
    }
    if (newPassword === currentPassword) {
      setError(t('modal.password.errors.mismatch'));
      return;
    }

    setSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
      reset();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('modal.password.errors.wrongCurrent'));
        } catch {
          setError(t('modal.password.errors.wrongCurrent'));
        }
      } else {
        setError(t('common.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.password.title')}>
      <form className={styles.container} onSubmit={handleSubmit}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>⚷</div>
          <div>
            <h2 className={styles.title}>{t('modal.password.title')}</h2>
            <p className={styles.subtitle}>{t('modal.password.hint')}</p>
          </div>
        </header>

        <div className={styles.fields}>
          <Field
            label={t('modal.password.current')}
            value={currentPassword}
            onChange={setCurrentPassword}
            autoComplete="current-password"
          />
          <Field
            label={t('modal.password.new')}
            value={newPassword}
            onChange={setNewPassword}
            autoComplete="new-password"
            hint={t('modal.password.errors.short')}
          />
          <Field
            label={t('modal.password.confirm')}
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
          />
        </div>

        {error && (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        )}

        <footer className={styles.footer}>
          <span className={styles.hint}>{t('logout.modal.escHint')}</span>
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
              disabled={submitting || !currentPassword || !newPassword || !confirmPassword}
            >
              {submitting ? t('modal.password.submitting') : t('modal.password.submit')}
            </button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}

function Field({
  label,
  value,
  onChange,
  autoComplete,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  hint?: string;
}) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      <input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        className={styles.input}
        required
      />
      {hint && <span className={styles.fieldHint}>{hint}</span>}
    </label>
  );
}
