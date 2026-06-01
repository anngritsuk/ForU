// =====================================================================
// Sidebar — боковая навигация.
//
// Точная реализация макета /preview/14-sidebar.html:
//   - Лого ForU вверху (мини-логотип + словесная метка)
//   - Группа «Основное»: Лента, Сохранённое
//   - Группа «Темы»: динамический список с ember-индикаторами веса
//   - Группа «Управление»: Источники, Аналитика, Профиль интересов
//   - Профиль пользователя внизу (пока хардкод — до подключения auth)
//
// Темы и счётчик источников — подгружаются из API при монтировании.
// Активный пункт подсвечивается на основе текущего URL (useLocation).
// ====================================================================

import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import LogoutModal from '../LogoutModal/LogoutModal';
import NotificationsBell from '../NotificationsBell/NotificationsBell';
import styles from './Sidebar.module.css';

/** Сколько верхних тем показывать в сайдбаре — больше не помещается. */
const TOPIC_LIMIT = 6;

/** Тип ответа GET /interests — соответствует модели TopicWeight на бэке. */
interface TopicWeightDoc {
  _id: string;
  topic: string;
  weight: number;
  explicit: boolean;
}

/** Тип ответа GET /sources — нужны только id'шники для подсчёта. */
interface SourceDoc {
  _id: string;
  active: boolean;
}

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

/**
 * Инициалы для аватара. Берём первые буквы первых двух слов имени.
 * «Анна Ковалёва» → «АК», «Анна» → «А», пусто → «?».
 */
function getInitials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

export default function Sidebar() {
  // Профиль текущего пользователя — для блока внизу сайдбара.
  // user не может быть null здесь: Sidebar рендерится только внутри
  // <ProtectedRoute>, который сам редиректит гостей на /login.
  // Но на всякий случай оставляем фоллбеки в JSX.
  const { user } = useAuth();
  const { t } = useT();
  const navigate = useNavigate();
  const location = useLocation();
  // Профильный блок — активен, когда мы на /profile. Подсвечиваем его
  // фоном --ember-50 как обычный пункт навигации.
  const profileActive = location.pathname.startsWith('/profile');

  // Темы пользователя — топ-6 по весу (сервер уже отдаёт отсортированный список).
  const [topics, setTopics] = useState<TopicWeightDoc[]>([]);
  // Количество активных источников — для бейджа возле пункта «Источники».
  const [sourcesCount, setSourcesCount] = useState<number | null>(null);
  // Количество сохранённых статей — для бейджа возле «Сохранённое».
  const [savedCount, setSavedCount] = useState<number | null>(null);
  // Модалка подтверждения выхода. Сам logout живёт внутри неё (после
  // сводки + опций «Запомнить email» / «Очистить кэш»), сайдбар только
  // открывает.
  const [logoutOpen, setLogoutOpen] = useState(false);

  // При монтировании дёргаем эндпоинты параллельно. Ошибки тихо
  // глушим — сайдбар должен оставаться работоспособным даже без сети.
  useEffect(() => {
    api<TopicWeightDoc[]>('/interests')
      .then((data) => setTopics(data.slice(0, TOPIC_LIMIT)))
      .catch((e) => console.error('[Sidebar] interests failed:', e));

    api<SourceDoc[]>('/sources')
      .then((data) => setSourcesCount(data.filter((s) => s.active).length))
      .catch((e) => console.error('[Sidebar] sources failed:', e));

    api<unknown[]>('/saved')
      .then((data) => setSavedCount(data.length))
      .catch((e) => console.error('[Sidebar] saved failed:', e));
  }, []);

  return (
    <aside className={styles.sidebar}>
      {/* ── Лого ─────────────────────────────────────────────── */}
      {/*
         Bell-иконка справа от wordmark — канал «inapp» из ProfilePage таб
         «Уведомления». Сам bell держит свой стейт открытости и dropdown'а
         с уведомлениями. Контейнер `.container` внутри bell использует
         margin-left:auto, поэтому отжимается в правый край brand-блока.
      */}
      <div className={styles.brand}>
        <img src="/logo-mark.svg" alt="" className={styles.logoMark} />
        <div className={styles.wordmark}>ForU</div>
        <NotificationsBell />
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
          <span>{t('sidebar.feed')}</span>
        </NavLink>

        <NavLink
          to="/saved"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>⌖</span>
          <span>{t('sidebar.saved')}</span>
          {/* Бейдж появляется только когда есть что показать — пустой счётчик
              визуально шумит и сбивает с толку в свежем аккаунте. */}
          {savedCount !== null && savedCount > 0 && (
            <span className={styles.navCount}>{savedCount}</span>
          )}
        </NavLink>
      </nav>

      {/* ── Темы ─────────────────────────────────────────────── */}
      {/*
         Секцию показываем только если у пользователя уже накопились
         темы. Иначе — лишний пустой заголовок «Темы» сразу выдаёт
         пустоту, что в свежем аккаунте выглядит сломанным.
      */}
      {topics.length > 0 && (
        <>
          <div className={styles.sectionLabel}>{t('sidebar.topics')}</div>
          <nav className={styles.nav}>
            {topics.map((topic) => (
              <a
                key={topic._id}
                href="#"
                className={styles.navItem}
                // Фильтр ленты по теме реализуем позже — пока не даём навигироваться.
                onClick={(e) => e.preventDefault()}
                title={t('sidebar.topicWeightTitle', { weight: topic.weight.toFixed(1) })}
              >
                <span className={`${styles.topicDot} ${topicDotClass(topic.weight)}`}>
                  ●
                </span>
                <span>{topic.topic}</span>
              </a>
            ))}
          </nav>
        </>
      )}

      {/* ── Управление ───────────────────────────────────────── */}
      <div className={styles.sectionLabel}>{t('sidebar.management')}</div>
      <nav className={styles.nav}>
        <NavLink
          to="/sources"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>⌥</span>
          <span>{t('sidebar.sources')}</span>
          {sourcesCount !== null && (
            <span className={styles.navCount}>{sourcesCount}</span>
          )}
        </NavLink>

        <NavLink
          to="/analytics"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>⊞</span>
          <span>{t('sidebar.analytics')}</span>
        </NavLink>

        <NavLink
          to="/interests"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.navItemActive : ''}`
          }
        >
          <span className={styles.navIcon}>◐</span>
          <span>{t('sidebar.interests')}</span>
        </NavLink>
      </nav>

      {/* Распорка — толкает профиль вниз сайдбара. */}
      <div className={styles.spacer} />

      {/* ── Профиль пользователя ─────────────────────────────── */}
      {/*
         Имя и email — из AuthContext (берёт их из /auth/me при загрузке).
         Сам блок (аватар + имя + email) — кликабельный, ведёт на /profile.
         Активное состояние подсвечивается фоном --ember-50 / --bord-50 как
         обычный пункт навигации. Кнопка ⎋ справа открывает LogoutModal —
         подтверждение, сводка статистики, опции «Запомнить email» /
         «Очистить кэш», а уже оттуда уходит POST /auth/logout и
         редирект на /goodbye.
      */}
      <div className={`${styles.profile} ${profileActive ? styles.profileActive : ''}`}>
        <button
          type="button"
          onClick={() => navigate('/profile')}
          className={styles.profileMain}
          aria-label={t('sidebar.profileOpen')}
          aria-current={profileActive ? 'page' : undefined}
        >
          <div className={styles.avatar}>{getInitials(user?.name)}</div>
          <div className={styles.profileMeta}>
            <div className={styles.profileName}>{user?.name ?? t('sidebar.guest')}</div>
            <div className={styles.profileEmail}>{user?.email ?? ''}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setLogoutOpen(true)}
          className={styles.profileLogout}
          title={t('sidebar.logout')}
          aria-label={t('sidebar.logout')}
        >
          ⎋
        </button>
      </div>

      <LogoutModal open={logoutOpen} onClose={() => setLogoutOpen(false)} />
    </aside>
  );
}
