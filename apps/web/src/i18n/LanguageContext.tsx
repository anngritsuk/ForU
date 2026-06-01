// =====================================================================
// LanguageContext — провайдер языка интерфейса + хук useT.
//
// Источник правды по приоритету:
//   1. user.preferences.language — если пользователь залогинен.
//   2. localStorage['foru-lang']  — последний выбор, переживший logout.
//   3. 'ru' — дефолт.
//
// На каждое изменение языка делаем три вещи:
//   - обновляем state (для useT перерисовать всё дерево)
//   - кладём в localStorage (чтобы гостевые экраны на следующем входе
//     открывались сразу на нужном языке, до /auth/me-ответа)
//   - проставляем <html lang="..."> (для accessibility и автоматических
//     браузерных подсказок типа translate-bar)
//
// Провайдер вкладывается ВНУТРЬ AuthProvider — ему нужно читать user.
// Гостевые роуты тоже видят язык: useAuth().user там null, провайдер
// просто полагается на localStorage.
// =====================================================================

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useAuth, type UiLanguage } from '../auth/AuthContext';
import { translate } from './dict';

const STORAGE_KEY = 'foru-lang';

interface LanguageContextValue {
  lang: UiLanguage;
  /**
   * Перевод по ключу. Второй аргумент — карта подстановок `{key}` в шаблоне.
   * Если ключ не найден — fallback на ru, потом на сам ключ (видимая «дырка»).
   */
  t: (key: string, params?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

/** Читаем сохранённый язык, валидируем (на случай мусора в localStorage). */
function readStoredLang(): UiLanguage {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'ru' || raw === 'en') return raw;
  } catch {
    // localStorage может быть недоступен в инкогнито с жёсткими настройками;
    // молча падаем на дефолт. Никаких console.error — это не баг.
  }
  return 'ru';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // Стартовое значение — из localStorage. После /auth/me effect ниже
  // подменит на user.preferences.language, если они расходятся.
  const [lang, setLang] = useState<UiLanguage>(() => readStoredLang());

  // Источник правды — серверная prefs.language. Когда AuthContext подгрузил
  // user, синхронизируем стейт. Это же срабатывает после updatePreferences
  // (там setUser обновляет user.preferences.language, и эффект ниже снова
  // вызовется — но если value не поменялось, setLang в setState на то же
  // значение — React сам no-op'нет).
  useEffect(() => {
    const serverLang = user?.preferences.language;
    if (serverLang && serverLang !== lang) {
      setLang(serverLang);
    }
    // Если user только что разлогинился — серверного предпочтения нет,
    // ничего не делаем: остаёмся на текущем (последнем выбранном) языке.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.preferences.language]);

  // Side-effects при смене языка: localStorage + <html lang>.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // см. readStoredLang
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => translate(lang, key, params),
    [lang]
  );

  const value = useMemo(() => ({ lang, t }), [lang, t]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/**
 * Доступ к языку и функции перевода. Бросит, если вызван вне <LanguageProvider>.
 * Использование: const { t, lang } = useT(); … <h1>{t('feed.title')}</h1>
 */
export function useT(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useT должен использоваться внутри <LanguageProvider>');
  }
  return ctx;
}
