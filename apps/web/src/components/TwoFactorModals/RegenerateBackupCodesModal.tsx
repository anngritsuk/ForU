// =====================================================================
// RegenerateBackupCodesModal — выпуск новой пачки backup-кодов взамен
// старой.
//
// Двухшаговая модалка:
//   confirm  → форма с паролем + TOTP-кодом
//   codes    → 10 новых открытых кодов с кнопками копировать/скачать,
//              такая же как третий шаг EnableTwoFactorModal.
//
// Бэк требует именно TOTP (не backup-код) — это доказывает живой доступ
// к аутентификатору. Иначе пользователь, у которого один backup украли,
// мог бы им же выпустить новую пачку и продолжать пользоваться чужими
// кодами.
//
// На confirm — старые хеши перезаписываются мгновенно: если до regenerate
// у пользователя было 7 кодов, после — снова 10, но 7 старых
// недействительны. user.twoFactor.backupCodesRemaining обновляется
// автоматически в AuthContext.
// =====================================================================

import { useState } from 'react';
import Modal from '../Modal/Modal';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { useT } from '../../i18n';
import styles from './TwoFactorModals.module.css';

interface RegenerateBackupCodesModalProps {
  open: boolean;
  onClose: () => void;
}

type Phase = 'confirm' | 'codes';

export default function RegenerateBackupCodesModal({
  open,
  onClose,
}: RegenerateBackupCodesModalProps) {
  const { regenerateBackupCodes } = useAuth();
  const { t } = useT();

  const [phase, setPhase] = useState<Phase>('confirm');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [savedAcknowledged, setSavedAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function reset() {
    setPhase('confirm');
    setPassword('');
    setCode('');
    setNewCodes(null);
    setSavedAcknowledged(false);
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
      const res = await regenerateBackupCodes(password, code.trim());
      setNewCodes(res.backupCodes);
      setPhase('codes');
      setPassword('');
      setCode('');
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('modal.2fa.regen.error'));
        } catch {
          setError(t('modal.2fa.regen.error'));
        }
      } else {
        setError(t('common.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function copyToClipboard(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* ignore */
    }
  }

  function downloadCodes(codes: string[]) {
    const date = new Date().toISOString().slice(0, 10);
    const lines = [
      `ForU — ${t('profile.security.twofa.backupTitle')}`,
      new Date().toISOString(),
      '',
      ...codes,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `foru-backup-codes-${date}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.2fa.regen.title')}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>⟳</div>
          <div>
            <h2 className={styles.title}>{t('modal.2fa.regen.title')}</h2>
            <p className={styles.subtitle}>{t('modal.2fa.regen.body')}</p>
          </div>
        </header>

        {/* ─── Шаг 1: подтверждение ─────────────────────────── */}
        {phase === 'confirm' && (
          <form onSubmit={handleSubmit} className={styles.fields}>
            <div className={styles.warningBlock}>{t('modal.2fa.regen.body')}</div>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('modal.2fa.regen.password')}</span>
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
              <span className={styles.fieldLabel}>{t('modal.2fa.regen.code')}</span>
              <input
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                className={`${styles.input} ${styles.codeInput}`}
                placeholder={t('auth.login.2fa.codePlaceholder')}
                maxLength={8}
                required
              />
            </label>

            {error && <div role="alert" className={styles.error}>{error}</div>}

            <footer className={styles.footer}>
              <span className={styles.hint} />
              <div className={styles.actions}>
                <button type="button" className={styles.ghost} onClick={handleClose} disabled={submitting}>
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className={styles.primary}
                  disabled={submitting || !password || !code}
                >
                  {submitting ? t('common.loading') : t('modal.2fa.regen.submit')}
                </button>
              </div>
            </footer>
          </form>
        )}

        {/* ─── Шаг 2: показ новых кодов ─────────────────────── */}
        {phase === 'codes' && newCodes && (
          <>
            <div className={styles.success}>{t('modal.2fa.regen.success')}</div>

            <div className={styles.warningBlock}>{t('modal.2fa.enable.step3.warn')}</div>

            <div className={styles.codesGrid}>
              {newCodes.map((c) => (
                <div key={c} className={styles.codeItem}>{c}</div>
              ))}
            </div>

            <div className={styles.codesActions}>
              <button
                type="button"
                className={styles.codesActionBtn}
                onClick={() => copyToClipboard(newCodes.join('\n'))}
              >
                {t('modal.2fa.enable.step3.copy')}
              </button>
              <button
                type="button"
                className={styles.codesActionBtn}
                onClick={() => downloadCodes(newCodes)}
              >
                {t('modal.2fa.enable.step3.download')}
              </button>
            </div>

            <label className={styles.savedCheckLabel}>
              <input
                type="checkbox"
                checked={savedAcknowledged}
                onChange={(e) => setSavedAcknowledged(e.target.checked)}
              />
              {t('modal.2fa.enable.step3.body')}
            </label>

            <footer className={styles.footer}>
              <span className={styles.hint} />
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.primary}
                  onClick={handleClose}
                  disabled={!savedAcknowledged}
                >
                  {t('modal.2fa.enable.step3.done')}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </Modal>
  );
}
