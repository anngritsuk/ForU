// =====================================================================
// ProfilePage — экран профиля пользователя.
//
// Открывается кликом по профильному блоку в подвале сайдбара. Структура
// по разделу 6.8 CLAUDE.md:
//   1. Шапка-крошки с метаданными аккаунта (ID, дата регистрации)
//   2. Header card — большой аватар, имя, email, 4 stat-блока, flow-линии
//   3. 4 таба: Аккаунт / Чтение / Уведомления / Безопасность
//
// Что РЕАЛЬНО работает на бэке:
//   - Смена имени (PATCH /auth/me)
//   - Смена пароля (POST /auth/password) — отдельная модалка
//   - Удаление аккаунта (DELETE /auth/me) — отдельная модалка
//   - Выход (через LogoutModal, переиспользуем)
//
//   - Список активных сессий (GET /auth/sessions, DELETE /auth/sessions/:id) —
//     показывает все живые `Session` пользователя, текущая помечена тэгом
//     «Активна», у остальных есть «Завершить» (оптимистичное удаление).
//
// Все основные функции таба реально работают:
//   - Язык — собственный i18n-словарь (apps/web/src/i18n/), мгновенная
//     смена RU/EN.
//   - Тема — собственный ThemeProvider (apps/web/src/theme/),
//     paper / ink / auto, проставляет data-theme на <html>.
//   - Часовой пояс — используется в cron'ах уведомлений
//     (services/notifications.ts → getLocalTime).
//   - Таб «Чтение» — все 5 настроек (dailyGoal/readingTime/recalcWindowDays/
//     hideRead + quietTopics) сохраняются; recalcWindowDays и hideRead
//     реально влияют на ранжирование. Бэйдж «в разработке» остаётся
//     только у dailyGoal и readingTime — они задел для бокового виджета
//     и time-of-day boost'а в формуле.
//   - Таб «Уведомления» — 4 триггера, 3 канала, реальный SMTP.
//   - 2FA — TOTP + 10 backup-кодов, RFC 6238.
// =====================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { DEFAULT_PREFERENCES, useAuth, type UserPreferences } from '../auth/AuthContext';
import { STARTER_TOPICS } from '../data/starterTopics';
import LogoutModal from '../components/LogoutModal/LogoutModal';
import ChangePasswordModal from '../components/ChangePasswordModal/ChangePasswordModal';
import DeleteAccountModal from '../components/DeleteAccountModal/DeleteAccountModal';
import EnableTwoFactorModal from '../components/TwoFactorModals/EnableTwoFactorModal';
import DisableTwoFactorModal from '../components/TwoFactorModals/DisableTwoFactorModal';
import RegenerateBackupCodesModal from '../components/TwoFactorModals/RegenerateBackupCodesModal';
import SegmentedControl from '../components/SegmentedControl/SegmentedControl';
import type { UserStats } from '../components/LogoutModal/LogoutModal';
import { ApiError } from '../api/client';
import { useT, formatRelativeTime } from '../i18n';
import styles from './ProfilePage.module.css';

type Tab = 'account' | 'reading' | 'notifications' | 'security';

// Лейблы табов теперь через ключи перевода — реальный label берём через t()
// в JSX, чтобы переключение языка не требовало пересоздания массива.
const TABS: Array<{ id: Tab; key: string; icon: string }> = [
  { id: 'account', key: 'profile.tabs.account', icon: '◔' },
  { id: 'reading', key: 'profile.tabs.reading', icon: '◇' },
  { id: 'notifications', key: 'profile.tabs.notifications', icon: '◍' },
  { id: 'security', key: 'profile.tabs.security', icon: '⛨' },
];

function getInitials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

export default function ProfilePage() {
  const { user } = useAuth();
  const { t } = useT();
  const [tab, setTab] = useState<Tab>('account');
  const [stats, setStats] = useState<UserStats | null>(null);

  // Тянем сводку при монтировании — это те же 4 числа, что в LogoutModal.
  // Один эндпоинт, один Promise — никаких лесенок.
  useEffect(() => {
    api<UserStats>('/auth/me/stats')
      .then(setStats)
      .catch((err) => console.error('[ProfilePage] /auth/me/stats failed:', err));
  }, []);

  // ID и дата регистрации — выводим в шапке. ID — это user.id (ObjectId
  // из Mongo); дату /auth/me пока не возвращает, поэтому показываем «—».
  // При желании добавить createdAt в /auth/me — пометка для расширения.
  const accountMeta = useMemo(() => {
    return {
      shortId: user?.id ? user.id.slice(-8) : '—',
    };
  }, [user]);

  return (
    <div className={styles.page}>
      {/* ── Крошки + meta ────────────────────────────────────── */}
      <div className={styles.breadcrumbs}>
        <Link to="/" className={styles.breadcrumbsLink}>{t('sidebar.feed')}</Link>
        <span className={styles.breadcrumbsSep}>·</span>
        <span className={styles.breadcrumbsCurrent}>{t('profile.title')}</span>
        <span className={styles.breadcrumbsSep}>·</span>
        <span className={styles.breadcrumbsCurrent}>
          {(() => {
            const cur = TABS.find((tt) => tt.id === tab);
            return cur ? t(cur.key) : '';
          })()}
        </span>
        <div className={styles.breadcrumbsRight}>
          <span className={styles.metaLabel}>ID</span>
          <span className={styles.metaValue}>{accountMeta.shortId}</span>
        </div>
      </div>

      {/* ── Header card ──────────────────────────────────────── */}
      <header className={styles.headerCard}>
        {/* Декоративные flow-линии в правом верхнем углу. */}
        <svg
          className={styles.flowLines}
          viewBox="0 0 400 200"
          aria-hidden
        >
          <path d="M0 40 Q 100 20, 200 60 T 400 40" stroke="currentColor" strokeWidth="1" fill="none" />
          <path d="M0 80 Q 100 60, 200 100 T 400 80" stroke="currentColor" strokeWidth="1" fill="none" />
          <path d="M0 120 Q 100 100, 200 140 T 400 120" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>

        <div className={styles.headerLeft}>
          <div className={styles.avatar}>{getInitials(user?.name)}</div>
          <div className={styles.headerText}>
            <h1 className={styles.name}>{user?.name ?? '—'}</h1>
            <div className={styles.email}>{user?.email ?? ''}</div>
          </div>
        </div>

        <div className={styles.headerStats}>
          <HeaderStat label={t('profile.stats.days')} value={stats?.daysActive} />
          <HeaderStat label={t('profile.stats.articles')} value={stats?.articlesRead} />
          <HeaderStat label={t('profile.stats.sources')} value={stats?.sourcesCount} />
          <HeaderStat
            label={t('profile.stats.avgWeight')}
            value={stats === null ? undefined : stats.avgSourceWeight.toFixed(2)}
          />
        </div>
      </header>

      {/* ── Табы ─────────────────────────────────────────────── */}
      <nav className={styles.tabs} role="tablist" aria-label={t('profile.title')}>
        {TABS.map((tab2) => (
          <button
            key={tab2.id}
            role="tab"
            aria-selected={tab === tab2.id}
            className={`${styles.tab} ${tab === tab2.id ? styles.tabActive : ''}`}
            onClick={() => setTab(tab2.id)}
          >
            <span className={styles.tabIcon} aria-hidden>{tab2.icon}</span>
            {t(tab2.key)}
          </button>
        ))}
      </nav>

      {/* ── Содержимое таба ──────────────────────────────────── */}
      <div className={styles.tabContent}>
        {tab === 'account' && <AccountTab />}
        {tab === 'reading' && <ReadingTab />}
        {tab === 'notifications' && <NotificationsTab />}
        {tab === 'security' && <SecurityTab />}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Header stat
// ─────────────────────────────────────────────────────────────────────

function HeaderStat({
  label,
  value,
}: {
  label: string;
  value: number | string | undefined;
}) {
  const display = value === undefined ? '—' : String(value);
  return (
    <div className={styles.headerStat}>
      <div className={styles.headerStatValue}>{display}</div>
      <div className={styles.headerStatLabel}>{label}</div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Settings row: label + control + optional description / draft badge
// ─────────────────────────────────────────────────────────────────────

function Row({
  label,
  description,
  draft,
  children,
}: {
  label: string;
  description?: string;
  draft?: boolean;
  children: React.ReactNode;
}) {
  const { t } = useT();
  return (
    <div className={styles.row}>
      <div className={styles.rowMeta}>
        <div className={styles.rowLabelWrap}>
          <span className={styles.rowLabel}>{label}</span>
          {draft && <span className={styles.draftBadge}>{t('common.in_development')}</span>}
        </div>
        {description && <p className={styles.rowDescription}>{description}</p>}
      </div>
      <div className={styles.rowControl}>{children}</div>
    </div>
  );
}

function Card({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.card}>
      {title && <h2 className={styles.cardTitle}>{title}</h2>}
      <div className={styles.cardBody}>{children}</div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Account tab.
//
// Имя — отдельным flow (PATCH /auth/me) с явной кнопкой «Сохранить».
// language / theme / timezone — через preferences с debounced PATCH 400 мс,
// тем же UX, что у ReadingTab: тыкнул, через долю секунды появилось
// «сохранено». Все три РЕАЛЬНО влияют на UI / поведение: language через
// i18n-словарь (apps/web/src/i18n/), theme через data-theme на <html>
// (apps/web/src/theme/), timezone в cron'ах уведомлений
// (services/notifications.ts → getLocalTime).
//
// Email — отдельный 3-фазный flow: «Сменить» → форма «новый email +
// текущий пароль» → подтверждение по ссылке из письма
// (POST /auth/email/change-request + POST /auth/email/confirm).
// ─────────────────────────────────────────────────────────────────────

/**
 * Состояние формы смены email.
 *
 *  - 'idle'           — показываем текущий адрес + кнопку «Сменить».
 *  - 'editing'        — раскрыта инлайн-форма (новый email + текущий пароль).
 *  - 'pending-confirm'— форма отправлена, бэк выпустил токен и залогировал
 *                       письмо. Показываем сообщение «проверьте письмо на …».
 *                       Состояние держим до тех пор, пока user.email не
 *                       обновится (после подтверждения через ConfirmEmailPage,
 *                       AuthContext подменит user в setUser и эффект ниже
 *                       сбросит фазу обратно в 'idle').
 */
type EmailPhase = 'idle' | 'editing' | 'pending-confirm';

function AccountTab() {
  const { user, updateProfile, updatePreferences, requestEmailChange } = useAuth();
  const { t } = useT();
  const [name, setName] = useState(user?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  // Локальное состояние формы смены email. Не хранится на сервере —
  // если перезагрузить страницу, форма закроется. Это намеренно: токен в
  // письме всё равно живёт независимо, открыть и подтвердить можно из
  // любой вкладки. На UI ничего не теряется (после подтверждения
  // увидим обновлённый user.email в шапке).
  const [emailPhase, setEmailPhase] = useState<EmailPhase>('idle');
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailSubmitting, setEmailSubmitting] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  /** Адрес, на который ушло письмо. Показываем в pending-confirm-состоянии. */
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  // Когда user.email обновляется (пользователь нажал на ссылку из письма
  // и ConfirmEmailPage положил нового user в стейт через AuthContext) —
  // сбрасываем форму. Без этого pending-блок висел бы навсегда.
  useEffect(() => {
    if (emailPhase === 'pending-confirm' && pendingEmail && user?.email === pendingEmail) {
      setEmailPhase('idle');
      setPendingEmail(null);
      setNewEmail('');
      setEmailPassword('');
      setEmailError(null);
    }
  }, [user?.email, emailPhase, pendingEmail]);

  const serverPrefs = user?.preferences ?? DEFAULT_PREFERENCES;
  const [local, setLocal] = useState<UserPreferences>(serverPrefs);
  const [prefsStatus, setPrefsStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [prefsError, setPrefsError] = useState<string | null>(null);

  // Часовой пояс берётся из браузера один раз при монтировании. Сохраняем
  // его на сервере (preferences.timezone) — задел: в будущем уведомления
  // могут идти по локальному 08:00 пользователя, а не глобальному UTC.
  // Если пользователь поменял зону системно — он увидит обновление при
  // следующем монтировании компонента (это редкая операция).
  const browserTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  }, []);

  // Синхронизация server → local при обновлении user (например, после
  // первого /auth/me или после PATCH'а из другого таба).
  const serverPrefsKey = JSON.stringify(serverPrefs);
  useEffect(() => {
    setLocal(serverPrefs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverPrefsKey]);

  // Однократное закрепление часового пояса: если на сервере пусто, а у
  // браузера есть значение — отправляем PATCH. Так профиль авторегается на
  // первую же зону, в которой пользователь зашёл. Меньше «—» в шапке аккаунта.
  useEffect(() => {
    if (!user) return;
    if (!browserTz) return;
    if (serverPrefs.timezone === browserTz) return;
    if (serverPrefs.timezone) return; // пользователь уже что-то сохранил — не перетираем.
    updatePreferences({ timezone: browserTz }).catch((err) => {
      console.error('[AccountTab] auto-save timezone failed:', err);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, browserTz, serverPrefs.timezone]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
    };
  }, []);

  const schedulePrefsPatch = useCallback(
    (patch: Partial<UserPreferences>, optimistic: UserPreferences) => {
      setLocal(optimistic);
      setPrefsStatus('saving');
      setPrefsError(null);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(async () => {
        try {
          await updatePreferences(patch);
          setPrefsStatus('saved');
          if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
          savedFlashRef.current = setTimeout(() => setPrefsStatus('idle'), 2000);
        } catch (err) {
          setLocal(serverPrefs);
          setPrefsStatus('error');
          if (err instanceof ApiError) {
            try {
              const parsed = JSON.parse(err.body) as { error?: string };
              setPrefsError(parsed.error ?? t('common.saveError'));
            } catch {
              setPrefsError(t('common.saveError'));
            }
          } else {
            setPrefsError(t('common.networkError'));
          }
        }
      }, PREFERENCES_DEBOUNCE_MS);
    },
    [updatePreferences, serverPrefs, t]
  );

  const dirty = name.trim() !== (user?.name ?? '').trim();

  async function handleSave() {
    if (!dirty || saving) return;
    setError(null);
    setSaving(true);
    try {
      await updateProfile({ name });
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('common.saveError'));
        } catch {
          setError(t('common.saveError'));
        }
      } else {
        setError(t('common.networkError'));
      }
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    setName(user?.name ?? '');
    setError(null);
  }

  function handleEmailCancel() {
    setEmailPhase('idle');
    setNewEmail('');
    setEmailPassword('');
    setEmailError(null);
  }

  // Простая валидация на стороне формы — отсеять явный мусор до отправки.
  // Серверная регулярка та же; здесь — чтобы не показывать «введите корректный
  // email» через round-trip и не дёргать бэк впустую.
  const normalizedNewEmail = newEmail.trim().toLowerCase();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedNewEmail);
  const isSameAsCurrent = normalizedNewEmail === (user?.email ?? '');
  const canSubmitEmail =
    emailPhase === 'editing' &&
    emailValid &&
    !isSameAsCurrent &&
    emailPassword.length > 0 &&
    !emailSubmitting;

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmitEmail) return;
    setEmailError(null);
    setEmailSubmitting(true);
    try {
      const res = await requestEmailChange(normalizedNewEmail, emailPassword);
      setPendingEmail(res.newEmail);
      setEmailPhase('pending-confirm');
      // Пароль из стейта вычищаем сразу — нет смысла держать его в памяти
      // дольше, чем нужно для запроса.
      setEmailPassword('');
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setEmailError(parsed.error ?? t('profile.account.email.errors.taken'));
        } catch {
          setEmailError(t('profile.account.email.errors.taken'));
        }
      } else {
        setEmailError(t('common.networkError'));
      }
    } finally {
      setEmailSubmitting(false);
    }
  }

  const displayTz = local.timezone || browserTz || '—';

  return (
    <>
      <Card>
        <Row label={t('profile.account.name.label')}>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={styles.textInput}
            maxLength={80}
          />
        </Row>

        <Row label={t('profile.account.email.label')}>
          {emailPhase === 'idle' && (
            <div className={styles.emailRow}>
              <span className={styles.emailValue}>{user?.email ?? ''}</span>
              <span className={styles.tagSuccess}>{t('profile.account.email.confirmed')}</span>
              <button
                type="button"
                className={styles.ghostBtn}
                onClick={() => {
                  setEmailPhase('editing');
                  setEmailError(null);
                }}
                style={{ marginLeft: 'auto' }}
              >
                {t('profile.account.email.change')}
              </button>
            </div>
          )}

          {emailPhase === 'editing' && (
            <form
              onSubmit={handleEmailSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 320 }}
            >
              <span className={styles.emailValue} style={{ color: 'var(--ink-3)' }}>
                {user?.email ?? ''}
              </span>
              <input
                type="email"
                value={newEmail}
                onChange={(e) => {
                  setNewEmail(e.target.value);
                  setEmailError(null);
                }}
                placeholder={t('profile.account.email.newLabel')}
                autoComplete="email"
                className={styles.textInput}
                style={{ width: '100%' }}
                maxLength={254}
              />
              <input
                type="password"
                value={emailPassword}
                onChange={(e) => {
                  setEmailPassword(e.target.value);
                  setEmailError(null);
                }}
                placeholder={t('profile.account.email.passwordLabel')}
                autoComplete="current-password"
                className={styles.textInput}
                style={{ width: '100%' }}
              />
              {newEmail.length > 0 && !emailValid && (
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                  {t('profile.account.email.errors.invalid')}
                </span>
              )}
              {emailValid && isSameAsCurrent && (
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                  {t('profile.account.email.errors.sameEmail')}
                </span>
              )}
              {emailError && (
                <span style={{ fontSize: 12, color: 'var(--rust)' }}>{emailError}</span>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={handleEmailCancel}
                  disabled={emailSubmitting}
                >
                  {t('profile.account.email.cancel')}
                </button>
                <button
                  type="submit"
                  className={styles.primaryBtn}
                  disabled={!canSubmitEmail}
                >
                  {emailSubmitting ? t('common.loading') : t('profile.account.email.submit')}
                </button>
              </div>
            </form>
          )}

          {emailPhase === 'pending-confirm' && pendingEmail && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                background: 'var(--bg-sunken)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--r-md)',
                padding: '10px 14px',
                width: 320,
              }}
            >
              <span style={{ fontSize: 13, color: 'var(--ink-0)' }}>
                {t('profile.account.email.pending.body', { email: pendingEmail })}
              </span>
              <button
                type="button"
                className={styles.ghostBtn}
                onClick={handleEmailCancel}
                style={{ alignSelf: 'flex-start', marginTop: 4 }}
              >
                {t('profile.account.email.pending.again')}
              </button>
            </div>
          )}
        </Row>

        {/*
          Бейджи «в разработке» с языка и темы сняты: после подключения
          собственного i18n-словаря (apps/web/src/i18n/) выбор RU/EN
          реально подменяет UI-строки через useT(), а после подключения
          ThemeProvider (apps/web/src/theme/) выбор темы paper/ink/auto
          реально проставляет data-theme на <html> и переключает токены
          из tokens.css. Оба источника правды — User.preferences.* с
          синхронизацией через AuthContext + localStorage-фоллбек.
        */}
        <Row label={t('profile.account.language.label')}>
          <SegmentedControl
            value={local.language}
            onChange={(v) =>
              schedulePrefsPatch({ language: v }, { ...local, language: v })
            }
            options={[
              { value: 'ru', label: t('profile.account.language.ru') },
              { value: 'en', label: t('profile.account.language.en') },
            ]}
            ariaLabel={t('profile.account.language.label')}
          />
        </Row>

        <Row label={t('profile.account.theme.label')}>
          <SegmentedControl
            value={local.theme}
            onChange={(v) => schedulePrefsPatch({ theme: v }, { ...local, theme: v })}
            options={[
              { value: 'paper', label: t('profile.account.theme.paper'), icon: '☀' },
              { value: 'ink', label: t('profile.account.theme.ink'), icon: '☾' },
              { value: 'auto', label: t('profile.account.theme.auto'), icon: '◐' },
            ]}
            ariaLabel={t('profile.account.theme.label')}
          />
        </Row>

        <Row
          label={t('profile.account.timezone.label')}
          description={t('profile.account.timezone.detected', { tz: displayTz })}
        >
          <div className={styles.tzRow}>
            <span className={styles.monoValue}>{displayTz}</span>
            {browserTz && local.timezone && browserTz !== local.timezone && (
              <button
                type="button"
                className={styles.ghostBtn}
                onClick={() =>
                  schedulePrefsPatch(
                    { timezone: browserTz },
                    { ...local, timezone: browserTz }
                  )
                }
                title={browserTz}
              >
                {t('profile.account.timezone.update')}
              </button>
            )}
          </div>
        </Row>
      </Card>

      {(error || prefsError) && (
        <div role="alert" className={styles.errorBanner}>
          {error ?? prefsError}
        </div>
      )}

      <div className={styles.readingStatus}>
        {prefsStatus === 'saving' && (
          <span className={styles.statusSaving}>{t('common.saving')}</span>
        )}
        {prefsStatus === 'saved' && (
          <span className={styles.savedFlash}>{t('common.savedAck')}</span>
        )}
      </div>

      <footer className={styles.formFooter}>
        {savedFlash && <span className={styles.savedFlash}>{t('common.savedAck')}</span>}
        <div className={styles.formActions}>
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={handleReset}
            disabled={!dirty || saving}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handleSave}
            disabled={!dirty || saving}
          >
            {saving ? t('profile.account.name.saving') : t('profile.account.name.save')}
          </button>
        </div>
      </footer>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Reading tab — настройки таба «Чтение» (CLAUDE.md 6.8).
//
// Часть настроек реально влияет на бэк:
//   - recalcWindowDays — окно для taste-вектора (services/userTaste.ts)
//     и для распределения тем в аналитике (analytics/topic-distribution).
//   - hideRead         — фильтрация ленты от уже прочитанного (routes/feed.ts).
// Часть — задел для будущей интеграции в формулу, помечены «в разработке»:
//   - dailyGoal        — для боковой подсказки «5/6 за сегодня».
//   - readingTime      — для time-of-day boost.
//
// UX-протокол:
//   - Изменения сохраняются с дебаунсом 400 мс (как в InterestsPage слайдеры).
//     Это даёт «живой» отклик: тыкнул чип — через долю секунды появилось
//     «сохранено», без отдельной кнопки «Сохранить».
//   - Оптимистично обновляем локальное состояние, на ошибке откатываемся.
// ─────────────────────────────────────────────────────────────────────

/** Задержка перед PATCH'ем после последнего изменения. */
const PREFERENCES_DEBOUNCE_MS = 400;

function ReadingTab() {
  const { user, updatePreferences } = useAuth();
  const { t } = useT();
  // Локальная копия — нужна, чтобы UI отвечал мгновенно, не дожидаясь PATCH.
  // Источник правды — user.preferences; если null — берём дефолты.
  const serverPrefs = user?.preferences ?? DEFAULT_PREFERENCES;
  const [local, setLocal] = useState<UserPreferences>(serverPrefs);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Когда серверные prefs меняются извне (PATCH из другого места, обновление
  // /auth/me, переключение режима) — синхронизируем локальную копию. Сравнение
  // по JSON, потому что объект каждый раз новый: иначе useEffect бы стрелял
  // на каждый рендер.
  const serverPrefsKey = JSON.stringify(serverPrefs);
  useEffect(() => {
    setLocal(serverPrefs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverPrefsKey]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Сбрасываем активные таймеры при размонтировании, чтобы не словить
  // setState на отмонтированном компоненте.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
    };
  }, []);

  /**
   * Помечает поле как «изменённое», ставит дебаунс-таймер, по истечении
   * которого делает PATCH. На успехе на 2 сек включает индикатор «сохранено»,
   * на ошибке — откатывает локальный стейт к серверному значению.
   */
  const schedulePatch = useCallback(
    (patch: Partial<UserPreferences>, optimistic: UserPreferences) => {
      setLocal(optimistic);
      setStatus('saving');
      setErrorMsg(null);

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(async () => {
        try {
          await updatePreferences(patch);
          setStatus('saved');
          if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
          savedFlashRef.current = setTimeout(() => setStatus('idle'), 2000);
        } catch (err) {
          // Откатываем локальный стейт к серверному. Пользователь увидит
          // «сбросилось обратно» и поймёт, что что-то пошло не так — плюс
          // банер ошибки.
          setLocal(serverPrefs);
          setStatus('error');
          if (err instanceof ApiError) {
            try {
              const parsed = JSON.parse(err.body) as { error?: string };
              setErrorMsg(parsed.error ?? t('common.saveError'));
            } catch {
              setErrorMsg(t('common.saveError'));
            }
          } else {
            setErrorMsg(t('common.networkError'));
          }
        }
      }, PREFERENCES_DEBOUNCE_MS);
    },
    [updatePreferences, serverPrefs, t]
  );

  return (
    <>
      <Card>
        <Row
          label={t('profile.reading.dailyGoal.label')}
          description={t('profile.reading.dailyGoal.unit', { n: local.dailyGoal })}
          draft
        >
          <div className={styles.rangeWrap}>
            <input
              type="range"
              min={1}
              max={20}
              value={local.dailyGoal}
              onChange={(e) =>
                schedulePatch(
                  { dailyGoal: Number(e.target.value) },
                  { ...local, dailyGoal: Number(e.target.value) }
                )
              }
              className={styles.range}
            />
            <span className={styles.rangeValue}>{local.dailyGoal}</span>
          </div>
        </Row>

        <Row label={t('profile.reading.readingTime.label')} draft>
          <SegmentedControl
            value={local.readingTime}
            onChange={(v) =>
              schedulePatch({ readingTime: v }, { ...local, readingTime: v })
            }
            options={[
              { value: 'morning', label: t('profile.reading.readingTime.morning') },
              { value: 'day', label: t('profile.reading.readingTime.day') },
              { value: 'evening', label: t('profile.reading.readingTime.evening') },
            ]}
            ariaLabel={t('profile.reading.readingTime.label')}
          />
        </Row>

        <Row
          label={t('profile.reading.window.label')}
          description={t('profile.reading.window.hint')}
        >
          <SegmentedControl
            value={String(local.recalcWindowDays) as '7' | '30' | '90'}
            onChange={(v) => {
              const n = Number(v) as 7 | 30 | 90;
              schedulePatch({ recalcWindowDays: n }, { ...local, recalcWindowDays: n });
            }}
            options={[
              { value: '7', label: t('profile.reading.window.7') },
              { value: '30', label: t('profile.reading.window.30') },
              { value: '90', label: t('profile.reading.window.90') },
            ]}
            ariaLabel={t('profile.reading.window.label')}
          />
        </Row>

        <Row
          label={t('profile.reading.hideRead.label')}
          description={t('profile.reading.hideRead.hint')}
        >
          <ToggleSwitch
            checked={local.hideRead}
            onChange={(v) => schedulePatch({ hideRead: v }, { ...local, hideRead: v })}
          />
        </Row>
      </Card>

      <div className={styles.readingStatus}>
        {status === 'saving' && (
          <span className={styles.statusSaving}>{t('common.saving')}</span>
        )}
        {status === 'saved' && (
          <span className={styles.savedFlash}>{t('common.savedAck')}</span>
        )}
        {status === 'error' && (
          <span role="alert" className={styles.statusError}>
            {errorMsg ?? t('common.saveError')}
          </span>
        )}
      </div>

      <QuietTopicsSection />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Тихие темы — TopicWeight с muted=true (CLAUDE.md 6.8).
//
// Это та же сущность, что «удалённая тема» в InterestsPage (DELETE
// /interests/:topic ставит muted=true). Здесь просто другой UI-инициатор:
// можно добавить НОВУЮ тему в тихие, не имея её в активных. Восстановление
// — отдельный канал DELETE /interests/mute/:topic, не делает тему explicit
// (в отличие от POST /interests/explicit, который ещё и в активные тащит).
// ─────────────────────────────────────────────────────────────────────

interface MutedTopic {
  _id: string;
  topic: string;
  weight: number;
}

function QuietTopicsSection() {
  const { t } = useT();
  const [muted, setMuted] = useState<MutedTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingOpen, setAddingOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Грузим список один раз при монтировании. Свежий список после mute/unmute
  // получаем не из перезапроса, а оптимистичным обновлением — экономим
  // round-trip и UI не моргает.
  useEffect(() => {
    let cancelled = false;
    api<MutedTopic[]>('/interests/muted')
      .then((list) => {
        if (!cancelled) setMuted(list);
      })
      .catch((err) => {
        console.error('[QuietTopics] /interests/muted failed:', err);
        if (!cancelled) setError(t('common.saveError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Темы для подсказок — стартовый список минус то, что уже заглушено.
  // По клику чип сразу добавляется в muted (быстрый путь).
  const mutedSet = useMemo(
    () => new Set(muted.map((m) => m.topic.toLowerCase())),
    [muted]
  );
  const suggestions = useMemo(
    () => STARTER_TOPICS.filter((topic) => !mutedSet.has(topic.toLowerCase())),
    [mutedSet]
  );

  async function handleMute(topicRaw: string) {
    const topic = topicRaw.toLowerCase().trim();
    if (!topic || mutedSet.has(topic)) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await api<MutedTopic>('/interests/mute', {
        method: 'POST',
        body: { topic },
      });
      // Кладём свежую запись наверх — пользователь видит, что добавилось.
      setMuted((curr) => [created, ...curr.filter((m) => m.topic !== created.topic)]);
      setDraft('');
    } catch (err) {
      console.error('[QuietTopics] mute failed:', err);
      setError(t('profile.reading.muted.addError'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUnmute(topic: string) {
    // Оптимистично убираем чип, на ошибке возвращаем.
    const prev = muted;
    setMuted((curr) => curr.filter((m) => m.topic !== topic));
    setError(null);
    try {
      await api(`/interests/mute/${encodeURIComponent(topic)}`, { method: 'DELETE' });
    } catch (err) {
      console.error('[QuietTopics] unmute failed:', err);
      setMuted(prev);
      setError(t('profile.reading.muted.removeError'));
    }
  }

  function handleSubmitDraft(e: React.FormEvent) {
    e.preventDefault();
    handleMute(draft);
  }

  return (
    <Card title={t('profile.reading.muted.title')}>
      <p className={styles.cardHint}>{t('profile.reading.muted.hint')}</p>

      {loading ? (
        <span className={styles.muted}>{t('common.loading')}</span>
      ) : (
        <div className={styles.quietChips}>
          {muted.length === 0 && (
            <span className={styles.muted}>{t('profile.reading.muted.empty')}</span>
          )}
          {muted.map((m) => (
            <button
              key={m._id}
              type="button"
              className={styles.quietChip}
              onClick={() => handleUnmute(m.topic)}
              title={t('common.remove')}
            >
              {m.topic}
              <span className={styles.quietChipX} aria-hidden>×</span>
            </button>
          ))}

          {addingOpen ? (
            <form className={styles.quietAddForm} onSubmit={handleSubmitDraft}>
              <input
                type="text"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t('profile.reading.muted.addPlaceholder')}
                className={styles.quietInput}
                maxLength={80}
                disabled={submitting}
              />
              <button
                type="submit"
                className={styles.quietAddSubmit}
                disabled={submitting || draft.trim().length === 0}
              >
                {t('common.add')}
              </button>
              <button
                type="button"
                className={styles.quietAddCancel}
                onClick={() => {
                  setAddingOpen(false);
                  setDraft('');
                }}
                disabled={submitting}
              >
                {t('common.cancel')}
              </button>
            </form>
          ) : (
            <button
              type="button"
              className={styles.quietChipAdd}
              onClick={() => setAddingOpen(true)}
            >
              {t('profile.reading.muted.add')}
            </button>
          )}
        </div>
      )}

      {!loading && suggestions.length > 0 && (
        <div className={styles.quietSuggestions}>
          <span className={styles.quietSuggestionsLabel}>
            {t('profile.reading.muted.suggestions')}:
          </span>
          {suggestions.slice(0, 8).map((topic) => (
            <button
              key={topic}
              type="button"
              className={styles.quietSuggestion}
              onClick={() => handleMute(topic)}
              disabled={submitting}
              title={topic}
            >
              {topic}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className={styles.statusError} style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Notifications tab — настройки таба «Уведомления» (CLAUDE.md 6.8).
//
// Источник правды — поле `User.notifications` (через эндпоинты
// GET/PATCH /notifications/settings). Сами УВЕДОМЛЕНИЯ (snapshot'ы топа
// за сутки, недельные обзоры, source-error и пр.) живут в коллекции
// `notifications` и видны в bell-dropdown в Sidebar.
//
// Каналы:
//   inapp — в bell-dropdown (запись в коллекцию)
//   email — заглушка SMTP (запись в коллекцию пропускается, console.log
//           на бэке как demo, реальная отправка — отдельная задача)
//   both  — и в коллекцию, и через email-заглушку
//
// UX как в ReadingTab: debounced PATCH 400 мс, оптимистичное обновление,
// откат на ошибке.
// ─────────────────────────────────────────────────────────────────────

type NotificationChannel = 'email' | 'inapp' | 'both';

interface NotificationSettings {
  daily: boolean;
  weekly: boolean;
  sourceProblems: boolean;
  weightChange: boolean;
  channel: NotificationChannel;
}

const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  daily: true,
  weekly: false,
  sourceProblems: true,
  weightChange: false,
  channel: 'inapp',
};

function NotificationsTab() {
  const { t } = useT();
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<string | null>(null);

  // Загружаем настройки при монтировании.
  useEffect(() => {
    let cancelled = false;
    api<NotificationSettings>('/notifications/settings')
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch((err) => {
        console.error('[NotificationsTab] /notifications/settings:', err);
        if (!cancelled) setSettings(DEFAULT_NOTIFICATION_SETTINGS);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
    };
  }, []);

  const schedulePatch = useCallback(
    (patch: Partial<NotificationSettings>) => {
      if (!settings) return;
      const optimistic = { ...settings, ...patch };
      const previous = settings;
      setSettings(optimistic);
      setStatus('saving');
      setErrorMsg(null);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(async () => {
        try {
          const result = await api<NotificationSettings>('/notifications/settings', {
            method: 'PATCH',
            body: patch,
          });
          setSettings(result);
          setStatus('saved');
          if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
          savedFlashRef.current = setTimeout(() => setStatus('idle'), 2000);
        } catch (err) {
          setSettings(previous);
          setStatus('error');
          if (err instanceof ApiError) {
            try {
              const parsed = JSON.parse(err.body) as { error?: string };
              setErrorMsg(parsed.error ?? t('common.saveError'));
            } catch {
              setErrorMsg(t('common.saveError'));
            }
          } else {
            setErrorMsg(t('common.networkError'));
          }
        }
      }, 400);
    },
    [settings, t]
  );

  // Ручной триггер генерации — для демо. Бэк-эндпоинт POST /admin/notifications
  // прогоняет всех 4 генератора, дедупликация внутри каждого защищает от
  // дублей при повторных нажатиях.
  async function handleRunGenerators() {
    setRunning(true);
    setRunResult(null);
    try {
      const result = await api<{
        daily: { created: number; skipped: number };
        weekly: { created: number; skipped: number };
        sourceProblems: { created: number; skipped: number };
        weightChanges: { created: number; skipped: number };
      }>('/admin/notifications', { method: 'POST', body: { kind: 'all' } });
      const total =
        result.daily.created +
        result.weekly.created +
        result.sourceProblems.created +
        result.weightChanges.created;
      setRunResult(
        total === 0
          ? t('profile.notif.demo.success')
          : `${t('profile.notif.demo.success')}: ${total}`
      );
    } catch (err) {
      console.error('[NotificationsTab] run generators failed:', err);
      setRunResult(t('profile.notif.demo.error'));
    } finally {
      setRunning(false);
    }
  }

  if (!settings) {
    return (
      <Card>
        <span className={styles.muted}>{t('common.loading')}</span>
      </Card>
    );
  }

  return (
    <>
      <Card title={t('profile.tabs.notifications')}>
        <Row
          label={t('profile.notif.daily.label')}
          description={t('profile.notif.daily.hint')}
        >
          <ToggleSwitch
            checked={settings.daily}
            onChange={(v) => schedulePatch({ daily: v })}
          />
        </Row>
        <Row
          label={t('profile.notif.weekly.label')}
          description={t('profile.notif.weekly.hint')}
        >
          <ToggleSwitch
            checked={settings.weekly}
            onChange={(v) => schedulePatch({ weekly: v })}
          />
        </Row>
        <Row
          label={t('profile.notif.sourceProblems.label')}
          description={t('profile.notif.sourceProblems.hint')}
        >
          <ToggleSwitch
            checked={settings.sourceProblems}
            onChange={(v) => schedulePatch({ sourceProblems: v })}
          />
        </Row>
        <Row
          label={t('profile.notif.weightChange.label')}
          description={t('profile.notif.weightChange.hint')}
        >
          <ToggleSwitch
            checked={settings.weightChange}
            onChange={(v) => schedulePatch({ weightChange: v })}
          />
        </Row>
      </Card>

      <Card title={t('profile.notif.channel.label')}>
        <Row label={t('profile.notif.channel.label')}>
          <SegmentedControl
            value={settings.channel}
            onChange={(v) => schedulePatch({ channel: v })}
            options={[
              { value: 'email', label: t('profile.notif.channel.email'), icon: '✉' },
              { value: 'inapp', label: t('profile.notif.channel.inapp'), icon: '◍' },
              { value: 'both', label: t('profile.notif.channel.both') },
            ]}
            ariaLabel={t('profile.notif.channel.label')}
          />
        </Row>
      </Card>

      <div className={styles.readingStatus}>
        {status === 'saving' && (
          <span className={styles.statusSaving}>{t('common.saving')}</span>
        )}
        {status === 'saved' && (
          <span className={styles.savedFlash}>{t('common.savedAck')}</span>
        )}
        {status === 'error' && (
          <span role="alert" className={styles.statusError}>
            {errorMsg ?? t('common.saveError')}
          </span>
        )}
      </div>

      <Card title={t('profile.notif.demo.title')}>
        <Row
          label={t('profile.notif.demo.title')}
          description={t('profile.notif.demo.body')}
        >
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={handleRunGenerators}
            disabled={running}
          >
            {running ? t('profile.notif.demo.running') : t('profile.notif.demo.run')}
          </button>
        </Row>
        {runResult && (
          <p className={styles.cardHint} style={{ marginTop: 4 }}>{runResult}</p>
        )}
      </Card>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Security tab — здесь живая логика смены пароля, удаления, выхода.
// ─────────────────────────────────────────────────────────────────────

/** Один документ из GET /auth/sessions. */
type SessionItem = {
  id: string;
  userAgent: string;
  ip: string;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

/**
 * Парсер User-Agent → «Chrome · macOS». Без отдельной библиотеки.
 * Соединяем сегменты через `·` (typographic middle dot) — этот разделитель
 * читается одинаково в RU/EN и не требует склонения предлога «на» / «on».
 */
function describeUserAgent(ua: string, t: (key: string) => string): string {
  if (!ua) return t('common.empty');

  let os = '';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X/i.test(ua) || /Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Chrome/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  if (browser && os) return `${browser} · ${os}`;
  if (os) return os;
  if (browser) return browser;
  return ua.slice(0, 40);
}

function SecurityTab() {
  const { user } = useAuth();
  const { t, lang } = useT();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Три модалки 2FA: enable (3-шаговый мастер), disable, regenerate.
  // Открываются и закрываются независимо; внутри сами сбрасывают форму.
  const [enable2FAOpen, setEnable2FAOpen] = useState(false);
  const [disable2FAOpen, setDisable2FAOpen] = useState(false);
  const [regenCodesOpen, setRegenCodesOpen] = useState(false);

  // Удобные алиасы для рендера. user.twoFactor приходит с бэка всегда
  // (serializeUser подмешивает дефолты), но защищаемся `?.` на случай
  // ранней рендер-фазы до /auth/me.
  const twoFAEnabled = user?.twoFactor?.enabled === true;
  const codesRemaining = user?.twoFactor?.backupCodesRemaining ?? 0;
  const enabledAt = user?.twoFactor?.enabledAt ?? null;

  // Список активных сессий — наполняется при монтировании и после
  // каждого «Завершить». В loading-стейте показываем «загружаем…»,
  // в error-стейте — короткую подсказку, дальше повторная загрузка.
  const [sessions, setSessions] = useState<SessionItem[] | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  // Per-row «in flight» — пока запрос на удаление идёт, кнопка disabled
  // и подписана «Завершаем…». Хранит id текущей удаляемой сессии.
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setSessionsError(null);
    try {
      const list = await api<SessionItem[]>('/auth/sessions');
      setSessions(list);
    } catch (err) {
      console.error('[SecurityTab] /auth/sessions failed:', err);
      setSessions([]);
      setSessionsError(t('profile.security.sessions.loadError'));
    }
  }, [t]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleRevoke = useCallback(
    async (id: string) => {
      // Оптимистичное удаление — UI отзывается мгновенно. На ошибке
      // откатываемся к серверному состоянию через loadSessions().
      const prev = sessions;
      setSessions((cur) => cur?.filter((s) => s.id !== id) ?? null);
      setRevokingId(id);
      try {
        await api(`/auth/sessions/${id}`, { method: 'DELETE' });
      } catch (err) {
        console.error('[SecurityTab] DELETE /auth/sessions failed:', err);
        // Откат: возвращаем как было и перечитываем (на случай гонки —
        // может быть, сессия и правда уже удалена с другого устройства).
        setSessions(prev);
        await loadSessions();
      } finally {
        setRevokingId(null);
      }
    },
    [sessions, loadSessions]
  );

  // Дата включения 2FA в локализованном формате. `lang` нужен только для
  // выбора locale, поэтому референс на него удерживает useEffect от React'а.
  const enabledAtFormatted = enabledAt
    ? new Date(enabledAt).toLocaleDateString(lang === 'en' ? 'en-US' : 'ru-RU', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

  return (
    <>
      <Card title={t('profile.security.password.title')}>
        <Row
          label={t('profile.security.password.title')}
          description={t('profile.security.password.body')}
        >
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setPasswordOpen(true)}
          >
            ⚷ {t('profile.security.password.change')}
          </button>
        </Row>

        <Row
          label={t('profile.security.twofa.title')}
          description={
            twoFAEnabled && enabledAt
              ? t('profile.security.twofa.bodyOn', { date: enabledAtFormatted })
              : t('profile.security.twofa.bodyOff')
          }
        >
          <ToggleSwitch
            checked={twoFAEnabled}
            onChange={() => {
              if (twoFAEnabled) setDisable2FAOpen(true);
              else setEnable2FAOpen(true);
            }}
          />
        </Row>

        {twoFAEnabled && (
          <Row
            label={t('profile.security.twofa.backupTitle')}
            description={
              codesRemaining === 0
                ? t('profile.security.twofa.backupLow', { n: 0 })
                : codesRemaining <= 2
                  ? t('profile.security.twofa.backupLow', { n: codesRemaining })
                  : t('profile.security.twofa.backupRemaining', { n: codesRemaining })
            }
          >
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setRegenCodesOpen(true)}
            >
              {t('profile.security.twofa.backupRegenerate')}
            </button>
          </Row>
        )}
      </Card>

      <Card title={t('profile.security.sessions.title')}>
        {sessions === null && (
          <p className={styles.cardHint} style={{ borderTop: 'none' }}>
            {t('common.loading')}
          </p>
        )}

        {sessions !== null && sessions.length === 0 && !sessionsError && (
          <p className={styles.cardHint} style={{ borderTop: 'none' }}>
            {t('profile.security.sessions.empty')}
          </p>
        )}

        {sessions !== null &&
          sessions.map((s) => (
            <div key={s.id} className={styles.sessionRow}>
              <div className={styles.sessionInfo}>
                <div className={styles.sessionDevice}>
                  {describeUserAgent(s.userAgent, t)}
                </div>
                <div className={styles.sessionMeta}>
                  {s.ip ? `${s.ip} · ` : ''}{formatRelativeTime(s.lastSeenAt, t)}
                </div>
              </div>
              {s.current ? (
                <span className={styles.tagSuccess}>{t('profile.security.sessions.current')}</span>
              ) : (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => handleRevoke(s.id)}
                  disabled={revokingId === s.id}
                >
                  {revokingId === s.id
                    ? t('common.loading')
                    : t('profile.security.sessions.terminate')}
                </button>
              )}
            </div>
          ))}

        {sessionsError && (
          <p className={styles.cardHint}>{sessionsError}</p>
        )}
      </Card>

      <Card title={t('profile.security.logout.title')}>
        <Row
          label={t('profile.security.logout.cta')}
          description={t('profile.security.logout.body')}
        >
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setLogoutOpen(true)}
          >
            ⎋ {t('profile.security.logout.cta')}
          </button>
        </Row>
      </Card>

      <section className={styles.dangerZone}>
        <h2 className={styles.dangerTitle}>{t('profile.security.danger.title')}</h2>
        <div className={styles.dangerBody}>
          <div className={styles.dangerText}>
            <div className={styles.dangerHeading}>{t('profile.security.danger.cta')}</div>
            <p className={styles.dangerDesc}>{t('profile.security.danger.body')}</p>
          </div>
          <button
            type="button"
            className={styles.dangerBtn}
            onClick={() => setDeleteOpen(true)}
          >
            ⌫ {t('profile.security.danger.cta')}
          </button>
        </div>
      </section>

      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      <LogoutModal open={logoutOpen} onClose={() => setLogoutOpen(false)} />
      <DeleteAccountModal open={deleteOpen} onClose={() => setDeleteOpen(false)} />
      <EnableTwoFactorModal open={enable2FAOpen} onClose={() => setEnable2FAOpen(false)} />
      <DisableTwoFactorModal open={disable2FAOpen} onClose={() => setDisable2FAOpen(false)} />
      <RegenerateBackupCodesModal open={regenCodesOpen} onClose={() => setRegenCodesOpen(false)} />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Toggle switch — простой круглый переключатель.
// ─────────────────────────────────────────────────────────────────────

function ToggleSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`${styles.toggle} ${checked ? styles.toggleOn : ''} ${
        disabled ? styles.toggleDisabled : ''
      }`}
    >
      <span className={styles.toggleKnob} />
    </button>
  );
}
