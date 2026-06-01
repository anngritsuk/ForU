// =====================================================================
// ResetPasswordPage — экран подтверждения восстановления пароля.
//
// Открывается по ссылке вида /reset-password?token=<hex>. Токен берём
// из query — фронт сам ничего не валидирует, сервер проверяет
// существование, срок жизни (1 ч) и одноразовость.
//
// После успешной смены НЕ выдаём новую сессию автоматически — лучше
// заставить пользователя залогиниться новым паролем. Это:
//   1) подтверждает, что новый пароль действительно работает;
//   2) согласуется с поведением /auth/password (смена изнутри) — мы
//      не перевыпускаем JWT и там;
//   3) даёт ему сигнал «успешно сменилось» через явный шаг.
// =====================================================================

import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { api, ApiError } from '../api/client';
import { useT } from '../i18n';

export default function ResetPasswordPage() {
  const { t } = useT();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const navigate = useNavigate();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Локальная валидация — чтобы не ловить 400 «короткий пароль» от бэка.
  const passwordTooShort = password.length > 0 && password.length < 6;
  const mismatch = confirm.length > 0 && password !== confirm;
  const valid =
    token.length > 0 &&
    password.length >= 6 &&
    password === confirm &&
    !submitting;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setSubmitting(true);
    setError(null);
    try {
      await api('/auth/password/reset', {
        method: 'POST',
        body: { token, newPassword: password },
        silent401: true,
      });
      setDone(true);
      // Через 2 секунды переводим на /login — пользователь увидит экран
      // успеха и сразу попадёт в форму входа с новым паролем.
      setTimeout(() => navigate('/login', { replace: true }), 2000);
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('auth.reset.invalidToken'));
        } catch {
          setError(t('auth.reset.invalidToken'));
        }
      } else {
        setError(t('common.networkError'));
      }
      setSubmitting(false);
    }
  }

  // Если в URL нет токена — это битая ссылка. Сразу показываем заглушку,
  // не показывая форму (бессмысленно её заполнять, бэк отвергнет).
  if (!token) {
    return (
      <PageShell>
        <h1
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: 26,
            fontWeight: 500,
            color: 'var(--ink-0)',
            marginBottom: 8,
          }}
        >
          {t('auth.reset.invalidToken')}
        </h1>
        <p
          style={{
            fontFamily: 'var(--font-display)',
            fontStyle: 'italic',
            fontSize: 14,
            color: 'var(--ink-2)',
            lineHeight: 1.55,
          }}
        >
          {t('auth.reset.noToken')}
        </p>
        <Link
          to="/forgot-password"
          style={{ color: 'var(--ember-500)', fontWeight: 600, fontSize: 14 }}
        >
          {t('auth.reset.requestNew')}
        </Link>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <h1
        style={{
          fontFamily: 'var(--font-display)',
          fontSize: 26,
          fontWeight: 500,
          color: 'var(--ink-0)',
          marginBottom: 4,
        }}
      >
        {t('auth.reset.title')}
      </h1>

      {done ? (
        <>
          <p
            style={{
              fontFamily: 'var(--font-display)',
              fontStyle: 'italic',
              fontSize: 14,
              color: 'var(--ink-2)',
              lineHeight: 1.55,
            }}
          >
            {t('auth.reset.success.body')}
          </p>
          <Link
            to="/login"
            style={{ color: 'var(--ember-500)', fontWeight: 600, fontSize: 14 }}
          >
            {t('auth.login.submit')} →
          </Link>
        </>
      ) : (
        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <p
            style={{
              fontFamily: 'var(--font-display)',
              fontStyle: 'italic',
              fontSize: 13,
              color: 'var(--ink-2)',
              lineHeight: 1.55,
              margin: '0 0 4px',
            }}
          >
            {t('auth.reset.subtitle')}
          </p>

          <input
            type="password"
            placeholder={t('auth.reset.newPassword')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
            style={{
              padding: '10px 12px',
              border: '1px solid var(--border-default)',
              borderRadius: 6,
              background: 'var(--bg-app)',
              fontSize: 14,
            }}
          />
          {passwordTooShort && (
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
              {t('auth.reset.shortPassword')}
            </span>
          )}

          <input
            type="password"
            placeholder={t('auth.reset.confirmPassword')}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
            style={{
              padding: '10px 12px',
              border: '1px solid var(--border-default)',
              borderRadius: 6,
              background: 'var(--bg-app)',
              fontSize: 14,
            }}
          />
          {mismatch && (
            <span style={{ fontSize: 12, color: 'var(--rust, #b04a3a)' }}>
              {t('auth.reset.mismatch')}
            </span>
          )}

          {error && (
            <div
              role="alert"
              style={{
                fontSize: 13,
                color: 'var(--rust, #b04a3a)',
                background: 'var(--rust-bg, rgba(176, 74, 58, 0.06))',
                border: '1px solid rgba(176, 74, 58, 0.18)',
                padding: '8px 10px',
                borderRadius: 6,
              }}
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!valid}
            style={{
              padding: '10px 16px',
              background: 'var(--ember-400)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 6,
              fontSize: 14,
              fontWeight: 600,
              cursor: valid ? 'pointer' : 'not-allowed',
              opacity: valid ? 1 : 0.6,
              marginTop: 4,
            }}
          >
            {submitting ? t('auth.reset.submitting') : t('auth.reset.submit')}
          </button>

          <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center', margin: 0 }}>
            <Link to="/login" style={{ color: 'var(--ember-500)' }}>
              {t('auth.forgot.backToLogin')}
            </Link>
          </p>
        </form>
      )}
    </PageShell>
  );
}

/** Общая обёртка-карточка для обоих экранов. */
function PageShell({ children }: { children: React.ReactNode }) {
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
      <div
        style={{
          width: 380,
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 14,
          padding: 32,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {children}
      </div>
    </div>
  );
}
