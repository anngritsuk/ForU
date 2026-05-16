// =====================================================================
// Sidebar — боковая навигация.
//
// Точная реализация макета /preview/14-sidebar.html:
//   - Лого ForU вверху (мини-логотип + словесная метка)
//   - Группа «Основное»: Лента, Сохранённое
//   - Группа «Темы»: динамический список с ember-индикаторами веса
//   - Группа «Управление»: Источники, Аналитика
//   - Профиль пользователя внизу
//
// Активный пункт подсвечивается на основе текущего URL (useLocation).
// ====================================================================

import { NavLink, useLocation } from 'react-router-dom';
import styles from './Sidebar.module.css';

/**
 * Темы пользователя — пока хардкодом для предзащиты.
 * После подключения API будут грузиться из /api/interests.
 */
const MOCK_TOPICS = [
  { name: 'Машинное обучение', weight: 0.85 },
  { name: 'Дизайн', weight: 0.62 },
  { name: 'Экономика', weight: 0.40 },
  { name: 'Политика', weight: 0.15 },
];

/**
 * Маппинг веса темы → CSS-класс модификатор для точки-индикатора.
 * Чем выше вес — тем «горячее» точка (от пустой до плотной ember).
 */
function topicDotClass(weight: number): string {
  if (weight >= 0.7) return styles.dotHot;
  if (weight >= 0.4) return styles.dotMid;
  if (weight >= 0.2) return styles.dotLow;
  return styles.dotCold;
}

export default function Sidebar() {
  // Получаем текущий путь, чтобы понимать, какой пункт активен.
  const location = useLocation();

  return (
    <aside className={styles.sidebar}>
      {/* ── Лого ─────────────────────────────────────────────── */}
      <div className={styles.brand}>
        <img src="/logo-mark.svg" alt="" className={styles.logoMark} />
        <div className={styles.wordmark}>ForU</div>
      </div>

      {/* ── Основное ─────────────────────────────────────────── */}
      <nav className={styles.nav}>
        <NavLink
          to="/"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
          end
        >
          <span className={styles.navIcon}>⊜</span>
          <span>Лента</span>
          <span className={styles.navCount}>128</span>
        </NavLink>

        <NavLink
          to="/saved"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>⌖</span>
          <span>Сохранённое</span>
          <span className={styles.navCount}>14</span>
        </NavLink>
      </nav>

      {/* ── Темы ─────────────────────────────────────────────── */}
      <div className={styles.sectionLabel}>Темы</div>
      <nav className={styles.nav}>
        {MOCK_TOPICS.map((topic) => (
          <a
            key={topic.name}
            href="#"
            className={styles.navItem}
            // Тут пока без роутинга — фильтр по теме реализуем позже.
            onClick={(e) => e.preventDefault()}
          >
            <span className={`${styles.topicDot} ${topicDotClass(topic.weight)}`}>●</span>
            <span>{topic.name}</span>
          </a>
        ))}
      </nav>

      {/* ── Управление ───────────────────────────────────────── */}
      <div className={styles.sectionLabel}>Управление</div>
      <nav className={styles.nav}>
        <NavLink
          to="/sources"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>⌥</span>
          <span>Источники</span>
          <span className={styles.navCount}>23</span>
        </NavLink>

        <NavLink
          to="/analytics"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>⊞</span>
          <span>Аналитика</span>
        </NavLink>

        <NavLink
          to="/interests"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>◐</span>
          <span>Профиль интересов</span>
        </NavLink>
      </nav>

      {/* Распорка — толкает профиль вниз сайдбара. */}
      <div className={styles.spacer} />

      {/* ── Профиль пользователя ─────────────────────────────── */}
      <div className={styles.profile} title="Открыть профиль">
        <div className={styles.avatar}>АК</div>
        <div className={styles.profileMeta}>
          <div className={styles.profileName}>Анна Ковалёва</div>
          <div className={styles.profileEmail}>anna@kova.dev</div>
        </div>
        <span className={styles.profileCog}>⚙</span>
      </div>
    </aside>
  );
}
