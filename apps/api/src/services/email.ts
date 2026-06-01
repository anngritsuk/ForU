// =====================================================================
// services/email.ts — тонкая обёртка над nodemailer для SMTP-отправки.
//
// Используется в трёх местах:
//   1. routes/auth.ts → password reset (письмо со ссылкой /reset-password)
//   2. routes/auth.ts → email change (письмо со ссылкой /confirm-email
//      на НОВЫЙ адрес + уведомление на СТАРЫЙ адрес)
//   3. services/notifications.ts → daily / weekly / source-error /
//      weight-change (по каналу 'email' или 'both')
//   4. routes/auth.ts → 2FA enable (уведомление на текущий email)
//
// Архитектурное решение — graceful degradation:
//   Если SMTP-креденшлы не заданы в .env (SMTP_HOST / SMTP_USER /
//   SMTP_PASS), сервис ВМЕСТО реальной отправки логирует тело письма в
//   stdout с префиксом `[email-stub]`. Это сохраняет старое поведение
//   заглушки: проект запускается «из коробки» в любой среде разработки
//   без необходимости настраивать почтовый ящик. Реальная отправка
//   включается просто заполнением переменных окружения.
//
// Альтернативу «всегда требовать SMTP-конфиг» отверг: dev-окружение
// разработчика и CI должны работать без секретов. То же решение
// применено в config.ts для `adminEmails`: пустая строка — безопасный
// дефолт, никакого падения на старте.
//
// Безопасность:
//   - Креденшлы читаются только через process.env (никогда не логируются).
//   - Pool отключён, timeout 10 секунд: SMTP-релей не должен подвешивать
//     обработчик HTTP-запроса дольше этого.
//   - Ошибки отправки НЕ роняют родительский handler — пользователь
//     получает успешный ответ (для password-reset/forgot мы и так
//     отвечаем 200 независимо от наличия адреса — защита от enumeration).
// =====================================================================

import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

/**
 * Кэшируем один transporter на весь lifecycle процесса — пул TCP-
 * соединений к SMTP-релею открывается лениво при первой отправке и живёт
 * до завершения процесса. Это в разы дешевле, чем создавать transporter
 * на каждое письмо (особенно для cron'ов уведомлений, где за один тик
 * может уйти сотня писем).
 */
let cachedTransporter: Transporter | null = null;
/** Флаг — мы уже залогировали «SMTP не сконфигурирован»? Чтобы не спамить. */
let stubWarningPrinted = false;

/**
 * Получить настроенный transporter или null, если креденшлы пустые.
 *
 * Возвращаем null (а не throw), потому что отсутствие конфига — это
 * нормальный режим работы (dev/CI), а не ошибка. Вызывающий код проверит
 * null и упадёт в console.log-заглушку.
 */
function getTransporter(): Transporter | null {
  const { host, port, secure, user, pass } = config.smtp;

  // Минимальный набор для реальной отправки: хост + хотя бы пара
  // user/pass. На некоторых внутренних релеях AUTH не нужен, но для
  // Gmail/Yandex/Mailgun-SMTP — обязательно.
  if (!host || !user || !pass) {
    if (!stubWarningPrinted) {
      console.log(
        '[email] SMTP не настроен (нет SMTP_HOST/SMTP_USER/SMTP_PASS) — письма уходят в console.log как заглушка'
      );
      stubWarningPrinted = true;
    }
    return null;
  }

  if (cachedTransporter) return cachedTransporter;

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure, // true для 465 (implicit TLS), false для 587 (STARTTLS)
    auth: { user, pass },
    // Pool отключён: на дипломном scope нагрузка мизерная (десятки писем
    // в сутки), а pool усложняет диагностику зависших соединений.
    pool: false,
    // 10 сек на полный диалог SMTP — больше нет смысла держать запрос.
    connectionTimeout: 10_000,
    socketTimeout: 10_000,
  });

  return cachedTransporter;
}

/**
 * Параметры одной отправки. Тело письма обязательно в text (plain-text
 * fallback для клиентов вроде mutt/Gmail-mobile-quick-preview), HTML —
 * опциональный rich-вариант.
 */
export interface SendEmailParams {
  to: string;
  subject: string;
  /** Plain-text тело — обязательно (RFC 5322: письмо без text/plain
   *  плохо рендерится на части клиентов и зачастую попадает в spam). */
  text: string;
  /** HTML-вариант — опционально. Если задан, отправляется как
   *  multipart/alternative вместе с text. */
  html?: string;
}

/** Результат отправки — для логов вызывающего кода. */
export interface SendEmailResult {
  ok: boolean;
  /** true, если письмо ушло в console.log (SMTP не сконфигурирован). */
  stub: boolean;
  /** Сообщение об ошибке, если ok=false. */
  error?: string;
}

/**
 * Отправить одно письмо. Не бросает исключений: при сетевой ошибке /
 * отказе SMTP-сервера возвращает `{ ok: false, error }`, чтобы родительский
 * обработчик мог продолжить (например, всё равно ответить 200, как делает
 * /auth/password/forgot ради защиты от enumeration).
 *
 * Если SMTP-креденшлы пустые — пишет тело в console.log и возвращает
 * `{ ok: true, stub: true }`. Это позволяет writing-flow в коде остаться
 * единым: `await sendEmail(...)` — и не разветвлять вызывающую сторону
 * на «есть SMTP / нет SMTP».
 */
export async function sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
  const transporter = getTransporter();

  if (!transporter) {
    // Заглушка: логируем в stdout с разделителем. Этого достаточно для
    // дипломной демки — токен/ссылку можно вытащить из логов API.
    console.log(
      `[email-stub] to=${params.to} subject="${params.subject}"\n${params.text}\n--- end ---`
    );
    return { ok: true, stub: true };
  }

  // Если SMTP_FROM не задан — используем SMTP_USER. Gmail и Yandex
  // отбрасывают письма с FROM, не совпадающим с аутентифицированным
  // пользователем, поэтому подмена нужна именно для других релеев
  // (Mailgun, корпоративный SMTP с разрешённым алиасингом).
  const from = config.smtp.from || config.smtp.user;

  try {
    await transporter.sendMail({
      from,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    console.log(`[email] sent to=${params.to} subject="${params.subject}"`);
    return { ok: true, stub: false };
  } catch (err) {
    // Не роняем родительский handler: для password-reset/forgot
    // и notifications-cron'ов ошибка SMTP — это «не доставили», не «упал
    // эндпоинт». Логируем для диагностики и возвращаем структурированный
    // результат.
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[email] FAILED to=${params.to} subject="${params.subject}": ${msg}`);
    return { ok: false, stub: false, error: msg };
  }
}

// ─────────────────────────────────────────────────────────────────────
// Хелперы для построения HTML/text писем.
//
// Дизайн писем сознательно ОЧЕНЬ простой: ForU использует тёплую палитру
// (paper + ink + ember), но повторять её в HTML-письме контр-продуктивно.
// Большинство почтовых клиентов режут CSS, фоны и шрифты; письмо должно
// читаться даже в plain-text-режиме. Поэтому HTML — лишь лёгкая разметка
// (заголовок, абзацы, кнопка-ссылка), а text-fallback — полноценный.
// ─────────────────────────────────────────────────────────────────────

/**
 * Простой HTML-шаблон письма: тонкая обёртка с inline-стилями.
 * Inline — потому что Gmail / Outlook / большинство клиентов вырезают
 * `<style>` блоки, оставляя только style="" атрибуты.
 *
 * Фирменные цвета аккуратно повторяют дизайн-систему (`--ink-0`,
 * `--bg-app`, `--ember-400`), но без зависимости от CSS-переменных —
 * хардкод hex'ов, как и положено в email.
 */
export function renderEmailHtml(args: {
  heading: string;
  bodyHtml: string;
  ctaUrl?: string;
  ctaLabel?: string;
  footnote?: string;
}): string {
  const { heading, bodyHtml, ctaUrl, ctaLabel, footnote } = args;

  const button = ctaUrl && ctaLabel
    ? `
      <div style="margin: 32px 0;">
        <a href="${escapeHtml(ctaUrl)}"
           style="background:#D9701A;color:#FBF7EF;text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:600;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:inline-block;">
          ${escapeHtml(ctaLabel)}
        </a>
      </div>`
    : '';

  const foot = footnote
    ? `<p style="color:#6E665A;font-size:13px;margin-top:32px;line-height:1.5;">${escapeHtml(footnote)}</p>`
    : '';

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#F6F1E8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1A1814;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F1E8;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="background:#FBF7EF;border-radius:10px;padding:40px;max-width:560px;">
          <tr>
            <td>
              <p style="font-size:14px;color:#6E665A;margin:0 0 24px;letter-spacing:0.08em;text-transform:uppercase;">ForU</p>
              <h1 style="font-size:24px;margin:0 0 16px;font-weight:600;line-height:1.3;color:#1A1814;">
                ${escapeHtml(heading)}
              </h1>
              <div style="font-size:15px;line-height:1.6;color:#3B362D;">
                ${bodyHtml}
              </div>
              ${button}
              ${foot}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Экранирование HTML — минимальный набор для предотвращения инъекций
 * пользовательских строк (имя источника, тема, заголовок статьи)
 * в HTML-тело. Не претендуем на DOMPurify-уровень — здесь весь HTML
 * мы строим сами, единственный вектор — данные из БД, которые мы и так
 * контролируем.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
