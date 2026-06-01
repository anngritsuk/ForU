// =====================================================================
// Корневой компонент приложения. Отвечает за:
//   1. Глобальный AuthProvider — единый источник правды о сессии
//   2. Защищённые роуты — без сессии редиректят на /login
//   3. Общую раскладку (Sidebar слева + контент справа)
//   4. Роутинг между экранами через react-router
//
// Маршруты соответствуют 7 экранам из README дизайн-системы:
//   /          → Лента (FeedPage)
//   /sources   → Источники (SourcesPage)
//   /interests → Профиль интересов (InterestsPage)
//   /saved     → Сохранённое (SavedPage)
//   /analytics → Аналитика (AnalyticsPage)
//   /login, /register — экраны входа/регистрации (без Sidebar)
// =====================================================================

import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Sidebar from './components/Sidebar/Sidebar';
import FeedPage from './pages/FeedPage';
import SourcesPage from './pages/SourcesPage';
import InterestsPage from './pages/InterestsPage';
import SavedPage from './pages/SavedPage';
import AnalyticsPage from './pages/AnalyticsPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import GoodbyeScreen from './pages/GoodbyeScreen';
import ProfilePage from './pages/ProfilePage';
import ConfirmEmailPage from './pages/ConfirmEmailPage';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LanguageProvider } from './i18n';
import { ThemeProvider } from './theme';
import styles from './App.module.css';

/**
 * Общая раскладка приложения:
 *   ┌───────────┬─────────────────────────────┐
 *   │  Sidebar  │  Контент текущей страницы   │
 *   └───────────┴─────────────────────────────┘
 */
function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.shell}>
      <Sidebar />
      <main className={styles.content}>{children}</main>
    </div>
  );
}

/**
 * Защищённый маршрут: если auth ещё проверяется — показываем ничего
 * (это длится миллисекунды, проще нарисовать пусто, чем мерцать заглушкой);
 * если пользователя нет — редиректим на /login.
 */
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    // Пустой фон цвета бумаги — лучше, чем «вспышка» дефолтного белого.
    return <div style={{ height: '100vh', background: 'var(--bg-app)' }} />;
  }

  if (!user) {
    // state.from можно использовать после логина, чтобы вернуть пользователя
    // туда, куда он шёл. Пока не используем — отдельная задача на доработку.
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <>{children}</>;
}

/**
 * Зеркальный гард для /login и /register: если пользователь УЖЕ залогинен,
 * незачем показывать форму — кидаем на ленту. Иначе после рефреша на /login
 * залогиненный пользователь будет видеть форму поверх живой сессии.
 */
function GuestRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div style={{ height: '100vh', background: 'var(--bg-app)' }} />;
  }
  if (user) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      {/* Гостевые — недоступны залогиненному. */}
      <Route path="/login" element={<GuestRoute><LoginPage /></GuestRoute>} />
      <Route path="/register" element={<GuestRoute><RegisterPage /></GuestRoute>} />
      <Route
        path="/forgot-password"
        element={<GuestRoute><ForgotPasswordPage /></GuestRoute>}
      />
      <Route
        path="/reset-password"
        element={<GuestRoute><ResetPasswordPage /></GuestRoute>}
      />

      {/* Прощальный экран после logout. Публичный — пользователь уже
          разлогинен, ProtectedRoute его сюда не пустит. Сам GoodbyeScreen
          редиректит залогиненных на «/», чтобы случайный заход по URL
          не вводил в заблуждение. */}
      <Route path="/goodbye" element={<GoodbyeScreen />} />

      {/* Защищённые — недоступны гостю. */}
      <Route
        path="/"
        element={<ProtectedRoute><AppShell><FeedPage /></AppShell></ProtectedRoute>}
      />
      <Route
        path="/sources"
        element={<ProtectedRoute><AppShell><SourcesPage /></AppShell></ProtectedRoute>}
      />
      <Route
        path="/interests"
        element={<ProtectedRoute><AppShell><InterestsPage /></AppShell></ProtectedRoute>}
      />
      <Route
        path="/saved"
        element={<ProtectedRoute><AppShell><SavedPage /></AppShell></ProtectedRoute>}
      />
      <Route
        path="/analytics"
        element={<ProtectedRoute><AppShell><AnalyticsPage /></AppShell></ProtectedRoute>}
      />
      <Route
        path="/profile"
        element={<ProtectedRoute><AppShell><ProfilePage /></AppShell></ProtectedRoute>}
      />

      {/* Подтверждение смены email по ссылке из письма. ProtectedRoute —
          потому что на бэке /auth/email/confirm требует requireAuth и
          совпадения userId с владельцем токена. Если пользователь не
          залогинен — GuestRoute-логика App'а отправит на /login, после
          логина останется только перейти по ссылке ещё раз. AppShell
          здесь нет — это переходный экран, не часть приложения. */}
      <Route
        path="/confirm-email"
        element={<ProtectedRoute><ConfirmEmailPage /></ProtectedRoute>}
      />

      {/* Любой неизвестный путь → редирект на главную (Ленту). */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  // LanguageProvider и ThemeProvider — оба внутри AuthProvider: им нужно
  // читать user.preferences (language / theme), чтобы синхронизировать
  // выбор после /auth/me. На гостевых экранах (login/register) user=null,
  // провайдеры полагаются на localStorage. Theme и Language независимы —
  // порядок вложения не важен, выбран по алфавиту для предсказуемости.
  return (
    <AuthProvider>
      <ThemeProvider>
        <LanguageProvider>
          <AppRoutes />
        </LanguageProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
