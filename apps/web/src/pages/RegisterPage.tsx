// =====================================================================
// RegisterPage — экран регистрации (трёх-шаговый wizard).
//
// Шаг 1 — анкета: имя, email, пароль (минимум 6 символов).
// Шаг 2 — сетка чипов: пользователь отмечает стартовые интересы.
// Шаг 3 — превью подобранных источников: по выбранным темам бэк
//          возвращает курируемый список RSS-фидов (POST /sources/suggest).
//          Пользователь может снять галочки с ненужных. Финальная кнопка
//          «Открыть ленту» создаёт аккаунт + интересы + подключает источники.
//
// Почему wizard, а не «зарегистрировать → отвести на отдельный
// /onboarding»: пока ничего не отправлено на бэк, бросание мастера
// на полпути не оставляет «осиротевшего» аккаунта. Все API-вызовы,
// меняющие состояние, идут одной кнопкой «Открыть ленту» в самом конце:
//   1) POST /auth/register — создаёт пользователя и кладёт JWT в cookie.
//   2) POST /interests/explicit — TopicWeight с explicit:true, weight:0.7.
//   3) POST /sources × N — последовательно для каждого выбранного источника.
//
// POST /sources/suggest на шаге 2 → 3 — публичный, не требует auth.
// Это позволяет показать превью ДО реальной регистрации (см. комментарий
// в apps/api/src/routes/sources.ts → publicSourcesRouter).
//
// Альтернативные ветки выхода:
//   - «Пропустить» на шаге 2 — сразу register без интересов и без источников.
//   - «Пропустить» на шаге 3 — register + interests, но без источников.
//   - «← Назад» на любом шаге — данные сохраняются в стейте.
// =====================================================================

import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { api, ApiError } from '../api/client';
import { STARTER_TOPICS } from '../data/starterTopics';
import { useT } from '../i18n';

/** Минимальная длина пароля. Та же константа лежит в /auth/register на бэке. */
const MIN_PASSWORD = 6;

type Step = 1 | 2 | 3;

/**
 * Одна рекомендация источника, как её отдаёт `/sources/suggest`.
 * Зеркалит SuggestedSource в apps/api/src/data/topicSuggestions.ts.
 */
interface SuggestedSource {
  name: string;
  url: string;
  kind: 'rss' | 'reddit' | 'mastodon' | 'telegram';
  category: 'tech' | 'science' | 'culture' | 'news' | 'other';
  topics: string[];
}

interface SuggestResponse {
  suggestions: SuggestedSource[];
}

export default function RegisterPage() {
  const { register } = useAuth();
  const { t } = useT();

  // Состояние шага мастера. 1 — анкета, 2 — чипы интересов, 3 — источники.
  const [step, setStep] = useState<Step>(1);

  // Поля анкеты. Сохраняются между шагами, чтобы при «Назад» не пропали.
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');

  // Выбранные пользователем темы. Set — потому что важна уникальность,
  // а порядок отрисовки задаётся самим списком STARTER_TOPICS.
  const [selectedTopics, setSelectedTopics] = useState<Set<string>>(new Set());

  // Шаг 3: рекомендованные источники и подмножество, которое пользователь
  // оставил включённым. По умолчанию все галочки on — пользователь снимает
  // только лишние, а не отмечает каждый по одному (мини-UX-оптимизация:
  // дешевле снять одну галочку, чем поставить шесть).
  const [suggestions, setSuggestions] = useState<SuggestedSource[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // ── Переходы между шагами ────────────────────────────────────────────

  /**
   * Шаг 1 → шаг 2: только валидация без сетевых запросов.
   * Здесь не отправляем POST /auth/register, чтобы случайно не
   * наплодить аккаунтов «полу-зарегистрированных» пользователей.
   */
  const handleSubmitStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (password.length < MIN_PASSWORD) {
      setError(t('auth.register.errors.shortPassword'));
      return;
    }

    setError(null);
    setStep(2);
  };

  const toggleTopic = (topic: string) => {
    setSelectedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(topic)) {
        next.delete(topic);
      } else {
        next.add(topic);
      }
      return next;
    });
  };

  const toggleSource = (url: string) => {
    setSelectedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) {
        next.delete(url);
      } else {
        next.add(url);
      }
      return next;
    });
  };

  /**
   * Шаг 2 → шаг 3: запрашиваем рекомендации по выбранным темам.
   * Без сетевой ошибки переходим на шаг 3 даже если suggestions пустой
   * (это валидное состояние — для некоторых сочетаний тем у нас нет
   * курируемых источников; пользователь дальше добавит их вручную из
   * SourcesPage).
   */
  const handleSubmitStep2 = async () => {
    if (submitting || loadingSuggestions) return;
    if (selectedTopics.size === 0) {
      setError(t('auth.register.step2.selectedN', { n: 0 }));
      return;
    }

    setError(null);
    setLoadingSuggestions(true);
    try {
      const res = await api<SuggestResponse>('/sources/suggest', {
        method: 'POST',
        body: { topics: Array.from(selectedTopics) },
        silent401: true, // /sources/suggest публичный — 401 здесь редчайший случай,
                         //  но silent чтобы случайный 401 не редиректил на /login.
      });
      setSuggestions(res.suggestions);
      // Все источники по умолчанию включены.
      setSelectedUrls(new Set(res.suggestions.map((s) => s.url)));
      setStep(3);
    } catch (err) {
      console.error('[register] не удалось получить рекомендации:', err);
      setError(t('common.networkError'));
    } finally {
      setLoadingSuggestions(false);
    }
  };

  /**
   * Финал мастера. В зависимости от того, на каком шаге пользователь
   * нажал «Пропустить» или «Открыть ленту», совершаем разный набор шагов:
   *
   *   includeTopics  | includeSources  | сценарий
   *   ---------------+-----------------+--------------------------------
   *   false          | false           | «Пропустить» на шаге 2 — только аккаунт
   *   true           | false           | «Пропустить источники» на шаге 3
   *   true           | true            | «Открыть ленту» на шаге 3 — полный путь
   *
   * Не реализована комбинация (false, true) — она и не требуется
   * UI-логикой: на шаг 3 без выбранных тем мы не пускаем.
   */
  const finish = async (includeTopics: boolean, includeSources: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      // 1. Регистрация. После успеха — пользователь уже залогинен (JWT в cookie),
      //    AuthProvider обновит user, и GuestRoute сам перебросит на «/».
      //    Делаем ПОСЛЕДНИМ публичным шагом, чтобы прерванный мастер не
      //    оставлял аккаунтов без онбординга.
      await register(email.trim(), name.trim(), password);

      // 2. Стартовые интересы. Ошибка тут не критична: аккаунт уже создан,
      //    интересы можно будет добрать из поведения. Поэтому ловим внутри.
      if (includeTopics && selectedTopics.size > 0) {
        try {
          await api('/interests/explicit', {
            method: 'POST',
            body: { topics: Array.from(selectedTopics) },
          });
        } catch (e) {
          console.warn('[register] не удалось записать стартовые интересы:', e);
        }
      }

      // 3. Подключение источников. То же правило — ошибка отдельного источника
      //    не валит весь онбординг. Идём последовательно по списку выбранных:
      //    параллельный Promise.all дал бы выигрыш в скорости, но при ошибке
      //    одной записи остальные не предсказуемо отменялись бы. Для онбординга
      //    8-15 запросов последовательно — это секунда, нормальный UX.
      if (includeSources) {
        const toCreate = suggestions.filter((s) => selectedUrls.has(s.url));
        for (const src of toCreate) {
          try {
            await api('/sources', {
              method: 'POST',
              body: {
                name: src.name,
                url: src.url,
                kind: src.kind,
                category: src.category,
              },
            });
          } catch (e) {
            // 409 Conflict (дубль) — норма при retry, не показываем пользователю.
            // Прочее логируем в консоль, но не валим онбординг.
            console.warn(`[register] не удалось подключить ${src.url}:`, e);
          }
        }
      }
      // Редирект на «/» — задача GuestRoute (срабатывает по обновлению user).
    } catch (err) {
      // Ошибка регистрации: возвращаем пользователя на шаг 1, чтобы можно
      // было поправить email/пароль. Иначе он застрянет на шаге чипов
      // с непонятной ошибкой и не сможет ничего сделать.
      if (err instanceof ApiError) {
        try {
          const parsed = JSON.parse(err.body) as { error?: string };
          setError(parsed.error ?? t('auth.register.errors.emailTaken'));
        } catch {
          setError(t('auth.register.errors.emailTaken'));
        }
      } else {
        setError(t('common.networkError'));
      }
      setStep(1);
    } finally {
      setSubmitting(false);
    }
  };

  // ── Общие inline-стили ───────────────────────────────────────────────
  // Inline-стили оставлены сознательно: RegisterPage остаётся «page-stub»
  // по правилам кода в CLAUDE.md. Когда придёт время — выносим в .module.css.

  const formCardStyle: React.CSSProperties = {
    width: 420,
    background: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 14,
    padding: 32,
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  };

  const titleStyle: React.CSSProperties = {
    fontFamily: 'var(--font-display)',
    fontSize: 28,
    fontWeight: 500,
    color: 'var(--ink-0)',
    marginBottom: 0,
  };

  const subtitleStyle: React.CSSProperties = {
    fontSize: 13,
    color: 'var(--ink-2)',
    lineHeight: 1.5,
    marginBottom: 8,
  };

  const inputStyle: React.CSSProperties = {
    padding: '10px 12px',
    border: '1px solid var(--border-default)',
    borderRadius: 6,
    background: 'var(--bg-app)',
    fontSize: 14,
  };

  const busy = submitting || loadingSuggestions;

  const primaryButtonStyle: React.CSSProperties = {
    padding: '10px 16px',
    background: 'var(--ember-400)',
    color: '#ffffff',
    border: 'none',
    borderRadius: 6,
    fontSize: 14,
    fontWeight: 600,
    cursor: busy ? 'wait' : 'pointer',
    opacity: busy ? 0.7 : 1,
    marginTop: 8,
  };

  const secondaryButtonStyle: React.CSSProperties = {
    padding: '10px 16px',
    background: 'transparent',
    color: 'var(--ink-2)',
    border: '1px solid var(--border-default)',
    borderRadius: 6,
    fontSize: 14,
    fontWeight: 500,
    cursor: busy ? 'wait' : 'pointer',
    opacity: busy ? 0.7 : 1,
  };

  // Маленький eyebrow — «Шаг X из 3» сверху формы.
  const eyebrowStyle: React.CSSProperties = {
    fontFamily: 'var(--font-body)',
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: 'var(--ink-3)',
  };

  const errorBlockStyle: React.CSSProperties = {
    fontSize: 13,
    color: 'var(--err, #b04a3a)',
    background: 'rgba(176, 74, 58, 0.06)',
    border: '1px solid rgba(176, 74, 58, 0.18)',
    padding: '8px 10px',
    borderRadius: 6,
  };

  // ── Рендер ───────────────────────────────────────────────────────────

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: 'var(--bg-app)',
        padding: 'var(--sp-6)',
      }}
    >
      {step === 1 && (
        // ── ШАГ 1: анкета ──────────────────────────────────────────────
        <form onSubmit={handleSubmitStep1} style={formCardStyle}>
          <div style={eyebrowStyle}>1 / 3 · {t('auth.register.step1.title')}</div>
          <h1 style={titleStyle}>{t('auth.register.title')}</h1>

          <input
            type="text"
            placeholder={t('auth.register.step1.namePlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            style={inputStyle}
            required
          />

          <input
            type="email"
            placeholder={t('auth.register.step1.emailPlaceholder')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            style={inputStyle}
            required
          />

          <input
            type="password"
            placeholder={t('auth.register.step1.passwordPlaceholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={MIN_PASSWORD}
            style={inputStyle}
            required
          />

          {error && (
            <div role="alert" style={errorBlockStyle}>
              {error}
            </div>
          )}

          <button type="submit" disabled={busy} style={primaryButtonStyle}>
            {t('auth.register.step1.cta')}
          </button>

          <p style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center' }}>
            {t('auth.register.step1.haveAccount')}{' '}
            <Link to="/login" style={{ color: 'var(--ember-500)' }}>
              {t('auth.register.step1.loginLink')}
            </Link>
          </p>
        </form>
      )}

      {step === 2 && (
        // ── ШАГ 2: чипы интересов ──────────────────────────────────────
        <div style={{ ...formCardStyle, width: 520 }}>
          <div style={eyebrowStyle}>2 / 3 · {t('auth.register.step2.title')}</div>
          <h1 style={titleStyle}>{t('auth.register.step2.title')}</h1>
          <p style={subtitleStyle}>{t('auth.register.step2.subtitle')}</p>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              padding: '6px 0 8px',
            }}
          >
            {STARTER_TOPICS.map((topic) => {
              const isSelected = selectedTopics.has(topic);
              return (
                <button
                  key={topic}
                  type="button"
                  onClick={() => toggleTopic(topic)}
                  disabled={busy}
                  // Стиль чипа повторяет .chip / .chipExplicit
                  // из InterestsPage.module.css — единый визуальный язык
                  // «выбранная тема = бордо-фон».
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontFamily: 'var(--font-body)',
                    fontSize: 12,
                    fontWeight: 500,
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: `1px solid ${
                      isSelected ? 'var(--bord-200)' : 'var(--border-default)'
                    }`,
                    background: isSelected ? 'var(--bord-50)' : 'var(--bg-surface)',
                    color: isSelected ? 'var(--bord-600)' : 'var(--ink-1)',
                    cursor: busy ? 'wait' : 'pointer',
                    transition: 'background 120ms ease, border-color 120ms ease',
                  }}
                  aria-pressed={isSelected}
                >
                  {topic}
                </button>
              );
            })}
          </div>

          <p style={{ ...subtitleStyle, marginBottom: 0 }}>
            {t('auth.register.step2.selectedN', { n: selectedTopics.size })}
          </p>

          {error && (
            <div role="alert" style={errorBlockStyle}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep(1);
              }}
              disabled={busy}
              style={{ ...secondaryButtonStyle, flex: '0 0 auto' }}
            >
              {t('common.back')}
            </button>
            <button
              type="button"
              onClick={handleSubmitStep2}
              disabled={busy || selectedTopics.size === 0}
              style={{
                ...primaryButtonStyle,
                marginTop: 0,
                flex: 1,
                opacity: selectedTopics.size === 0 ? 0.5 : busy ? 0.7 : 1,
              }}
            >
              {loadingSuggestions
                ? t('auth.register.step3.loading')
                : t('auth.register.step2.continue')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => finish(false, false)}
            disabled={busy}
            style={{
              alignSelf: 'center',
              padding: '6px 8px',
              background: 'transparent',
              color: 'var(--ink-2)',
              border: 'none',
              fontSize: 13,
              fontFamily: 'var(--font-body)',
              cursor: busy ? 'wait' : 'pointer',
              textDecoration: 'underline',
              textDecorationColor: 'var(--ink-4)',
              textUnderlineOffset: 3,
            }}
          >
            {t('auth.register.step2.skip')}
          </button>
        </div>
      )}

      {step === 3 && (
        // ── ШАГ 3: превью подобранных источников ───────────────────────
        <div style={{ ...formCardStyle, width: 560 }}>
          <div style={eyebrowStyle}>3 / 3 · {t('auth.register.step3.title')}</div>
          <h1 style={titleStyle}>{t('auth.register.step3.title')}</h1>
          <p style={subtitleStyle}>{t('auth.register.step3.subtitle')}</p>

          {suggestions.length === 0 ? (
            // Курируемая карта может не покрыть редкое сочетание тем.
            // Это не ошибка — пользователь добавит источники вручную позже.
            <div
              style={{
                padding: 16,
                background: 'var(--bg-app)',
                border: '1px dashed var(--border-default)',
                borderRadius: 8,
                fontSize: 13,
                color: 'var(--ink-2)',
                textAlign: 'center',
              }}
            >
              {t('auth.register.step3.empty')}
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                maxHeight: 360,
                overflowY: 'auto',
                paddingRight: 4,
              }}
            >
              {suggestions.map((src) => {
                const isOn = selectedUrls.has(src.url);
                return (
                  <label
                    key={src.url}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: `1px solid ${
                        isOn ? 'var(--ember-200)' : 'var(--border-default)'
                      }`,
                      background: isOn ? 'var(--ember-50)' : 'var(--bg-surface)',
                      cursor: busy ? 'wait' : 'pointer',
                      transition:
                        'background 120ms ease, border-color 120ms ease',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => toggleSource(src.url)}
                      disabled={busy}
                      style={{
                        marginTop: 3,
                        accentColor: 'var(--ember-400)',
                        cursor: busy ? 'wait' : 'pointer',
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <div
                        style={{
                          fontFamily: 'var(--font-body)',
                          fontSize: 14,
                          fontWeight: 600,
                          color: 'var(--ink-0)',
                        }}
                      >
                        {src.name}
                      </div>
                      <div
                        style={{
                          fontFamily: 'var(--font-mono, monospace)',
                          fontSize: 11,
                          color: 'var(--ink-3)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={src.url}
                      >
                        {src.url}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                        {src.topics.map((t) => (
                          <span
                            key={t}
                            style={{
                              fontFamily: 'var(--font-body)',
                              fontSize: 10,
                              fontWeight: 500,
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: 'var(--bord-50)',
                              color: 'var(--bord-600)',
                            }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          <p style={{ ...subtitleStyle, marginBottom: 0 }}>
            {t('auth.register.step3.suggestedFor')} {selectedUrls.size} / {suggestions.length}
          </p>

          {error && (
            <div role="alert" style={errorBlockStyle}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep(2);
              }}
              disabled={busy}
              style={{ ...secondaryButtonStyle, flex: '0 0 auto' }}
            >
              {t('common.back')}
            </button>
            <button
              type="button"
              onClick={() => finish(true, true)}
              disabled={busy}
              style={{ ...primaryButtonStyle, marginTop: 0, flex: 1 }}
            >
              {submitting ? t('common.loading') : t('auth.register.step3.cta')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => finish(true, false)}
            disabled={busy}
            style={{
              alignSelf: 'center',
              padding: '6px 8px',
              background: 'transparent',
              color: 'var(--ink-2)',
              border: 'none',
              fontSize: 13,
              fontFamily: 'var(--font-body)',
              cursor: busy ? 'wait' : 'pointer',
              textDecoration: 'underline',
              textDecorationColor: 'var(--ink-4)',
              textUnderlineOffset: 3,
            }}
          >
            {t('auth.register.step3.skip')}
          </button>
        </div>
      )}
    </div>
  );
}
