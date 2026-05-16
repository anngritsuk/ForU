// =====================================================================
// LoginPage — экран входа. Заглушка для предзащиты.
//
// Для MVP — простая форма без хеширования и JWT.
// К защите подключим bcrypt + JWT на бэке.
// =====================================================================

import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';

export default function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  /**
   * Сабмит формы. На предзащите — просто перебрасываем на главную.
   * После подключения /api/auth/login здесь будет настоящий вход.
   */
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // TODO: api('/auth/login', { method: 'POST', body: { email, password } })
    navigate('/');
  };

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
      <form
        onSubmit={handleSubmit}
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
          Вход
        </h1>

        <input
          type="email"
          placeholder="Электронная почта"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{
            padding: '10px 12px',
            border: '1px solid var(--border-default)',
            borderRadius: 6,
            background: 'var(--bg-app)',
            fontSize: 14,
          }}
          required
        />

        <input
          type="password"
          placeholder="Пароль"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{
            padding: '10px 12px',
            border: '1px solid var(--border-default)',
            borderRadius: 6,
            background: 'var(--bg-app)',
            fontSize: 14,
          }}
          required
        />

        <button
          type="submit"
          style={{
            padding: '10px 16px',
            background: 'var(--ember-400)',
            color: '#ffffff',
            border: 'none',
            borderRadius: 6,
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer',
            marginTop: 8,
          }}
        >
          Войти
        </button>

        <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center' }}>
          Нет аккаунта? <Link to="/register" style={{ color: 'var(--ember-500)' }}>Зарегистрироваться</Link>
        </p>
      </form>
    </div>
  );
}
