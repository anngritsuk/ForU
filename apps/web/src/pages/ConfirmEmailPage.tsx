// =====================================================================
// ConfirmEmailPage — экран подтверждения смены email.
//
// Открывается по ссылке /confirm-email?token=<hex>. Маршрут защищён
// ProtectedRoute (см. App.tsx): сначала фронт убеждается, что
// пользователь залогинен, и только потом дёргает POST /auth/email/confirm.
// Если пользователь не залогинен — ProtectedRoute редиректит на /login;
// после входа ему придётся открыть ссылку снова (это намеренно — токен
// привязан к userId на бэке).
//
// В отличие от ResetPasswordPage, здесь подтверждение происходит
// автоматически при монтировании: пользователь уже доказал, что владеет
// новым ящиком (перешёл по уникальной ссылке) — отдельная форма с кнопкой
// не нужна. Один экран с тремя состояниями: «подтверждаем…», «успех»,
// «ошибка». При успехе через 2 секунды редиректим в /profile, где
// в шапке уже виден новый email (AuthContext подменил user в setUser).
// =====================================================================

import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';

type Phase = 'pending' | 'success' | 'error';

export default function ConfirmEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const navigate = useNavigate();
  const { confirmEmailChange, user } = useAuth();
  const { t } = useT();

  const [phase, setPhase] = useState<Phase>(token ? 'pending' : 'error');
  const [error, setError] = useState<string | null>(
    token ? null : t('auth.confirmEmail.error.noToken')
  );

  // Один автоматический вызов confirmEmailChange при монтировании.
  // useEffect-зависимости пусты — повторно дёргать незачем (toggle токена
  // в URL ведёт к перемонтированию через ключи маршрута, но в нашем
  // App.tsx route без key — поэтому держим один-раз-в-жизни-компонента).
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    confirmEmailChange(token)
      .then(() => {
        if (cancelled) return;
        setPhase('success');
        // 2 сек — пользователю достаточно, чтобы прочитать сообщение «email обновлён».
        setTimeout(() => {
          if (!cancelled) navigate('/profile', { replace: true });
        }, 2000);
      })
      .catch((err) => {
        if (cancelled) return;
        setPhase('error');
        if (err instanceof ApiError) {
          try {
            const parsed = JSON.parse(err.body) as { error?: string };
            setError(parsed.error ?? t('auth.confirmEmail.error.expired'));
          } catch {
            setError(t('auth.confirmEmail.error.expired'));
          }
        } else {
          setError(t('common.networkError'));
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
        {phase === 'success'
          ? t('auth.confirmEmail.success.title')
          : phase === 'error'
            ? t('auth.confirmEmail.error.title')
            : t('auth.confirmEmail.checking')}
      </h1>

      {phase === 'pending' && (
        <p
          style={{
            fontFamily: 'var(--font-display)',
            fontStyle: 'italic',
            fontSize: 14,
            color: 'var(--ink-2)',
            lineHeight: 1.55,
          }}
        >
          {t('common.loading')}
        </p>
      )}

      {phase === 'success' && (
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
            {t('auth.confirmEmail.success.body', { email: user?.email ?? '—' })}
          </p>
          <Link
            to="/profile"
            replace
            style={{ color: 'var(--ember-500)', fontWeight: 600, fontSize: 14 }}
          >
            {t('auth.confirmEmail.success.cta')} →
          </Link>
        </>
      )}

      {phase === 'error' && (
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
            {error}
          </p>
          <Link
            to="/profile"
            replace
            style={{ color: 'var(--ember-500)', fontWeight: 600, fontSize: 14 }}
          >
            {t('auth.confirmEmail.error.cta')} →
          </Link>
        </>
      )}
    </PageShell>
  );
}

/** Общая обёртка-карточка — та же, что в ResetPasswordPage. */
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
