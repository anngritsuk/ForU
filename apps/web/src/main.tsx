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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* BrowserRouter включает клиентский роутинг (URL без перезагрузки страницы). */}
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
