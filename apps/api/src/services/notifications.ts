// =====================================================================
// services/notifications.ts — генераторы уведомлений.
//
// Четыре триггера (CLAUDE.md 6.8):
//   - runDailySummaries       — утренняя сводка топа-5 за 24 ч (cron почасовой,
//                                фильтрует пользователей по локальному 08:00)
//   - runWeeklyDigests        — недельный обзор (cron почасовой, фильтр —
//                                локальное воскресенье 08:00)
//   - checkSourceProblems     — источники с status='error' дольше 24 ч (cron
//                                почасовой :15, без TZ-фильтра)
//   - checkWeightChanges      — резкое изменение веса (cron почасовой,
//                                фильтр — локальное 09:00)
//
// Локальное время пользователя:
//   Цель «08:00 утренней сводки» подразумевает 08:00 у пользователя, а не в
//   UTC. Раньше cron бил в `0 8 * * *` (08:00 UTC) — москвич получал в 11:00,
//   житель Владивостока — в 18:00. Теперь cron срабатывает каждый час в :00,
//   а генератор по `Intl.DateTimeFormat(user.preferences.timezone)`
//   сравнивает локальный час пользователя с целевым 08:00 — и шлёт только
//   тем, для кого «сейчас 08:00». Пользователи с пустым `timezone` остаются
//   на UTC (старое поведение для аккаунтов до релиза этой настройки).
//   Эта же логика — у weekly (вс 08:00) и weight-changes (09:00).
//
// Точность ограничена шагом cron'а — час. Это идеально для всех целочисленных
// смещений (Россия, Европа, Америка). Для зон с :30 / :45 (India UTC+5:30,
// Nepal UTC+5:45) уведомление придёт в ближайший локальный :00 — допустимый
// дрейф в 30 мин для дипломного scope.
//
// Каждый генератор:
//   1. Перебирает пользователей с включённым соответствующим флагом
//      (`notifications.daily`, `notifications.weekly` и т.д.).
//   2. (Если переданы scheduledHour / scheduledDayOfWeek) — фильтрует тех,
//      у кого локальное время совпадает с целевым.
//   3. Для каждого собирает данные и при наличии материала кладёт
//      Notification в БД.
//   4. Учитывает канал доставки: для 'email' и 'both' — заглушка
//      (console.log + delivered=['email']); для 'inapp' и 'both' —
//      запись в коллекцию `notifications`.
//
// Дедупликация:
//   - Daily summary: одна запись в день. Если уже есть Notification
//     с kind='daily-summary' за сегодня для этого пользователя — пропускаем.
//   - Weekly digest: одна в неделю (с понедельника). Проверка аналогично.
//   - Source-error: одна запись на каждый sourceId за 7 дней — иначе
//     каждый час нам спамили бы про одну и ту же поломку.
//   - Weight-change: одна на пару (kind, key) за 7 дней.
//
// Admin-эндпоинт `POST /admin/notifications` вызывает генераторы без
// `scheduledHour` — тогда фильтр не применяется и уведомления уходят всем
// включившим флаг пользователям, независимо от их локального времени. Это
// нужно для демо: ткнул — у всех «утренняя сводка» в bell-dropdown.
//
// SMTP-отправка пока заглушка: console.log('[email]', ...) — на дипломную
// защиту достаточно. Включение реального SMTP — отдельная задача, логика
// генераторов её не затронет.
// =====================================================================

import mongoose from 'mongoose';
import { User, type NotificationChannel } from '../models/User.js';
import { Source } from '../models/Source.js';
import { Article } from '../models/Article.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { Notification, type NotificationKind, type NotificationPayload } from '../models/Notification.js';
import { WeightSnapshot } from '../models/WeightSnapshot.js';
import { HiddenArticle } from '../models/HiddenArticle.js';
import { rankArticle, type TopicWeightMap } from './ranking.js';
import { getUserTasteVector } from './userTaste.js';
import { sendEmail, renderEmailHtml, escapeHtml } from './email.js';
import { config } from '../config.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Порог для «резкого» изменения веса (|delta| > 0.3 за неделю). */
const WEIGHT_CHANGE_THRESHOLD = 0.3;

/** Сколько статей включать в daily summary. */
const DAILY_TOP_N = 5;
/** Сколько статей включать в weekly digest. */
const WEEKLY_TOP_N = 8;

/** Результат одного запуска генератора — для логов и admin-эндпоинта. */
export interface GeneratorResult {
  scanned: number;
  created: number;
  skipped: number;
}

/**
 * Опции для cron-вызова генератора. Когда не переданы — фильтр по локальному
 * времени не применяется (это используется в admin-эндпоинте «прогнать
 * генераторы», чтобы демо-кнопка работала в любой час).
 *
 *   scheduledHour     — целевой локальный час пользователя [0..23]. Если
 *                       задан, генератор пропускает пользователей, у которых
 *                       сейчас в их timezone не этот час.
 *   scheduledDayOfWeek — целевой локальный день недели [0..6], где 0 = воскр.
 *                       (соответствует ISO `getUTCDay()` Node.js и `weekday`
 *                       в Intl). Используется только в weekly digest.
 */
export interface ScheduledOptions {
  scheduledHour?: number;
  scheduledDayOfWeek?: number;
}

/**
 * Вычислить локальный час и день недели пользователя по его timezone.
 *
 * Использует `Intl.DateTimeFormat` — стандарт ECMAScript, поддерживается
 * Node.js «из коробки» без зависимостей вроде `date-fns-tz` или `luxon`.
 * IANA-id вроде `Europe/Moscow` или `Asia/Kolkata` принимаются как есть.
 *
 * Пустой timezone и невалидный id (например, опечатка пользователя в API)
 * откатываются к UTC: для аккаунтов, не указавших зону, поведение остаётся
 * прежним — 08:00 UTC. Это сознательное решение из обсуждения с Анной
 * (CLAUDE.md 6.8 «Часовой пояс»): старые аккаунты не должны внезапно начать
 * получать уведомления в другое время.
 *
 * Возвращает `{ hour, dayOfWeek }`, где hour ∈ [0..23], dayOfWeek ∈ [0..6]
 * (0 = воскресенье — как в `Date.getUTCDay()`).
 */
function getLocalTime(timezone: string, now: Date): { hour: number; dayOfWeek: number } {
  const tz = timezone?.trim() || 'UTC';
  try {
    // hourCycle='h23' гарантирует [00..23] вместо локального форматирования
    // (часть локалей возвращает '24' для полуночи или '12 AM').
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    });
    const parts = fmt.formatToParts(now);
    const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
    const hour = parseInt(hourStr, 10);
    const dayMap: Record<string, number> = {
      Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
    };
    return {
      hour: Number.isFinite(hour) ? hour % 24 : 0,
      dayOfWeek: dayMap[weekday] ?? 0,
    };
  } catch {
    // Невалидный timezone-id — fallback на UTC. Лог не плодим: иначе
    // битый профиль одного пользователя забьёт логи при каждом cron'е.
    return { hour: now.getUTCHours(), dayOfWeek: now.getUTCDay() };
  }
}

/**
 * Решить, попадает ли пользователь в текущий тик cron'а. Возвращает true,
 * если опции не заданы (admin-вызов) или если локальные час/день совпадают
 * с целевыми.
 */
function matchesSchedule(
  timezone: string,
  now: Date,
  options: ScheduledOptions
): boolean {
  if (options.scheduledHour === undefined && options.scheduledDayOfWeek === undefined) {
    return true;
  }
  const { hour, dayOfWeek } = getLocalTime(timezone, now);
  if (options.scheduledHour !== undefined && hour !== options.scheduledHour) return false;
  if (options.scheduledDayOfWeek !== undefined && dayOfWeek !== options.scheduledDayOfWeek) return false;
  return true;
}

/**
 * Построить rich-вариант тела письма (subject + plain text + HTML) под
 * конкретный тип уведомления. Каждый kind имеет свой шаблон, опирающийся
 * на структуру payload (см. models/Notification.ts).
 *
 * Возвращает null, если payload неполный (например, weight-change без
 * delta) — тогда отправляющий код пропустит email и оставит только
 * in-app запись.
 */
function buildEmailContent(
  kind: NotificationKind,
  title: string,
  body: string,
  payload?: NotificationPayload
): { subject: string; text: string; html: string } | null {
  const webBase = config.webBaseUrl;

  if (kind === 'daily-summary' || kind === 'weekly-digest') {
    const articles = payload?.articles ?? [];
    if (articles.length === 0) return null;

    // Plain-text: нумерованный список «N. Заголовок · Источник» + URL отдельной
    // строкой (часть клиентов делает URL'ы кликабельными автоматически).
    const textLines = articles
      .map((a, i) => `${i + 1}. ${a.title}\n   ${a.sourceName} · ${a.url}`)
      .join('\n\n');
    const text = `${title}\n\n${textLines}\n\nОткрыть ленту: ${webBase}/`;

    // HTML: список со ссылками на оригинальные статьи (а не на ForU
    // reading-pane: писать туда — лишний клик, и для людей без аккаунта
    // в ForU не сработает).
    const itemsHtml = articles
      .map(
        (a) => `
        <li style="margin-bottom:14px;">
          <a href="${escapeHtml(a.url)}" style="color:#1A1814;text-decoration:none;font-weight:500;">
            ${escapeHtml(a.title)}
          </a>
          <div style="font-size:13px;color:#6E665A;margin-top:2px;">
            ${escapeHtml(a.sourceName)}
          </div>
        </li>`
      )
      .join('');

    const html = renderEmailHtml({
      heading: title,
      bodyHtml: `<ol style="padding-left:20px;margin:0;">${itemsHtml}</ol>`,
      ctaUrl: `${webBase}/`,
      ctaLabel: 'Открыть ленту',
      footnote:
        kind === 'daily-summary'
          ? 'Утренняя сводка приходит ежедневно. Отключить — в Профиль → Уведомления.'
          : 'Недельный обзор приходит по воскресеньям. Отключить — в Профиль → Уведомления.',
    });

    return { subject: title, text, html };
  }

  if (kind === 'source-error') {
    const sourceName = payload?.sourceName ?? 'неизвестный источник';
    const text = `${title}\n\n${body}\n\nУправление источниками: ${webBase}/sources`;
    const html = renderEmailHtml({
      heading: title,
      bodyHtml: `<p>${escapeHtml(body)}</p>
        <p style="color:#6E665A;font-size:13px;">Источник: <strong>${escapeHtml(sourceName)}</strong></p>`,
      ctaUrl: `${webBase}/sources`,
      ctaLabel: 'Открыть «Источники»',
      footnote: 'Уведомления о проблемах с источниками можно отключить в настройках.',
    });
    return { subject: title, text, html };
  }

  if (kind === 'weight-change') {
    const text = `${title}\n\n${body}\n\nАналитика: ${webBase}/analytics\nИнтересы: ${webBase}/interests`;
    const html = renderEmailHtml({
      heading: title,
      bodyHtml: `<p>${escapeHtml(body)}</p>`,
      ctaUrl: `${webBase}/analytics`,
      ctaLabel: 'Открыть аналитику',
      footnote:
        'Уведомления о резком изменении весов помогают замечать дрейф интересов. Отключить — в настройках.',
    });
    return { subject: title, text, html };
  }

  // Неизвестный kind — отвалимся в fallback с plain-text body.
  return {
    subject: title,
    text: `${title}\n\n${body}`,
    html: renderEmailHtml({ heading: title, bodyHtml: `<p>${escapeHtml(body)}</p>` }),
  };
}

/**
 * Создать одно уведомление с учётом канала доставки.
 *
 *   inapp — пишем в коллекцию (delivered=['inapp']).
 *   email — НЕ пишем в коллекцию (нечего показывать в bell-dropdown),
 *           но шлём реальное письмо через sendEmail() (или console.log-
 *           заглушку, если SMTP не сконфигурирован).
 *   both  — пишем в коллекцию И шлём письмо, delivered=['inapp','email'].
 *
 * Возвращает созданное уведомление или null (если канал='email' и в
 * коллекцию не пишем).
 *
 * `userEmail` — адрес пользователя для отправки. Передаётся явно из
 * вызывающего кода, чтобы не делать лишний User.findById внутри (все
 * генераторы уже подняли user.email из БД).
 */
async function deliverNotification(
  userId: mongoose.Types.ObjectId,
  userEmail: string,
  channel: NotificationChannel,
  kind: NotificationKind,
  title: string,
  body: string,
  payload?: NotificationPayload
) {
  const delivered: Array<'inapp' | 'email'> = [];
  if (channel === 'inapp' || channel === 'both') delivered.push('inapp');
  if (channel === 'email' || channel === 'both') {
    // Реальная отправка. Если SMTP не настроен — sendEmail() деградирует
    // в console.log («[email-stub] …»), не бросая исключений.
    const content = buildEmailContent(kind, title, body, payload);
    if (content) {
      const result = await sendEmail({
        to: userEmail,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
      // Помечаем как «доставлено через email» только при ok=true. Если
      // SMTP вернул ошибку — оставляем delivered без 'email', чтобы по
      // полю было видно реальную судьбу.
      if (result.ok) delivered.push('email');
    }
  }

  // Если уведомление никуда не доставляется (теоретически невозможно при
  // валидных значениях channel), не плодим запись в БД.
  if (delivered.length === 0) return null;

  // Если канал=email — пользователь явно НЕ хочет видеть уведомления в UI.
  // Не пишем в коллекцию, чтобы bell-dropdown не показывал то, что должно
  // было уйти только в почту. Решение можно оспаривать, но «выбрал email —
  // не засоряем UI» — самая прямая интерпретация настройки.
  if (channel === 'email') return null;

  const doc = await Notification.create({
    userId,
    kind,
    title,
    body,
    payload,
    delivered,
    read: false,
  });
  return doc;
}

/**
 * Проверить, что у пользователя за последний `windowMs` уже нет
 * уведомления указанного типа (и опционально с конкретным ключом
 * в payload). Используется для дедупликации daily/weekly/source/weight.
 */
async function alreadySent(
  userId: mongoose.Types.ObjectId,
  kind: NotificationKind,
  windowMs: number,
  payloadFilter?: Record<string, unknown>
): Promise<boolean> {
  const since = new Date(Date.now() - windowMs);
  const filter: Record<string, unknown> = {
    userId,
    kind,
    createdAt: { $gte: since },
  };
  if (payloadFilter) {
    for (const [k, v] of Object.entries(payloadFilter)) {
      filter[`payload.${k}`] = v;
    }
  }
  const existing = await Notification.findOne(filter).select('_id').lean();
  return existing !== null;
}

// ─────────────────────────────────────────────────────────────────────
// 1. Daily summary (cron 08:00 UTC)
// ─────────────────────────────────────────────────────────────────────

/**
 * Топ-N статей пользователя за последние 24 ч по `score` ровно так же,
 * как считает /feed: source.weight × topic.weight × freshness × (1+boost).
 */
async function buildDailyTop(userId: mongoose.Types.ObjectId, topN: number) {

  const sources = await Source.find({ userId, active: true }).lean();
  if (sources.length === 0) return [];
  const sourceIds = sources.map((s) => s._id);
  const sourceWeights: Record<string, number> = {};
  const sourceNames: Record<string, string> = {};
  for (const s of sources) {
    sourceWeights[String(s._id)] = s.weight;
    sourceNames[String(s._id)] = s.name;
  }

  // Жёстко скрытые статьи исключаем — пользователь нажал «Скрыть», эта
  // статья не должна возвращаться в утренней/недельной сводке (это была
  // бы регрессия: hide — обещание «больше не показывай», нарушать его
  // через email-канал нелогично).
  const [topicDocs, taste, hiddenIds] = await Promise.all([
    TopicWeight.find({ userId, muted: { $ne: true } }).lean(),
    getUserTasteVector(userId),
    HiddenArticle.distinct('articleId', { userId }),
  ]);
  const userTopics: TopicWeightMap = {};
  for (const t of topicDocs) userTopics[t.topic] = t.weight;

  const since = new Date(Date.now() - DAY_MS);
  const articleFilter: Record<string, unknown> = {
    sourceId: { $in: sourceIds },
    publishedAt: { $gte: since },
  };
  if (hiddenIds.length > 0) articleFilter._id = { $nin: hiddenIds };
  const articles = await Article.find(articleFilter)
    .sort({ publishedAt: -1 })
    .limit(topN * 6) // c запасом для ранжирования
    .lean();

  if (articles.length === 0) return [];

  const ranked = articles
    .map((a) => {
      const sw = sourceWeights[String(a.sourceId)] ?? 0.5;
      const score = rankArticle(a, sw, userTopics, taste);
      return {
        id: String(a._id),
        title: a.title,
        sourceName: sourceNames[String(a.sourceId)] ?? 'Источник',
        url: a.url,
        score,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map(({ id, title, sourceName, url }) => ({ id, title, sourceName, url }));

  return ranked;
}

/**
 * Сгенерировать утренние сводки для всех пользователей с `notifications.daily=true`.
 * Дедупликация — одна запись в день.
 *
 * `options.scheduledHour` фильтрует пользователей по их локальному часу
 * (см. шапку файла). Передаётся cron'ом (8) и не передаётся admin-вызовом.
 */
export async function runDailySummaries(
  options: ScheduledOptions = {}
): Promise<GeneratorResult> {
  const users = await User.find({ 'notifications.daily': true }).lean();
  let created = 0;
  let skipped = 0;
  const now = new Date();

  for (const user of users) {
    const userId = user._id as mongoose.Types.ObjectId;

    // Фильтр по локальному времени. При admin-вызове options пустой —
    // matchesSchedule вернёт true и мы шлём всем включившим флаг.
    if (!matchesSchedule(user.preferences?.timezone ?? '', now, options)) {
      skipped++;
      continue;
    }

    if (await alreadySent(userId, 'daily-summary', DAY_MS)) {
      skipped++;
      continue;
    }

    const top = await buildDailyTop(userId, DAILY_TOP_N);
    if (top.length === 0) {
      // Нечего присылать — не плодим пустую запись «у вас ничего».
      skipped++;
      continue;
    }

    const channel = user.notifications?.channel ?? 'inapp';
    const title = `Утренняя сводка — ${top.length} материал${top.length === 1 ? '' : top.length < 5 ? 'а' : 'ов'} за сутки`;
    const body = top
      .slice(0, 3)
      .map((a, i) => `${i + 1}. ${a.title} · ${a.sourceName}`)
      .join('\n');

    const result = await deliverNotification(
      userId,
      user.email,
      channel,
      'daily-summary',
      title,
      body,
      { articles: top }
    );
    if (result) created++;
    else skipped++;
  }

  return { scanned: users.length, created, skipped };
}

// ─────────────────────────────────────────────────────────────────────
// 2. Weekly digest (cron вс 08:00 UTC)
// ─────────────────────────────────────────────────────────────────────

/**
 * Сгенерировать недельные обзоры. По смыслу — то же, что daily, но
 * окно 7 дней и больше материалов. Добавляем небольшую сводку по
 * самым «выросшим» темам.
 *
 * Cron передаёт `scheduledHour=8, scheduledDayOfWeek=0` (локальное вс 08:00).
 * Admin-вызов — без опций, шлёт всем.
 */
export async function runWeeklyDigests(
  options: ScheduledOptions = {}
): Promise<GeneratorResult> {
  const users = await User.find({ 'notifications.weekly': true }).lean();
  let created = 0;
  let skipped = 0;
  const now = new Date();

  for (const user of users) {
    const userId = user._id as mongoose.Types.ObjectId;

    if (!matchesSchedule(user.preferences?.timezone ?? '', now, options)) {
      skipped++;
      continue;
    }

    if (await alreadySent(userId, 'weekly-digest', WEEK_MS)) {
      skipped++;
      continue;
    }

    // Топ-материалы — переиспользуем buildDailyTop, расширив окно.
    // Дублируем код намеренно: окно нужно настроить, и для weekly
    // отдельная функция читается лучше, чем boolean-параметр.
    const sources = await Source.find({ userId, active: true }).lean();
    if (sources.length === 0) {
      skipped++;
      continue;
    }
    const sourceIds = sources.map((s) => s._id);
    const sourceWeights: Record<string, number> = {};
    const sourceNames: Record<string, string> = {};
    for (const s of sources) {
      sourceWeights[String(s._id)] = s.weight;
      sourceNames[String(s._id)] = s.name;
    }

    // Жёстко скрытые статьи исключаем (то же обоснование, что в
    // buildDailyTop — не возвращать в сводке то, что пользователь скрыл).
    const [topicDocs, taste, hiddenIds] = await Promise.all([
      TopicWeight.find({ userId, muted: { $ne: true } }).lean(),
      getUserTasteVector(userId),
      HiddenArticle.distinct('articleId', { userId }),
    ]);
    const userTopics: TopicWeightMap = {};
    for (const t of topicDocs) userTopics[t.topic] = t.weight;

    const since = new Date(Date.now() - WEEK_MS);
    const weeklyFilter: Record<string, unknown> = {
      sourceId: { $in: sourceIds },
      publishedAt: { $gte: since },
    };
    if (hiddenIds.length > 0) weeklyFilter._id = { $nin: hiddenIds };
    const articles = await Article.find(weeklyFilter)
      .sort({ publishedAt: -1 })
      .limit(WEEKLY_TOP_N * 6)
      .lean();

    if (articles.length === 0) {
      skipped++;
      continue;
    }

    const ranked = articles
      .map((a) => {
        const sw = sourceWeights[String(a.sourceId)] ?? 0.5;
        const score = rankArticle(a, sw, userTopics, taste);
        return {
          id: String(a._id),
          title: a.title,
          sourceName: sourceNames[String(a.sourceId)] ?? 'Источник',
          url: a.url,
          score,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, WEEKLY_TOP_N)
      .map(({ id, title, sourceName, url }) => ({ id, title, sourceName, url }));

    const channel = user.notifications?.channel ?? 'inapp';
    const title = `Недельный обзор — ${ranked.length} ключевых материалов`;
    const body = ranked
      .slice(0, 3)
      .map((a, i) => `${i + 1}. ${a.title} · ${a.sourceName}`)
      .join('\n');

    const result = await deliverNotification(
      userId,
      user.email,
      channel,
      'weekly-digest',
      title,
      body,
      { articles: ranked }
    );
    if (result) created++;
    else skipped++;
  }

  return { scanned: users.length, created, skipped };
}

// ─────────────────────────────────────────────────────────────────────
// 3. Source error (cron почасовой)
// ─────────────────────────────────────────────────────────────────────

/**
 * Перебрать пользователей с `notifications.sourceProblems=true`. Для
 * каждого найти Source с status='error' и lastFetchedAt дольше 24 ч назад
 * (или вовсе не успешно никогда не парсившийся). Создать одно уведомление
 * на каждый такой источник, с дедупликацией 7 дней.
 */
export async function checkSourceProblems(): Promise<GeneratorResult> {
  const users = await User.find({ 'notifications.sourceProblems': true }).lean();
  let created = 0;
  let skipped = 0;

  const cutoff = new Date(Date.now() - DAY_MS);

  for (const user of users) {
    const userId = user._id as mongoose.Types.ObjectId;
    const broken = await Source.find({
      userId,
      status: 'error',
      $or: [
        { lastFetchedAt: { $lt: cutoff } },
        { lastFetchedAt: { $exists: false } },
      ],
    }).lean();

    if (broken.length === 0) continue;

    const channel = user.notifications?.channel ?? 'inapp';

    for (const source of broken) {
      const sourceIdStr = String(source._id);
      if (
        await alreadySent(userId, 'source-error', WEEK_MS, {
          sourceId: sourceIdStr,
        })
      ) {
        skipped++;
        continue;
      }

      const title = `Источник недоступен: ${source.name}`;
      const body = `ForU не может получить материалы из «${source.name}» более 24 часов. Проверьте URL или временно отключите источник.`;

      const result = await deliverNotification(
        userId,
        user.email,
        channel,
        'source-error',
        title,
        body,
        { sourceId: sourceIdStr, sourceName: source.name }
      );
      if (result) created++;
      else skipped++;
    }
  }

  return { scanned: users.length, created, skipped };
}

// ─────────────────────────────────────────────────────────────────────
// 4. Weight change (ежедневный)
// ─────────────────────────────────────────────────────────────────────

/**
 * Для каждого пользователя с `notifications.weightChange=true` сравнить
 * текущие веса источников и тем с теми, что были 7 дней назад в
 * WeightSnapshot. Если |delta| > 0.3 — уведомление, с дедупликацией
 * 7 дней по паре (kind, key).
 *
 * Замечание академическое: 0.3 — это сильное движение для весов [0..1].
 * Сравниваем с самым ранним снимком в окне; альтернатива — взвешенное
 * среднее — даёт сглаженную, но менее «бросающуюся в глаза» картину.
 */
export async function checkWeightChanges(
  options: ScheduledOptions = {}
): Promise<GeneratorResult> {
  const users = await User.find({ 'notifications.weightChange': true }).lean();
  let created = 0;
  let skipped = 0;
  const now = new Date();

  for (const user of users) {
    const userId = user._id as mongoose.Types.ObjectId;

    if (!matchesSchedule(user.preferences?.timezone ?? '', now, options)) {
      skipped++;
      continue;
    }

    const since = new Date(Date.now() - WEEK_MS);

    // Берём самый старый снимок в окне для каждой (kind, key) — это
    // «опорная точка». Сортируем по capturedAt и берём первый встретившийся
    // — Map.set(...) ставит ключ один раз, дальнейшие повторы игнорируем
    // через has().
    const old = await WeightSnapshot.find({
      userId,
      capturedAt: { $gte: since },
    })
      .sort({ capturedAt: 1 })
      .lean();

    if (old.length === 0) continue;

    // Опорное значение: {kind:key → weight} (первое появление в окне).
    const oldest = new Map<string, { label: string; weight: number }>();
    for (const s of old) {
      const k = `${s.kind}:${s.key}`;
      if (!oldest.has(k)) oldest.set(k, { label: s.label, weight: s.weight });
    }

    // Текущие значения: для source — берём из Source.weight (свежее, чем
    // последний WeightSnapshot), для topic — из TopicWeight.weight.
    const [currentSources, currentTopics] = await Promise.all([
      Source.find({ userId }).select('_id name weight').lean(),
      TopicWeight.find({ userId, muted: { $ne: true } }).select('topic weight').lean(),
    ]);

    const currentMap = new Map<string, { label: string; weight: number }>();
    for (const s of currentSources) {
      currentMap.set(`source:${String(s._id)}`, { label: s.name, weight: s.weight });
    }
    for (const t of currentTopics) {
      currentMap.set(`topic:${t.topic}`, { label: t.topic, weight: t.weight });
    }

    const channel = user.notifications?.channel ?? 'inapp';

    for (const [key, ref] of oldest.entries()) {
      const current = currentMap.get(key);
      if (!current) continue;
      const delta = current.weight - ref.weight;
      if (Math.abs(delta) < WEIGHT_CHANGE_THRESHOLD) continue;

      const [kindRaw, keyId] = key.split(':');
      const isSource = kindRaw === 'source';

      if (
        await alreadySent(userId, 'weight-change', WEEK_MS, isSource
          ? { sourceId: keyId }
          : { topic: keyId })
      ) {
        skipped++;
        continue;
      }

      const arrow = delta > 0 ? '↑' : '↓';
      const what = isSource ? 'источник' : 'тема';
      const title = `${arrow} Резкое изменение веса: ${current.label}`;
      const body = `Вес ${what}а «${current.label}» изменился на ${delta > 0 ? '+' : ''}${delta.toFixed(2)} за последнюю неделю (с ${ref.weight.toFixed(2)} до ${current.weight.toFixed(2)}).`;

      const payload: NotificationPayload = isSource
        ? { sourceId: keyId, sourceName: current.label, delta, weight: current.weight }
        : { topic: keyId, delta, weight: current.weight };

      const result = await deliverNotification(
        userId,
        user.email,
        channel,
        'weight-change',
        title,
        body,
        payload
      );
      if (result) created++;
      else skipped++;
    }
  }

  return { scanned: users.length, created, skipped };
}

// ─────────────────────────────────────────────────────────────────────
// Бонус: обновить статус источников по событиям (для source-error)
//
// Чтобы checkSourceProblems() имел смысл, кто-то должен пометить упавший
// источник как status='error'. Это уже делает refreshOneSource() в
// services/poll.ts — при сетевой ошибке или 5xx от ML. На наше счастье —
// никакого нового кода не требуется. Просто опираемся на существующее
// поведение.
// ─────────────────────────────────────────────────────────────────────

/** Прогнать все 4 генератора подряд — для удобства admin-эндпоинта. */
export async function runAllGenerators(): Promise<{
  daily: GeneratorResult;
  weekly: GeneratorResult;
  sourceProblems: GeneratorResult;
  weightChanges: GeneratorResult;
}> {
  const [daily, weekly, sourceProblems, weightChanges] = await Promise.all([
    runDailySummaries(),
    runWeeklyDigests(),
    checkSourceProblems(),
    checkWeightChanges(),
  ]);
  return { daily, weekly, sourceProblems, weightChanges };
}
