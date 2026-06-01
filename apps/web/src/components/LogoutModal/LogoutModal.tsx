// =====================================================================
// LogoutModal — подтверждение выхода из аккаунта.
//
// Открывается из Sidebar (иконка ⎋) и из таба «Безопасность» в профиле
// (ProfilePage пока в TODO). Внутри:
//
//   1. Шапка с иконкой, заголовком «Выйти из ForU?» и italic-подзаголовком,
//      объясняющим, что данные пользователя на сервере останутся.
//   2. Summary-плашка с 4 stat-блоками (дней / материалов / источников /
//      средний вес). Данные тянутся из GET /auth/me/stats при открытии.
//   3. Опции: «Запомнить email» (на следующий вход подставит email в форму)
//      и «Очистить локальный кэш» (стереть localStorage/sessionStorage).
//   4. Подвал: ghost «Остаться» (закрывает) + primary «Выйти» (выполняет).
//
// Flow при «Выйти»:
//   - сохраняем email в localStorage, если выбрано «Запомнить»;
//   - чистим storage, если выбрана соответствующая опция (исключение —
//     ключ rememberedEmail, его перезаписываем после чистки);
//   - вызываем useAuth().logout() (POST /auth/logout + setUser(null));
//   - navigate('/goodbye') с передачей stats через location.state, чтобы
//     прощальный экран показал те же числа без повторного запроса.
//
// Принципиально: stats фетчатся ДО logout. После logout cookie нет — и
// GET /auth/me/stats вернул бы 401.
// =====================================================================

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from '../Modal/Modal';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import styles from './LogoutModal.module.css';

/** Ответ GET /auth/me/stats — должен совпадать с бэком (apps/api/src/routes/auth.ts). */
export interface UserStats {
  daysActive: number;
  articlesRead: number;
  sourcesCount: number;
  avgSourceWeight: number;
  savedCount: number;
}

/** Ключ в localStorage для опции «Запомнить email». Также читается LoginPage. */
const REMEMBERED_EMAIL_KEY = 'foru.rememberedEmail';

interface LogoutModalProps {
  open: boolean;
  onClose: () => void;
}

export default function LogoutModal({ open, onClose }: LogoutModalProps) {
  const { user, logout } = useAuth();
  const { t } = useT();
  const navigate = useNavigate();

  const [stats, setStats] = useState<UserStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  // Чекбоксы. Дефолты — как в макете:
  //   - «Запомнить email» включён (UX-удобство, безопасно)
  //   - «Очистить кэш» выключен (агрессивная опция)
  const [rememberEmail, setRememberEmail] = useState(true);
  const [clearCache, setClearCache] = useState(false);
  // Спиннер на кнопке «Выйти» пока идёт logout-флоу.
  const [submitting, setSubmitting] = useState(false);

  // Подгружаем статистику при каждом открытии. Каждое открытие — новая
  // сводка (между открытиями пользователь мог прочитать ещё пару статей).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStatsLoading(true);
    api<UserStats>('/auth/me/stats')
      .then((data) => {
        if (!cancelled) setStats(data);
      })
      .catch((err) => {
        // 401 не ожидаем (модалка открывается только залогиненным),
        // но если бэк недоступен — просто покажем em-dash'и.
        console.error('[LogoutModal] /auth/me/stats failed:', err);
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  async function handleLogout() {
    setSubmitting(true);
    try {
      // 1. Решаем, что делать с локальным хранилищем — ДО запоминания email.
      //    Иначе пользователь, выбравший обе опции, потеряет email.
      if (clearCache) {
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch {
          // Storage может быть недоступен (private mode / quotas) — не критично.
        }
      }
      // 2. Запоминаем email после возможной чистки, чтобы он точно остался.
      if (rememberEmail && user?.email) {
        try {
          localStorage.setItem(REMEMBERED_EMAIL_KEY, user.email);
        } catch {
          // То же — storage недоступен, пропускаем.
        }
      } else if (!rememberEmail) {
        // Опция явно выключена — стираем сохранённое значение.
        try {
          localStorage.removeItem(REMEMBERED_EMAIL_KEY);
        } catch {
          // ignore
        }
      }

      // 3. Стирание серверной cookie. После этого user становится null —
      //    но мы уже на странице /goodbye, защищённые роуты нам не помешают.
      const name = user?.name ?? '';
      await logout();

      // 4. Передаём stats и имя на /goodbye через location.state.
      //    Альтернатива — отдельный фетч на /goodbye — не годится: cookie
      //    уже стёрт, /auth/me/stats вернёт 401.
      navigate('/goodbye', { replace: true, state: { stats, name } });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={submitting ? () => {} : onClose} ariaLabel={t('logout.modal.title')}>
      <div className={styles.container}>
        {/* ── Шапка ────────────────────────────────────────────── */}
        <header className={styles.header}>
          <div className={styles.icon} aria-hidden>
            ⎋
          </div>
          <div className={styles.headerText}>
            <h2 className={styles.title}>{t('logout.modal.title')}</h2>
            <p className={styles.subtitle}>{t('logout.modal.subtitle')}</p>
          </div>
        </header>

        {/* ── Stat-плашка ──────────────────────────────────────── */}
        <div className={styles.stats}>
          <Stat label={t('logout.modal.stats.days')} value={stats?.daysActive} loading={statsLoading} />
          <Stat label={t('logout.modal.stats.articles')} value={stats?.articlesRead} loading={statsLoading} />
          <Stat label={t('logout.modal.stats.sources')} value={stats?.sourcesCount} loading={statsLoading} />
          <Stat
            label={t('logout.modal.stats.avgWeight')}
            value={
              stats === null
                ? undefined
                : stats.avgSourceWeight.toFixed(2)
            }
            loading={statsLoading}
          />
        </div>

        {/* ── Опции ────────────────────────────────────────────── */}
        <div className={styles.options}>
          <CheckboxRow
            checked={rememberEmail}
            onChange={setRememberEmail}
            label={t('logout.modal.opt.rememberEmail')}
          />
          <CheckboxRow
            checked={clearCache}
            onChange={setClearCache}
            label={t('logout.modal.opt.clearCache')}
          />
        </div>

        {/* ── Подвал ───────────────────────────────────────────── */}
        <footer className={styles.footer}>
          <span className={styles.hint}>{t('logout.modal.escHint')}</span>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.ghost}
              onClick={onClose}
              disabled={submitting}
            >
              {t('logout.modal.cancel')}
            </button>
            <button
              type="button"
              className={styles.primary}
              onClick={handleLogout}
              disabled={submitting}
            >
              {submitting ? t('common.loading') : t('logout.modal.confirm')}
            </button>
          </div>
        </footer>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Локальные мелкие компоненты — оставляем в этом же файле, потому что
// они не используются нигде кроме модалки.
// ─────────────────────────────────────────────────────────────────────

function Stat({
  label,
  value,
  loading,
}: {
  label: string;
  value: number | string | undefined;
  loading: boolean;
}) {
  // em-dash при загрузке или если бэк не ответил. Размер цифры одинаковый,
  // поэтому верстка не «прыгает» между состояниями.
  const display = loading || value === undefined ? '—' : String(value);
  return (
    <div className={styles.stat}>
      <div className={styles.statValue}>{display}</div>
      <div className={styles.statLabel}>{label}</div>
    </div>
  );
}

function CheckboxRow({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label className={`${styles.checkboxRow} ${checked ? styles.checkboxRowOn : ''}`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={styles.checkboxInput}
      />
      <span className={styles.checkboxBox} aria-hidden>
        {checked ? '✓' : ''}
      </span>
      <span className={styles.checkboxText}>
        <span className={styles.checkboxLabel}>{label}</span>
        {hint && <span className={styles.checkboxHint}>{hint}</span>}
      </span>
    </label>
  );
}
