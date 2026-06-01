// =====================================================================
// EnableTwoFactorModal — мастер включения 2FA в три шага.
//
// 1) PASSWORD: ввести текущий пароль → POST /auth/2fa/setup получает
//    secret + otpauthUrl + qrDataUrl. Secret в БД ещё НЕ сохранён.
// 2) QR:       показать QR + текст-секрет + поле для 6-значного кода →
//    POST /auth/2fa/enable {secret, code}. На успехе secret записывается,
//    backup-коды генерируются.
// 3) CODES:    показать 10 backup-кодов один раз; кнопки «Копировать»,
//    «Скачать .txt»; обязательный чекбокс «я сохранил коды» перед
//    «Готово». На закрытии модалки коды теряются навсегда.
//
// «Назад» из шага 2 — возвращает на шаг 1 и сбрасывает setup-данные.
// Если у пользователя есть желание поменять метод аутентификатора —
// он выйдет из мастера и начнёт заново.
// =====================================================================

import { useState } from 'react';
import Modal from '../Modal/Modal';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import type { TwoFactorSetupData } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import styles from './TwoFactorModals.module.css';

interface EnableTwoFactorModalProps {
  open: boolean;
  onClose: () => void;
}

type Phase = 'password' | 'qr' | 'codes';

export default function EnableTwoFactorModal({ open, onClose }: EnableTwoFactorModalProps) {
  const { setupTwoFactor, enableTwoFactor } = useAuth();
  const { t } = useT();

  const [phase, setPhase] = useState<Phase>('password');
  const [password, setPassword] = useState('');
  const [setupData, setSetupData] = useState<TwoFactorSetupData | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [savedAcknowledged, setSavedAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function reset() {
    setPhase('password');
    setPassword('');
    setSetupData(null);
    setCode('');
    setBackupCodes(null);
    setSavedAcknowledged(false);
    setError(null);
    setSubmitting(false);
  }

  function handleClose() {
    if (submitting) return;
    // На шаге 'codes' закрытие = принять «я готов потерять коды»; перед
    // ним мы показываем чекбокс «я сохранил». Если он не отмечен — всё
    // равно закроем (пользователь сам решает), но коды восстановить
    // нельзя. Это та же UX-парадигма, что у GitHub.
    reset();
    onClose();
  }

  function extractError(err: unknown, fallback: string): string {
    if (err instanceof ApiError) {
      try {
        const parsed = JSON.parse(err.body) as { error?: string };
        return parsed.error ?? fallback;
      } catch {
        return fallback;
      }
    }
    return t('common.networkError');
  }

  // ─── Шаг 1: пароль → POST /auth/2fa/setup ───────────────────────
  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const data = await setupTwoFactor(password);
      setSetupData(data);
      setPhase('qr');
    } catch (err) {
      setError(extractError(err, t('modal.2fa.enable.step1.wrongPassword')));
    } finally {
      setSubmitting(false);
    }
  }

  // ─── Шаг 2: код → POST /auth/2fa/enable ─────────────────────────
  async function handleCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !setupData) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await enableTwoFactor(setupData.secret, code.trim());
      setBackupCodes(res.backupCodes);
      setPhase('codes');
      setCode(''); // на всякий случай — больше не нужен
      setPassword(''); // пароль из памяти убираем
    } catch (err) {
      setError(extractError(err, t('modal.2fa.enable.step2.wrongCode')));
    } finally {
      setSubmitting(false);
    }
  }

  // Копировать секрет / коды в буфер. Браузерный API асинхронный, ошибку
  // глотаем — на старых браузерах clipboard может быть недоступен, для
  // пользователя достаточно того, что текст видим и копируется руками.
  async function copyToClipboard(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* ignore */
    }
  }

  // Сформировать .txt-файл с кодами и скачать. Без сторонних либ —
  // через Blob + временный <a>.download. Имя файла включает дату для
  // уникальности (если пользователь делает regenerate несколько раз).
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
    <Modal open={open} onClose={handleClose} ariaLabel={t('modal.2fa.enable.step1.title')}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>⛨</div>
          <div>
            <h2 className={styles.title}>{t('modal.2fa.enable.step1.title')}</h2>
            <p className={styles.subtitle}>{t('profile.security.twofa.bodyOff')}</p>
          </div>
        </header>

        {/* Индикатор шагов — три «крошки» с активным состоянием. */}
        <div className={styles.steps}>
          <span className={phase === 'password' ? styles.stepActive : ''}>1</span>
          <span className={styles.stepDot} />
          <span className={phase === 'qr' ? styles.stepActive : ''}>2</span>
          <span className={styles.stepDot} />
          <span className={phase === 'codes' ? styles.stepActive : ''}>3</span>
        </div>

        {/* ─── Шаг 1: пароль ───────────────────────────────────── */}
        {phase === 'password' && (
          <form onSubmit={handlePasswordSubmit} className={styles.fields}>
            <p className={styles.qrCaption} style={{ textAlign: 'left' }}>
              {t('modal.2fa.enable.step1.body')}
            </p>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('modal.2fa.enable.step1.password')}</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                className={styles.input}
                autoFocus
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
                  disabled={submitting || password.length === 0}
                >
                  {submitting ? t('common.loading') : t('modal.2fa.enable.step1.next')}
                </button>
              </div>
            </footer>
          </form>
        )}

        {/* ─── Шаг 2: QR + код ─────────────────────────────────── */}
        {phase === 'qr' && setupData && (
          <form onSubmit={handleCodeSubmit} className={styles.fields}>
            <div className={styles.qrBlock}>
              <img
                src={setupData.qrDataUrl}
                alt={t('modal.2fa.enable.step2.title')}
                className={styles.qrImage}
              />
              <p className={styles.qrCaption}>{t('modal.2fa.enable.step2.body')}</p>
              <div className={styles.secretBox}>
                <span className={styles.secretText}>{setupData.secret}</span>
                <button
                  type="button"
                  className={styles.copyBtn}
                  onClick={() => copyToClipboard(setupData.secret)}
                >
                  {t('modal.2fa.enable.step3.copy')}
                </button>
              </div>
            </div>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>
                {t('modal.2fa.enable.step2.codeLabel')}
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                className={`${styles.input} ${styles.codeInput}`}
                placeholder={t('modal.2fa.enable.step2.codePlaceholder')}
                maxLength={8}
                autoFocus
                required
              />
            </label>

            {error && <div role="alert" className={styles.error}>{error}</div>}

            <footer className={styles.footer}>
              <span className={styles.hint} />
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.ghost}
                  onClick={() => {
                    setPhase('password');
                    setSetupData(null);
                    setCode('');
                    setError(null);
                  }}
                  disabled={submitting}
                >
                  {t('common.back')}
                </button>
                <button
                  type="submit"
                  className={styles.primary}
                  disabled={submitting || code.trim().length === 0}
                >
                  {submitting ? t('common.loading') : t('modal.2fa.enable.step2.next')}
                </button>
              </div>
            </footer>
          </form>
        )}

        {/* ─── Шаг 3: backup-коды ─────────────────────────────── */}
        {phase === 'codes' && backupCodes && (
          <>
            <div className={styles.success}>{t('modal.2fa.enable.step3.title')}</div>

            <div className={styles.warningBlock}>{t('modal.2fa.enable.step3.warn')}</div>

            <div className={styles.codesGrid}>
              {backupCodes.map((c) => (
                <div key={c} className={styles.codeItem}>{c}</div>
              ))}
            </div>

            <div className={styles.codesActions}>
              <button
                type="button"
                className={styles.codesActionBtn}
                onClick={() => copyToClipboard(backupCodes.join('\n'))}
              >
                {t('modal.2fa.enable.step3.copy')}
              </button>
              <button
                type="button"
                className={styles.codesActionBtn}
                onClick={() => downloadCodes(backupCodes)}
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
