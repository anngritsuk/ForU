// =====================================================================
// Корневой компонент приложения. Отвечает за:
//   1. Общую раскладку (Sidebar слева + контент справа)
//   2. Роутинг между экранами через react-router
//
// Маршруты соответствуют 7 экранам из README дизайн-системы:
//   /          → Лента (FeedPage)
//   /sources   → Источники (SourcesPage)
//   /interests → Профиль интересов (InterestsPage)
//   /saved     → Сохранённое (SavedPage)
//   /analytics → Аналитика (AnalyticsPage)
//   /login, /register — экраны входа/регистрации (без Sidebar)
//
// На этапе предзащиты часть экранов — заглушки. Они есть в навигации,
// чтобы комиссия видела полный объём работы, но детально проработана
// в первую очередь Лента — ядро дипломного проекта.
// =====================================================================

import { Routes, Route, Navigate } from 'react-router-dom';
import Sidebar from './components/Sidebar/Sidebar';
import FeedPage from './pages/FeedPage';
import SourcesPage from './pages/SourcesPage';
import InterestsPage from './pages/InterestsPage';
import SavedPage from './pages/SavedPage';
import AnalyticsPage from './pages/AnalyticsPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import styles from './App.module.css';

/**
 * Общая раскладка приложения:
 *   ┌───────────┬─────────────────────────────┐
 *   │           │                             │
 *   │  Sidebar  │   Контент текущей страницы  │
 *   │           │                             │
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

export default function App() {
  return (
    <Routes>
      {/* Аутентификация — без сайдбара, на всю страницу. */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />

      {/* Основное приложение — внутри общей раскладки с сайдбаром. */}
      <Route path="/" element={<AppShell><FeedPage /></AppShell>} />
      <Route path="/sources" element={<AppShell><SourcesPage /></AppShell>} />
      <Route path="/interests" element={<AppShell><InterestsPage /></AppShell>} />
      <Route path="/saved" element={<AppShell><SavedPage /></AppShell>} />
      <Route path="/analytics" element={<AppShell><AnalyticsPage /></AppShell>} />

      {/* Любой неизвестный путь → редирект на главную (Ленту). */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
