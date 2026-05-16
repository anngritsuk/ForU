// =====================================================================
// RegisterPage — экран регистрации. Заглушка для предзащиты.
//
// По дизайн-системе должна включать шаг выбора интересов
// (см. README, раздел Surfaces: «регистрация с шагом выбора интересов»).
// На MVP — пока только форма создания аккаунта.
// =====================================================================

import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';

export default function RegisterPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // TODO: api('/auth/register', { method: 'POST', body: { email, name, password } })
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
          Регистрация
        </h1>

        <input
          type="text"
          placeholder="Имя"
          value={name}
          onChange={(e) => setName(e.target.value)}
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
          Создать аккаунт
        </button>

        <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center' }}>
          Уже есть аккаунт? <Link to="/login" style={{ color: 'var(--ember-500)' }}>Войти</Link>
        </p>
      </form>
    </div>
  );
}
