// =====================================================================
// GoodbyeScreen — финальный жест перед редиректом на /login.
//
// Полноэкранный экран на тёмном фоне (--night-0), единственный
// инвертированный экран в продукте помимо AnalyticsPage. Открывается
// автоматически после успешного logout из LogoutModal и принимает
// stats + имя пользователя через location.state (модалка уже знала
// эти числа из /auth/me/stats — повторный фетч после logout невозможен,
// cookie уже стёрта).
//
// Структура:
//   - status pill «сеанс завершён · HH:MM»
//   - крупный заголовок «До встречи, {Имя}.» + italic «Поток подождёт.»
//   - параграф с короткой сводкой поведения
//   - 4 stat-блока на тёмной карточке (прочитано / отложено / средний
//     вес / источников)
//   - primary-кнопка «Войти снова» → /login
//
// Если пользователь каким-то образом попал сюда залогиненным
// (прямой переход по URL без logout) — редиректим на «/».
// Если попал без stats (рефреш страницы) — показываем em-dash'и,
// экран всё равно рендерится корректно.
// =====================================================================

import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import type { UserStats } from '../components/LogoutModal/LogoutModal';
import { useT } from '../i18n';
import styles from './GoodbyeScreen.module.css';

interface GoodbyeLocationState {
  stats?: UserStats | null;
  name?: string;
}

/** «14:32» — час и минута сеанса в локальной таймзоне. */
function formatNow(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function GoodbyeScreen() {
  const { user } = useAuth();
  const { t } = useT();
  const navigate = useNavigate();
  const location = useLocation();

  // Если каким-то чудом мы здесь, а пользователь залогинен — это значит,
  // что человек руками вписал /goodbye. Возвращаем на ленту, чтобы не
  // вводить в заблуждение «вы вышли».
  if (user) {
    return <Navigate to="/" replace />;
  }

  // location.state — JSON-сериализуемый объект; TS об этом не знает,
  // приходится приводить вручную. Если null/undefined — фоллбек.
  const state = (location.state as GoodbyeLocationState | null) ?? {};
  const stats = state.stats ?? null;
  const name = state.name?.trim() || '';

  // Заголовок «До встречи, Имя.» — берём шаблон из словаря с подстановкой.
  const heading = t('goodbye.heading', { name: name || '' });

  // Короткая сводка поведения. Если stats нет — показываем нейтральный
  // вариант без чисел; шаблон один, числа подставляются (для RU это даёт
  // «5 дней / 5 материалов» без склонений — компромисс в пользу единого
  // словарного ключа против polyglot-pluralization).
  const summary = stats
    ? t('goodbye.body', {
        days: stats.daysActive,
        articles: stats.articlesRead,
        saved: stats.savedCount,
      })
    : t('goodbye.subheading');

  return (
    <div className={styles.screen}>
      {/* Декоративные flow-линии в углу — намёк на «поток».
          SVG лежит inline, чтобы не тащить отдельный ассет. */}
      <svg
        className={styles.flowLines}
        viewBox="0 0 400 400"
        fill="none"
        aria-hidden
      >
        <path
          d="M0 80 Q 100 60, 200 100 T 400 80"
          stroke="currentColor"
          strokeWidth="1"
        />
        <path
          d="M0 140 Q 100 120, 200 160 T 400 140"
          stroke="currentColor"
          strokeWidth="1"
        />
        <path
          d="M0 200 Q 100 180, 200 220 T 400 200"
          stroke="currentColor"
          strokeWidth="1"
        />
        <path
          d="M0 260 Q 100 240, 200 280 T 400 260"
          stroke="currentColor"
          strokeWidth="1"
        />
      </svg>

      <div className={styles.content}>
        {/* ── Status pill ──────────────────────────────────────── */}
        <div className={styles.statusPill}>
          <span className={styles.statusDot} aria-hidden />
          {t('goodbye.status', { time: formatNow() })}
        </div>

        {/* ── Заголовок ────────────────────────────────────────── */}
        <h1 className={styles.heading}>
          {heading}
          <br />
          <span className={styles.headingItalic}>{t('goodbye.subheading')}</span>
        </h1>

        {/* ── Italic-параграф ──────────────────────────────────── */}
        <p className={styles.summary}>{summary}</p>

        {/* ── Stats strip ──────────────────────────────────────── */}
        <div className={styles.stats}>
          <StatBox
            value={stats?.articlesRead}
            label={t('goodbye.stats.read')}
          />
          <StatBox
            value={stats?.savedCount}
            label={t('goodbye.stats.saved')}
          />
          <StatBox
            value={stats === null ? undefined : stats.avgSourceWeight.toFixed(2)}
            label={t('goodbye.stats.avgWeight')}
          />
          <StatBox
            value={stats?.sourcesCount}
            label={t('profile.stats.sources')}
          />
        </div>

        {/* ── Кнопка ───────────────────────────────────────────── */}
        <button
          type="button"
          className={styles.primaryBtn}
          onClick={() => navigate('/login')}
        >
          {t('goodbye.signInAgain')}
        </button>

        {/* ── Foot ─────────────────────────────────────────────── */}
        <footer className={styles.foot}>
          {t('goodbye.foot')}
        </footer>
      </div>
    </div>
  );
}

function StatBox({
  value,
  label,
}: {
  value: number | string | undefined;
  label: string;
}) {
  const display = value === undefined ? '—' : String(value);
  return (
    <div className={styles.statBox}>
      <div className={styles.statBoxValue}>{display}</div>
      <div className={styles.statBoxLabel}>{label}</div>
    </div>
  );
}
