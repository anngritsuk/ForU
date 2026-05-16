// =====================================================================
// Конфиг Vite — сборщика и dev-сервера React-приложения.
//
// Vite запускает dev-сервер с горячей перезагрузкой (HMR):
// меняешь файл — браузер обновляется автоматически.
//
// Запуск: npm run dev (из этой папки) или npm run web (из корня проекта)
// =====================================================================

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Плагин для поддержки JSX/TSX и React-специфики (Fast Refresh).
  plugins: [react()],

  server: {
    port: 5173,
    host: true,  // 0.0.0.0 — нужно для доступа снаружи Docker-контейнера.
    open: false,
    watch: {
      // Polling нужен на macOS с Docker Desktop — inotify туда не пробрасывается.
      usePolling: true,
    },
  },
});
