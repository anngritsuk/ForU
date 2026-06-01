// =====================================================================
// AuthContext — глобальное состояние авторизации.
//
// Один источник правды для всего фронта: «кто залогинен прямо сейчас».
// Здесь живёт текущий пользователь (или null), статус загрузки и три
// действия: login, register, logout. Все они дёргают /auth/* на бэке и
// после успешного ответа обновляют состояние.
//
// Cookie с JWT хранит сам браузер (HttpOnly, недоступна JS) — поэтому
// в стейте мы держим только публичную часть профиля, не сам токен.
//
// При первом монтировании дёргаем GET /auth/me (silent401), чтобы понять:
// открыта ли у пользователя живая сессия. Это позволяет:
//   - перезагрузить страницу без повторного логина;
//   - не показывать «мигание» с заглушкой → ленту → редирект.
// =====================================================================

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError } from '../api/client';

/** Режим работы профиля интересов — отражение поля User.interestMode на бэке. */
export type InterestMode = 'auto' | 'manual';

/** Время дня, удобное для чтения — задел для time-of-day boost. */
export type ReadingTime = 'morning' | 'day' | 'evening';

/** Окно истории для taste-вектора и аналитики тем (в днях). */
export type RecalcWindow = 7 | 30 | 90;

/** Язык интерфейса. Сейчас на бэке только эхо-возврат, в UI всё RU. Задел для i18n. */
export type UiLanguage = 'ru' | 'en';

/** Тема оформления. Применение к корневому data-theme — задача отдельной итерации. */
export type UiTheme = 'paper' | 'ink' | 'auto';

/**
 * Настройки таба «Чтение» + «Аккаунт» в ProfilePage (CLAUDE.md 6.8).
 *
 * Часть полей реально влияет на бэк (hideRead, recalcWindowDays), часть —
 * задел (dailyGoal, readingTime, language, theme, timezone): UI уже сохраняет
 * выбор в БД, чтобы при подключении i18n / тёмной темы не потребовалась
 * миграция данных.
 */
export interface UserPreferences {
  dailyGoal: number;
  readingTime: ReadingTime;
  recalcWindowDays: RecalcWindow;
  hideRead: boolean;
  language: UiLanguage;
  theme: UiTheme;
  /** IANA-id ('Europe/Moscow', ...) или пустая строка = «использовать браузерный». */
  timezone: string;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  dailyGoal: 6,
  readingTime: 'day',
  recalcWindowDays: 30,
  hideRead: false,
  language: 'ru',
  theme: 'paper',
  timezone: '',
};

/**
 * Публичная часть состояния 2FA пользователя. Бэк никогда не отдаёт ни
 * secret, ни хеши backup-кодов — только три поля, нужных UI: включена ли,
 * с какого момента, сколько backup-кодов осталось.
 */
export interface TwoFactorPublic {
  enabled: boolean;
  enabledAt: string | null;
  /** Сколько одноразовых кодов ещё валидны. При ≤2 фронт показывает баннер. */
  backupCodesRemaining: number;
}

/** Минимальный профиль, который возвращает бэк. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  /** Режим управления весами тем. 'auto' (по умолчанию) — алгоритм сам, 'manual' — пользователь. */
  interestMode: InterestMode;
  /** Настройки таба «Чтение». На старых аккаунтах бэк возвращает дефолты. */
  preferences: UserPreferences;
  /** Публичная часть состояния 2FA — для SecurityTab. */
  twoFactor: TwoFactorPublic;
}

/**
 * Результат login(). Если у пользователя выключен 2FA — `{ status: 'ok' }`
 * и user уже в контексте. Если включён — `{ status: 'requires2FA',
 * challengeToken }`: фронт показывает второй шаг и вызывает verifyTwoFactor().
 */
export type LoginResult =
  | { status: 'ok' }
  | { status: 'requires2FA'; challengeToken: string; challengeTtlSeconds: number };

/** Данные модалки «Включить 2FA» — то, что вернул /auth/2fa/setup. */
export interface TwoFactorSetupData {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
  digits: number;
  periodSeconds: number;
}

interface AuthContextValue {
  /** Текущий пользователь или null, если не залогинен. */
  user: AuthUser | null;
  /** Идёт ли первичная проверка /auth/me. Пока true — ничего не рендерим. */
  loading: boolean;
  /**
   * Логин по email/паролю. Возвращает либо `{ status: 'ok' }` (user уже в
   * контексте), либо `{ status: 'requires2FA', challengeToken }` — фронт
   * должен показать второй шаг и вызвать verifyTwoFactor(). Бросает
   * ApiError при неверном пароле (для показа в форме).
   */
  login: (email: string, password: string) => Promise<LoginResult>;
  /**
   * Шаг 2 логина при включённом 2FA. Принимает challengeToken из login()
   * и код (TOTP 6 цифр или backup-код). На успехе создаётся серверная
   * сессия и user попадает в контекст. Бросает ApiError при неверном коде.
   */
  verifyTwoFactor: (challengeToken: string, code: string) => Promise<void>;
  /** Регистрация — сразу логинит. Бросает ApiError. */
  register: (email: string, name: string, password: string) => Promise<void>;
  /** Выход. Стирает cookie на бэке и сбрасывает user в null. */
  logout: () => Promise<void>;
  /** Частичное обновление профиля (сейчас — только name). */
  updateProfile: (patch: { name?: string }) => Promise<void>;
  /** Смена пароля. Бросает ApiError при неверном текущем пароле. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  /** Удалить аккаунт каскадно. На успехе user становится null. */
  deleteAccount: () => Promise<void>;
  /** Переключить режим интересов (auto ↔ manual). Бросает ApiError на ошибке сети. */
  setInterestMode: (mode: InterestMode) => Promise<void>;
  /** Частичное обновление настроек таба «Чтение». Бросает ApiError. */
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  /**
   * Запрос смены email (шаг 1). На бэк уходит новый адрес + текущий пароль,
   * в ответе — newEmail (тот же, что отправлен), чтобы UI мог показать
   * «проверьте письмо на foo@bar.com». Бросает ApiError.
   */
  requestEmailChange: (newEmail: string, currentPassword: string) => Promise<{ newEmail: string }>;
  /**
   * Подтверждение смены email по токену из письма (шаг 2). На успехе бэк
   * возвращает обновлённого пользователя — кладём его в стейт сразу,
   * чтобы все табы (включая шапку профиля) обновились одним setState.
   */
  confirmEmailChange: (token: string) => Promise<void>;
  /**
   * Шаг 1 включения 2FA: проверка текущего пароля, генерация секрета.
   * Возвращает данные для модалки (secret + QR + otpauth-URI). Сам
   * секрет НЕ сохраняется на бэке до /enable.
   */
  setupTwoFactor: (password: string) => Promise<TwoFactorSetupData>;
  /**
   * Шаг 2 включения 2FA: подтверждение кодом. На успехе бэк сохраняет
   * секрет, генерирует backup-коды (в открытом виде ВОЗВРАЩАЕТ один раз)
   * и хеши кладёт в БД. Обновляет user.twoFactor в контексте.
   */
  enableTwoFactor: (secret: string, code: string) => Promise<{ backupCodes: string[] }>;
  /**
   * Отключение 2FA. Требует пароль + код (TOTP или backup). На успехе
   * чистит secret и backupCodes; user.twoFactor.enabled = false.
   */
  disableTwoFactor: (password: string, code: string) => Promise<void>;
  /**
   * Регенерация backup-кодов. Требует пароль + TOTP-код (не backup —
   * чтобы было доказательство живого аутентификатора). Возвращает 10
   * новых открытых кодов, старые мгновенно недействительны.
   */
  regenerateBackupCodes: (password: string, code: string) => Promise<{ backupCodes: string[] }>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // При монтировании проверяем сессию через /auth/me.
  // silent401: true — 401 здесь это нормальный «пользователь не залогинен»,
  // а не повод редиректить на /login (мы и так туда попадём из <ProtectedRoute>).
  useEffect(() => {
    let cancelled = false;
    api<AuthUser>('/auth/me', { silent401: true })
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch((err) => {
        // 401 — нормально, любую другую ошибку пишем в консоль и считаем
        // пользователя не залогиненным (на безопасной стороне).
        if (!(err instanceof ApiError) || err.status !== 401) {
          console.error('[AuthContext] /auth/me failed:', err);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    // Ответ — либо полный профиль (как раньше), либо
    // `{ requires2FA: true, challengeToken, challengeTtlSeconds }`.
    // Различаем по наличию поля `requires2FA`.
    type LoginResponse =
      | AuthUser
      | { requires2FA: true; challengeToken: string; challengeTtlSeconds: number };

    const res = await api<LoginResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
      silent401: true, // 401 при неверном пароле должно дойти до формы, не редиректить.
    });

    if ('requires2FA' in res && res.requires2FA) {
      // Сессия НЕ создана, user НЕ в контексте — фронт обязан вызвать
      // verifyTwoFactor() с challengeToken и кодом из аутентификатора.
      return {
        status: 'requires2FA',
        challengeToken: res.challengeToken,
        challengeTtlSeconds: res.challengeTtlSeconds,
      };
    }
    setUser(res);
    return { status: 'ok' };
  }, []);

  const verifyTwoFactor = useCallback(async (challengeToken: string, code: string) => {
    // Бэк проверяет код, создаёт сессию, выставляет cookie и возвращает
    // полного user (с подмешанным backupCodesRemaining — но это поле уже
    // в serializeUser, отдельно подменять не нужно).
    const u = await api<AuthUser>('/auth/2fa/verify', {
      method: 'POST',
      body: { challengeToken, code },
      silent401: true, // 401 = неверный/истёкший код, показываем в форме.
    });
    setUser(u);
  }, []);

  const register = useCallback(async (email: string, name: string, password: string) => {
    const u = await api<AuthUser>('/auth/register', {
      method: 'POST',
      body: { email, name, password },
      silent401: true,
    });
    setUser(u);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', silent401: true });
    } catch (e) {
      // Даже если бэк не ответил — стираем локальный стейт. На фронте важнее
      // не показать пользователю «вы всё ещё внутри», чем гарантировать
      // успех серверного выхода (cookie всё равно истечёт через 30 дней).
      console.error('[AuthContext] logout failed:', e);
    }
    setUser(null);
  }, []);

  const updateProfile = useCallback(async (patch: { name?: string }) => {
    const u = await api<AuthUser>('/auth/me', {
      method: 'PATCH',
      body: patch,
    });
    // Один setState — компонент перерисуется один раз, а не дважды
    // (как было бы при разрозненных обновлениях полей).
    setUser(u);
  }, []);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      // Серверная сторона не меняет JWT, поэтому состояние user остаётся
      // прежним. Если ошибка — она долетит до вызывающего и покажется в форме.
      await api('/auth/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
        silent401: true, // 401 здесь — «неверный текущий пароль», не редирект на /login.
      });
    },
    []
  );

  const deleteAccount = useCallback(async () => {
    await api('/auth/me', { method: 'DELETE' });
    // Бэк уже стёр cookie. Локально — обнуляем user, дальше ProtectedRoute
    // выкинет на /login.
    setUser(null);
  }, []);

  const setInterestMode = useCallback(async (mode: InterestMode) => {
    // Бэк возвращает только { interestMode } — мы сами накладываем его
    // поверх текущего user, без второго запроса к /auth/me. На ошибке
    // ApiError долетит до вызывающего; локальный стейт остаётся прежним.
    const res = await api<{ interestMode: InterestMode }>(
      '/interests/auto-mode',
      { method: 'PATCH', body: { mode } }
    );
    setUser((prev) => (prev ? { ...prev, interestMode: res.interestMode } : prev));
  }, []);

  const updatePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    // PATCH /auth/me/preferences возвращает полного user (с подставленными
    // дефолтами для старых аккаунтов). Один setState — компонент не моргает.
    const u = await api<AuthUser>('/auth/me/preferences', {
      method: 'PATCH',
      body: patch,
    });
    setUser(u);
  }, []);

  const requestEmailChange = useCallback(
    async (newEmail: string, currentPassword: string) => {
      // silent401: 401 здесь = «неверный текущий пароль», должен дойти
      // до формы как обычная валидационная ошибка, без редиректа на /login.
      const res = await api<{ ok: boolean; newEmail: string }>(
        '/auth/email/change-request',
        {
          method: 'POST',
          body: { newEmail, currentPassword },
          silent401: true,
        }
      );
      return { newEmail: res.newEmail };
    },
    []
  );

  const confirmEmailChange = useCallback(async (token: string) => {
    // Бэк возвращает обновлённого user (с новым email) — кладём в стейт,
    // и шапка профиля + email-блок обновятся одним setState без перезапроса
    // /auth/me. silent401: на /confirm-email пользователь должен быть уже
    // авторизован (требование бэка), но 401 надо показать в форме, а не
    // дёрнуть глобальный редирект — экран сам выведет понятное сообщение.
    const u = await api<AuthUser>('/auth/email/confirm', {
      method: 'POST',
      body: { token },
      silent401: true,
    });
    setUser(u);
  }, []);

  const setupTwoFactor = useCallback(async (password: string) => {
    // silent401: 401 = «неверный пароль», должен дойти до формы.
    return await api<TwoFactorSetupData>('/auth/2fa/setup', {
      method: 'POST',
      body: { password },
      silent401: true,
    });
  }, []);

  const enableTwoFactor = useCallback(async (secret: string, code: string) => {
    const res = await api<{ ok: boolean; backupCodes: string[] }>('/auth/2fa/enable', {
      method: 'POST',
      body: { secret, code },
    });
    // Обновляем user.twoFactor в контексте, чтобы SecurityTab и шапка
    // профиля сразу увидели «включено» без перезапроса /auth/me.
    setUser((prev) =>
      prev
        ? {
            ...prev,
            twoFactor: {
              enabled: true,
              enabledAt: new Date().toISOString(),
              backupCodesRemaining: res.backupCodes.length,
            },
          }
        : prev
    );
    return { backupCodes: res.backupCodes };
  }, []);

  const disableTwoFactor = useCallback(async (password: string, code: string) => {
    await api('/auth/2fa/disable', {
      method: 'POST',
      body: { password, code },
      silent401: true,
    });
    setUser((prev) =>
      prev
        ? {
            ...prev,
            twoFactor: { enabled: false, enabledAt: null, backupCodesRemaining: 0 },
          }
        : prev
    );
  }, []);

  const regenerateBackupCodes = useCallback(async (password: string, code: string) => {
    const res = await api<{ ok: boolean; backupCodes: string[]; count: number }>(
      '/auth/2fa/backup-codes/regenerate',
      {
        method: 'POST',
        body: { password, code },
        silent401: true,
      }
    );
    setUser((prev) =>
      prev
        ? {
            ...prev,
            twoFactor: { ...prev.twoFactor, backupCodesRemaining: res.backupCodes.length },
          }
        : prev
    );
    return { backupCodes: res.backupCodes };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        verifyTwoFactor,
        register,
        logout,
        updateProfile,
        changePassword,
        deleteAccount,
        setInterestMode,
        updatePreferences,
        requestEmailChange,
        confirmEmailChange,
        setupTwoFactor,
        enableTwoFactor,
        disableTwoFactor,
        regenerateBackupCodes,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/** Хук для доступа к контексту. Бросит, если вызван вне <AuthProvider>. */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth должен использоваться внутри <AuthProvider>');
  }
  return ctx;
}
