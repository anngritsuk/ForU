// =====================================================================
// LoginPage — экран входа.
//
// Если у пользователя выключен 2FA — один шаг: email + пароль → лента.
// Если включён — два шага в одной странице:
//   1) email + пароль → POST /auth/login → { requires2FA, challengeToken }
//   2) код из аутентификатора → POST /auth/2fa/verify → сессия + лента
//
// Challenge-токен (5 минут, signed JWT с typ='2fa_challenge') хранится
// в локальном стейте — между шагами. Если пользователь обновит страницу
// или закроет вкладку — challenge теряется, нужно зайти заново. Это
// преднамеренно: «in-flight» состояние не должно переживать перезагрузку.
//
// Поле «использовать backup-код» — простой чекбокс: меняется placeholder
// и подсказка, backend всё равно принимает оба варианта одной ручкой.
//
// При ошибке (401, неверный пароль / нет аккаунта / истёкший challenge)
// показываем человеческое сообщение под формой, не утекая деталей.
// =====================================================================

import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { useT } from '../i18n';

/**
 * Ключ в localStorage, куда LogoutModal пишет email пользователя при
 * включённой опции «Запомнить email». Читается при первом рендере формы,
 * чтобы поле было предзаполнено.
 */
const REMEMBERED_EMAIL_KEY = 'foru.rememberedEmail';

function readRememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Стиль инпутов формы — выносим, чтобы оба шага выглядели одинаково. */
const inputStyle: React.CSSProperties = {
  padding: '10px 12px',
  border: '1px solid var(--border-default)',
  borderRadius: 6,
  background: 'var(--bg-app)',
  fontSize: 14,
};

const errorBlockStyle: React.CSSProperties = {
  fontSize: 13,
  color: 'var(--err, #b04a3a)',
  background: 'rgba(176, 74, 58, 0.06)',
  border: '1px solid rgba(176, 74, 58, 0.18)',
  padding: '8px 10px',
  borderRadius: 6,
};

export default function LoginPage() {
  const { login, verifyTwoFactor } = useAuth();
  const { t } = useT();
  // Ленивая инициализация useState — localStorage читается один раз при
  // первом рендере, а не при каждом перерисовке.
  const [email, setEmail] = useState<string>(readRememberedEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Второй шаг — TOTP. Активен, когда есть challengeToken (приходит из
  // ответа /auth/login при включённом 2FA).
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);

  /**
   * Извлечь текст ошибки из ApiError — бэк отдаёт `{ error: '...' }`.
   * Если разобрать не вышло — возвращаем общий fallback. Не утекаем
   * технические детали наружу.
   */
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

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await login(email.trim(), password);
      if (result.status === 'requires2FA') {
        // Переходим на второй шаг. Пароль из state НЕ сбрасываем, чтобы
        // если пользователь нажмёт «Назад» — поле было заполнено. Email
        // тоже остаётся (он не секрет, можно показывать на шаге 2).
        setChallengeToken(result.challengeToken);
        setCode('');
        setUseBackupCode(false);
      }
      // Случай 'ok' — AuthContext уже подменил user, GuestRoute сам уведёт на /.
    } catch (err) {
      // Бэк возвращает одинаковый текст для «нет email» и «неверный пароль» —
      // защита от enumeration-атаки. Здесь его и показываем.
      setError(extractError(err, t('auth.login.wrongCreds')));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !challengeToken) return;
    setSubmitting(true);
    setError(null);
    try {
      await verifyTwoFactor(challengeToken, code.trim());
      // user в контексте → GuestRoute уведёт на /.
    } catch (err) {
      setError(extractError(err, t('auth.login.2fa.wrongCode')));
      // Если challenge истёк — бэк отдаёт 401 со специальным текстом.
      // Возвращаем пользователя на шаг 1, чтобы он залогинился заново.
      if (err instanceof ApiError && err.status === 401) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          if (parsed.error?.includes('истекла') || parsed.error?.includes('недействительна') ||
              parsed.error?.toLowerCase().includes('expired')) {
            setChallengeToken(null);
            setCode('');
            setError(t('auth.login.2fa.expired'));
          }
        } catch {
          // ignore
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Кнопка «Назад» на шаге кода — сбрасывает challengeToken и возвращает
  // на шаг 1. Пароль очищаем для безопасности (если кто-то увидит экран —
  // не подсмотрит). Если он действительно тот же — введёт ещё раз.
  const handleBackToPassword = () => {
    setChallengeToken(null);
    setCode('');
    setPassword('');
    setError(null);
  };

  // Различаем placeholder и подсказку под полем для TOTP vs backup-кода.
  // TOTP — 6 цифр; backup — 8 символов в формате xxxx-xxxx (с возможным
  // дефисом, который бэк нормализует).
  const codePlaceholder = useBackupCode ? 'xxxx-xxxx' : t('auth.login.2fa.codePlaceholder');
  const codeAutoComplete = useBackupCode ? 'off' : 'one-time-code';
  const codeHint = useBackupCode
    ? t('auth.login.2fa.backupHint')
    : t('auth.login.2fa.subtitle');

  return (
    <div
      style={{
        height: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: 'var(--bg-app)',
        padding: 'var(--sp-6)',
      }}
    >
      {/* Шаг 1: email + пароль. */}
      {!challengeToken && (
        <form
          onSubmit={handlePasswordSubmit}
          style={{
            width: 360,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 14,
            padding: 32,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <h1
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 28,
              fontWeight: 500,
              color: 'var(--ink-0)',
              marginBottom: 8,
            }}
          >
            {t('auth.login.title')}
          </h1>

          <input
            type="email"
            placeholder={t('common.email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            style={inputStyle}
            required
          />

          <input
            type="password"
            placeholder={t('common.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            style={inputStyle}
            required
          />

          {error && (
            <div role="alert" style={errorBlockStyle}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            style={{
              padding: '10px 16px',
              background: 'var(--ember-400)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 6,
              fontSize: 14,
              fontWeight: 600,
              cursor: submitting ? 'wait' : 'pointer',
              opacity: submitting ? 0.7 : 1,
              marginTop: 8,
            }}
          >
            {submitting ? t('auth.login.submitting') : t('auth.login.submit')}
          </button>

          <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center', margin: 0 }}>
            <Link to="/forgot-password" style={{ color: 'var(--ink-2)' }}>
              {t('auth.login.forgot')}
            </Link>
          </p>

          <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center', margin: 0 }}>
            {t('auth.login.noAccount')}{' '}
            <Link to="/register" style={{ color: 'var(--ember-500)' }}>
              {t('auth.login.registerLink')}
            </Link>
          </p>
        </form>
      )}

      {/* Шаг 2: код 2FA. Показывается только если challengeToken получен. */}
      {challengeToken && (
        <form
          onSubmit={handleCodeSubmit}
          style={{
            width: 360,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 14,
            padding: 32,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <h1
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 24,
              fontWeight: 500,
              color: 'var(--ink-0)',
              marginBottom: 4,
            }}
          >
            {t('auth.login.2fa.title')}
          </h1>

          <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.5 }}>
            {codeHint}
          </p>

          <input
            type="text"
            inputMode={useBackupCode ? 'text' : 'numeric'}
            placeholder={codePlaceholder}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete={codeAutoComplete}
            autoFocus
            style={{
              ...inputStyle,
              fontFamily: 'var(--font-mono)',
              fontSize: 16,
              letterSpacing: useBackupCode ? '0.04em' : '0.18em',
              textAlign: 'center',
            }}
            required
          />

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              color: 'var(--ink-2)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={useBackupCode}
              onChange={(e) => {
                setUseBackupCode(e.target.checked);
                setCode('');
                setError(null);
              }}
            />
            {t('auth.login.2fa.backupToggle')}
          </label>

          {error && (
            <div role="alert" style={errorBlockStyle}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || code.trim().length === 0}
            style={{
              padding: '10px 16px',
              background: 'var(--ember-400)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 6,
              fontSize: 14,
              fontWeight: 600,
              cursor: submitting ? 'wait' : 'pointer',
              opacity: submitting ? 0.7 : 1,
              marginTop: 8,
            }}
          >
            {submitting ? t('auth.login.2fa.verifying') : t('auth.login.2fa.verify')}
          </button>

          <button
            type="button"
            onClick={handleBackToPassword}
            style={{
              padding: '8px 12px',
              background: 'transparent',
              color: 'var(--ink-2)',
              border: 'none',
              fontSize: 13,
              cursor: 'pointer',
              textAlign: 'center',
            }}
          >
            {t('auth.login.2fa.switchAccount')}
          </button>
        </form>
      )}
    </div>
  );
}
