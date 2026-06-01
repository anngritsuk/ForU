// =====================================================================
// HTTP-клиент для общения с Node.js API.
//
// Зачем нужна обёртка над fetch:
//   - Один источник правды для базового URL (из переменной окружения)
//   - Автоматическая обработка JSON
//   - Прокидывание HttpOnly cookie с JWT во ВСЕХ запросах (credentials: 'include')
//   - Прозрачное обновление access-токена через POST /auth/refresh при 401
//   - Централизованная обработка 401: автоматический редирект на /login
//   - Единая обработка ошибок
//
// Refresh-flow:
//   API теперь выпускает короткоживущий access-JWT (15 мин) + refresh
//   (30 дней). При истечении access сервер отдаёт 401. Клиент в этом
//   случае:
//     1. Молча зовёт POST /auth/refresh. Refresh-cookie уходит сам через
//        credentials: 'include'; в ответ сервер выдаёт свежий access.
//     2. Повторяет исходный запрос — обычно уже успешно.
//     3. Если /auth/refresh тоже вернул 401 — refresh-сессия мертва
//        (logout с другого устройства, истечение, ручной отзыв). Тогда
//        выкидываем на /login.
//   Все параллельные 401 ждут одного in-flight refresh (через общий
//   Promise) — иначе при загрузке страницы с 5 параллельными запросами
//   мы дёргали бы /auth/refresh пять раз.
//
// Использование:
//   const { items } = await api<{ items: FeedItem[] }>('/feed');
//   await api('/events', { method: 'POST', body: { ... } });
// =====================================================================

/** Базовый URL API. Vite подставляет значение из .env (VITE_API_URL). */
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

/**
 * Ошибка API с HTTP-статусом. Используем вместо `Error`, чтобы
 * на местах вызова можно было различать 401/404/500 без парсинга строк.
 */
export class ApiError extends Error {
  constructor(public status: number, public body: string, public path: string) {
    super(`${path} → ${status}: ${body}`);
    this.name = 'ApiError';
  }
}

/** Опции запроса — расширенный RequestInit с типизированным body. */
interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  /** Тело запроса — будет автоматически сериализовано в JSON. */
  body?: unknown;
  /** Дополнительные заголовки. */
  headers?: Record<string, string>;
  /**
   * Подавить авто-редирект на /login при 401.
   * Нужен для эндпоинтов вроде /auth/me, которые сами проверяют
   * «залогинен ли пользователь» — для них 401 это нормальный ответ,
   * а не повод выкидывать на страницу входа.
   */
  silent401?: boolean;
}

/**
 * Общий in-flight refresh: первый 401 запускает /auth/refresh, все
 * последующие 401 в этот момент ждут тот же Promise. Так мы не дёргаем
 * рефреш 5 раз подряд при первой загрузке страницы.
 *
 * Значение Promise<boolean>: true = refresh успешен, false = не удалось
 * (refresh мёртв или ошибка сети). На false вызывающий считает запрос
 * окончательно проваленным и обрабатывает 401 обычным образом
 * (редирект на /login, если не silent401).
 */
let refreshInFlight: Promise<boolean> | null = null;

/** Дёрнуть /auth/refresh и закешировать промис для параллельных вызывателей. */
function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = fetch(`${BASE_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    // На /auth/refresh нет тела — но Content-Type не повредит.
    headers: { 'Content-Type': 'application/json' },
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      // Снимаем «in-flight» в следующем тике — чтобы все ожидающие
      // получили результат, и только после этого следующий 401 мог
      // снова запустить рефреш.
      setTimeout(() => {
        refreshInFlight = null;
      }, 0);
    });
  return refreshInFlight;
}

/**
 * Универсальный запрос к API.
 *
 * @param path — путь относительно BASE_URL, начинается со слэша ('/feed')
 * @param opts — метод, тело, доп. заголовки
 * @returns распарсенный JSON-ответ типа T
 * @throws ApiError со статусом и текстом, если сервер вернул не-2xx
 */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, silent401 = false } = opts;

  const doFetch = () =>
    fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      // credentials: 'include' нужен для HttpOnly cookie с JWT.
      // Без него fetch не отправит cookie на кросс-origin запрос
      // (фронт на :5173, API на :4000). CORS на бэке тоже настроен
      // с credentials: true — иначе браузер отбросит ответ.
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let response = await doFetch();

  // Refresh-flow: ровно один раз пытаемся обменять refresh на свежий
  // access. Без флага «уже пробовали» можно было бы зациклиться, если
  // /auth/refresh сам возвращает 401, а потом первый retry тоже 401.
  //
  // Эндпоинты /auth/login, /auth/register, /auth/refresh, /auth/logout
  // — исключаем, для них 401 это смысловой ответ, не «истёкший токен».
  // Без исключения /auth/login с неверным паролем дёрнул бы /auth/refresh
  // на пустом месте.
  const isAuthEndpoint =
    path === '/auth/login' ||
    path === '/auth/register' ||
    path === '/auth/refresh' ||
    path === '/auth/logout';

  if (response.status === 401 && !isAuthEndpoint) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      // Получили новый access — повторяем исходный запрос. Ровно один раз:
      // если повторный 401 — значит, сессия действительно мертва (race
      // между refresh и logout на другом устройстве, например).
      response = await doFetch();
    }
  }

  if (!response.ok) {
    // 401 — пользователь не залогинен или сессия истекла.
    // По умолчанию редиректим на /login, чтобы не показывать пользователю
    // «голую» страницу с ошибкой. silent401 — escape hatch для /auth/me и
    // подобных эндпоинтов, где 401 это валидный ответ.
    if (response.status === 401 && !silent401) {
      // Не редиректим, если уже на /login или /register — иначе зациклимся.
      const current = window.location.pathname;
      if (current !== '/login' && current !== '/register') {
        window.location.href = '/login';
      }
    }
    const text = await response.text();
    throw new ApiError(response.status, text || response.statusText, `API ${method} ${path}`);
  }

  // 204 No Content — тела нет, возвращаем undefined.
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}
