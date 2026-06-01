// =====================================================================
// ForgotPasswordPage — запрос ссылки на восстановление пароля.
//
// Связан с POST /auth/password/forgot (см. routes/auth.ts). Эндпоинт
// всегда отвечает 200 независимо от существования email — защита от
// user enumeration. Поэтому UI и здесь не различает «нашли / не нашли»:
// после submit показывает универсальное «если такой адрес существует,
// мы отправили ссылку».
//
// SMTP — заглушка: на бэке ссылка логируется в console:
//   [email] password reset → anna@x: http://localhost:5173/reset-password?token=...
// На дипломной защите: смотри логи API, копируй URL, открывай.
// =====================================================================

import { Link } from 'react-router-dom';
import { useState } from 'react';
import { api, ApiError } from '../api/client';
import { useT } from '../i18n';

export default function ForgotPasswordPage() {
  const { t } = useT();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      // Бэк всегда возвращает { ok, message } независимо от существования
      // адреса — нам не нужно различать «нашли / не нашли» на фронте.
      await api('/auth/password/forgot', {
        method: 'POST',
        body: { email: email.trim() },
        silent401: true,
      });
      setDone(true);
    } catch (err) {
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
    } finally {
      setSubmitting(false);
    }
  }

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
        <h1
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: 26,
            fontWeight: 500,
            color: 'var(--ink-0)',
            marginBottom: 4,
          }}
        >
          {t('auth.forgot.title')}
        </h1>

        {done ? (
          // Универсальное сообщение «если email существует, мы отправили
          // ссылку» — не выдаёт, был ли такой адрес в базе.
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
              {t('auth.forgot.success.body')}
            </p>
            <Link
              to="/login"
              style={{
                color: 'var(--ember-500)',
                fontWeight: 600,
                fontSize: 14,
                textDecoration: 'none',
                marginTop: 4,
              }}
            >
              {t('auth.forgot.backToLogin')}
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
              {t('auth.forgot.subtitle')}
            </p>

            <input
              type="email"
              placeholder={t('common.email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              style={{
                padding: '10px 12px',
                border: '1px solid var(--border-default)',
                borderRadius: 6,
                background: 'var(--bg-app)',
                fontSize: 14,
              }}
            />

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
              disabled={submitting || email.trim().length === 0}
              style={{
                padding: '10px 16px',
                background: 'var(--ember-400)',
                color: '#ffffff',
                border: 'none',
                borderRadius: 6,
                fontSize: 14,
                fontWeight: 600,
                cursor: submitting ? 'wait' : 'pointer',
                opacity: submitting || email.trim().length === 0 ? 0.6 : 1,
                marginTop: 4,
              }}
            >
              {submitting ? t('auth.forgot.submitting') : t('auth.forgot.submit')}
            </button>

            <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center', margin: 0 }}>
              <Link to="/login" style={{ color: 'var(--ember-500)' }}>
                {t('auth.forgot.backToLogin')}
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
