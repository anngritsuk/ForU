// =====================================================================
// ThemeContext — провайдер темы оформления (paper / ink / auto).
//
// Параллель к LanguageContext: те же три источника правды, тот же UX —
// без перемонтирования, мгновенная смена. Источник по приоритету:
//   1. user.preferences.theme  — серверная prefs после /auth/me.
//   2. localStorage['foru-theme'] — последний выбор, переживший logout.
//   3. 'paper' — дефолт.
//
// Режим 'auto' читает системный prefers-color-scheme через matchMedia.
// Когда пользователь выбрал 'auto' — провайдер слушает системные
// изменения (свитч светлой/тёмной темы в macOS) и переключает
// effective-тему живьём, без релогина.
//
// Side-effect один: data-theme на <html>. CSS в tokens.css по селектору
// [data-theme="ink"] переопределяет токены — это даёт автоматическую
// смену цветов для ~190 мест в проекте, использующих --paper-*/--ink-*
// напрямую, и для всех семантических --bg-*/--fg-*/--accent-* алиасов.
//
// Провайдер вкладывается ВНУТРЬ AuthProvider, рядом с LanguageProvider
// — ему нужен доступ к user.preferences для синхронизации.
// =====================================================================

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useAuth, type UiTheme } from '../auth/AuthContext';

const STORAGE_KEY = 'foru-theme';

/** Эффективная тема — то, что реально применено к UI (никогда 'auto'). */
type EffectiveTheme = 'paper' | 'ink';

interface ThemeContextValue {
  /** Что выбрано пользователем — может быть 'auto'. */
  theme: UiTheme;
  /** Что реально применено к UI после resolve 'auto' → системная тема. */
  effectiveTheme: EffectiveTheme;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function readStoredTheme(): UiTheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'paper' || raw === 'ink' || raw === 'auto') return raw;
  } catch {
    // localStorage может быть недоступен (инкогнито с жёсткими настройками).
    // Молча падаем на дефолт — это не баг, а нормальный режим работы.
  }
  return 'paper';
}

/** Текущее системное предпочтение. SSR-safe — на сервере вернёт 'paper'. */
function readSystemTheme(): EffectiveTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'paper';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'ink' : 'paper';
}

/** Разрешаем 'auto' в конкретный 'paper' | 'ink'. */
function resolveEffective(theme: UiTheme): EffectiveTheme {
  if (theme === 'auto') return readSystemTheme();
  return theme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // Стартовое значение — из localStorage. После /auth/me effect ниже
  // подменит на user.preferences.theme, если расходятся.
  const [theme, setTheme] = useState<UiTheme>(() => readStoredTheme());
  // Эффективная тема — отдельный стейт, чтобы в 'auto' можно было
  // реактивно реагировать на смену системной темы без resetа выбора.
  const [effectiveTheme, setEffectiveTheme] = useState<EffectiveTheme>(() =>
    resolveEffective(readStoredTheme())
  );

  // Синхронизация с сервером: когда AuthContext подгрузил user,
  // переключаемся на серверную prefs. Если пользователь разлогинился —
  // ничего не делаем, остаёмся на текущем выборе (последний жил в local).
  useEffect(() => {
    const serverTheme = user?.preferences.theme;
    if (serverTheme && serverTheme !== theme) {
      setTheme(serverTheme);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.preferences.theme]);

  // Каждый раз, когда меняется theme — пересчитываем effective + пишем
  // в localStorage + проставляем data-theme на <html>.
  useEffect(() => {
    const eff = resolveEffective(theme);
    setEffectiveTheme(eff);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // см. readStoredTheme
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = eff;
    }
  }, [theme]);

  // В режиме 'auto' слушаем смену prefers-color-scheme. В 'paper'/'ink'
  // подписка не нужна — пользователь явно выбрал, system не релевантна.
  useEffect(() => {
    if (theme !== 'auto') return;
    if (typeof window === 'undefined' || !window.matchMedia) return;

    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handle = (e: MediaQueryListEvent) => {
      const next: EffectiveTheme = e.matches ? 'ink' : 'paper';
      setEffectiveTheme(next);
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.theme = next;
      }
    };
    // addEventListener поддерживается с Safari 14 / Chrome 73. Старый
    // mql.addListener() оставлять не будем — IE 11 не цель.
    mql.addEventListener('change', handle);
    return () => mql.removeEventListener('change', handle);
  }, [theme]);

  // Снаружи никто не вызывает setTheme напрямую — источник правды для
  // переключателя в табе «Аккаунт» — это AuthContext.updatePreferences.
  // Эффект подписан на user?.preferences.theme и сам подтянет новое
  // значение в локальный стейт. Контекст экспортирует только theme +
  // effectiveTheme как read-only (на случай если кому-то понадобится
  // отрисовать «текущая тёмная» в UI).
  const value = useMemo<ThemeContextValue>(
    () => ({ theme, effectiveTheme }),
    [theme, effectiveTheme]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * Доступ к теме оформления. Бросит, если вызван вне <ThemeProvider>.
 * Использование:
 *   const { theme, effectiveTheme } = useTheme();
 *   if (effectiveTheme === 'ink') { ... }
 */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme должен использоваться внутри <ThemeProvider>');
  }
  return ctx;
}
