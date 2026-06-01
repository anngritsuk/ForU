// =====================================================================
// Точка входа React-приложения.
//
// Этот файл подключается из index.html и делает три вещи:
//   1. Импортирует глобальные стили (токены дизайн-системы + базовые правила)
//   2. Находит <div id="root"> в HTML
//   3. Запускает React внутри него с компонентом App
// =====================================================================

import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';

// Глобальные стили — порядок важен:
// сначала токены (CSS-переменные), потом правила, которые их используют.
import './styles/tokens.css';
import './styles/global.css';

// Защита от FOUC (Flash Of Unstyled / wrong-themed Content). ThemeProvider
// проставит data-theme на <html> только после первого useEffect, а это
// уже ПОСЛЕ первого рендера — пользователь успел бы увидеть вспышку
// светлой темы перед переключением. Здесь делаем то же самое
// синхронно ДО React.render, чтобы первый кадр был уже корректный.
try {
  const stored = localStorage.getItem('foru-theme');
  let effective: 'paper' | 'ink' = 'paper';
  if (stored === 'ink') {
    effective = 'ink';
  } else if (stored === 'auto') {
    effective =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'ink'
        : 'paper';
  }
  document.documentElement.dataset.theme = effective;
} catch {
  // localStorage может быть недоступен — оставляем дефолтную светлую тему.
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* BrowserRouter включает клиентский роутинг (URL без перезагрузки страницы). */}
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
