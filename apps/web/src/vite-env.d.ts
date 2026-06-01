// =====================================================================
// Декларации типов для Vite — должны лежать в src и попадать в include
// из tsconfig.json. Без этого файла TypeScript-сервер красным
// подчёркивает каждый `import styles from './X.module.css'` и каждое
// обращение к `import.meta.env`.
//
// `vite/client` — стандартная декларация из пакета vite. В ней уже
// описаны *.module.css (как `Record<string, string>`), *.svg, ?raw,
// ?url, import.meta.env.* и прочие vite-специфичные типы.
// =====================================================================

/// <reference types="vite/client" />
