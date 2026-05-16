// =====================================================================
// HTTP-клиент для общения с Node.js API.
//
// Зачем нужна обёртка над fetch:
//   - Один источник правды для базового URL (из переменной окружения)
//   - Автоматическая обработка JSON
//   - Удобное место для добавления авторизации (когда дойдём до JWT)
//   - Единая обработка ошибок
//
// Использование:
//   const items = await api<FeedItem[]>('/feed');
//   await api('/events', { method: 'POST', body: { ... } });
// =====================================================================

/** Базовый URL API. Vite подставляет значение из .env (VITE_API_URL). */
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

/** Опции запроса — расширенный RequestInit с типизированным body. */
interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  /** Тело запроса — будет автоматически сериализовано в JSON. */
  body?: unknown;
  /** Дополнительные заголовки. */
  headers?: Record<string, string>;
}

/**
 * Универсальный запрос к API.
 *
 * @param path — путь относительно BASE_URL, начинается со слэша ('/feed')
 * @param opts — метод, тело, доп. заголовки
 * @returns распарсенный JSON-ответ типа T
 * @throws Error с текстом ответа, если сервер вернул не-2xx
 */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {} } = opts;

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    // Body передаём только если он есть и метод позволяет.
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    // Пытаемся достать текст ошибки из ответа сервера.
    const text = await response.text();
    throw new Error(
      `API ${method} ${path} → ${response.status}: ${text || response.statusText}`
    );
  }

  // 204 No Content — тела нет, возвращаем undefined.
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}
