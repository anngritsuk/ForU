// =====================================================================
// Роуты аутентификации.
//
//   POST /auth/register — создать аккаунт и сразу залогинить
//   POST /auth/login    — вход по email/паролю
//   POST /auth/logout   — выход: серверно отозвать текущую сессию
//   POST /auth/refresh  — обменять refresh-токен на свежий access
//   GET  /auth/me       — кто я (нужен фронту при загрузке)
//   ... PATCH /me, DELETE /me, /password, /password/forgot, /password/reset, /me/stats
//
// Сессия:
//   - Серверный документ Session (см. models/Session.ts).
//   - access-JWT в HttpOnly cookie `token`, 15 минут. Содержит `sub`
//     (userId) и `sid` (ссылка на Session).
//   - refresh-токен в HttpOnly cookie `refresh_token`, 30 дней. Опаковый
//     hex; в БД хранится только sha256-хеш.
//
// Серверный отзыв:
//   POST /auth/logout удаляет Session по `sid` из access-токена. После
//   этого даже не истёкший access-JWT перестаёт работать (requireAuth
//   проверяет Session). Это и есть «logout не делает JWT невалидным
//   до exp» из CLAUDE.md §7 — теперь делает.
//
// Cookie-атрибуты:
//   - HttpOnly: JavaScript на фронте не имеет к ним доступа — защита от
//     XSS, при которой украденный токен сразу даёт сессию.
//   - SameSite=Lax: cookie не уходят с межсайтовых POST'ов — защита
//     от CSRF. Lax (а не Strict), потому что фронт на :5173, API на :4000.
//   - Secure: только в production (HTTPS). На dev — false, иначе браузер
//     не сохранит cookie от http-сервера.
//   - Path=/: оба cookie ходят по всем эндпоинтам. refresh-токен можно
//     было бы ограничить Path=/auth/refresh для меньшей поверхности
//     атаки, но HttpOnly + SameSite=Lax уже хорошо защищают, а Path=/
//     упрощает логаут (он читает refresh-cookie для подстраховки).
// =====================================================================

import { Router } from 'express';
import crypto from 'node:crypto';
import qrcode from 'qrcode';
import { User, DEFAULT_PREFERENCES, type UserPreferences } from '../models/User.js';
import { PasswordResetToken } from '../models/PasswordResetToken.js';
import { EmailChangeToken } from '../models/EmailChangeToken.js';
import { Event } from '../models/Event.js';
import { Source } from '../models/Source.js';
import { SavedArticle } from '../models/SavedArticle.js';
import { HiddenArticle } from '../models/HiddenArticle.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { WeightSnapshot } from '../models/WeightSnapshot.js';
import { Article } from '../models/Article.js';
import { hashPassword, verifyPassword } from '../services/password.js';
import {
  issueAccessToken,
  verifyToken,
  ACCESS_TOKEN_TTL_SEC,
  REFRESH_TOKEN_TTL_SEC,
} from '../services/jwt.js';
import {
  createSession,
  findSessionByRefreshToken,
  revokeSession,
  revokeSessionByUser,
  revokeUserSessions,
  revokeOtherSessions,
  listUserSessions,
} from '../services/session.js';
import { requireAuth, parseCookies } from '../middleware/auth.js';
import { invalidateTasteCache } from '../services/userTaste.js';
import {
  generateTotpSecret,
  verifyTotp,
  buildOtpauthUrl,
  TOTP_CONSTANTS,
} from '../services/totp.js';
import {
  generateBackupCodes,
  hashBackupCodes,
  consumeBackupCode,
  BACKUP_CODES_CONSTANTS,
} from '../services/backupCodes.js';
import {
  issueChallengeToken,
  verifyChallengeToken,
} from '../services/twoFactorChallenge.js';
import { sendEmail, renderEmailHtml, escapeHtml } from '../services/email.js';
import { config } from '../config.js';

const router = Router();

const ACCESS_COOKIE = 'token';
const REFRESH_COOKIE = 'refresh_token';
/** В dev (NODE_ENV !== 'production') Secure=false — иначе браузер не сохранит cookie через http. */
const IS_PROD = process.env.NODE_ENV === 'production';

/**
 * Собрать строку Set-Cookie для access-токена.
 * Атрибуты: HttpOnly, Path=/, Max-Age=15м, SameSite=Lax, в проде ещё Secure.
 */
function buildAccessCookie(token: string): string {
  const parts = [
    `${ACCESS_COOKIE}=${token}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${ACCESS_TOKEN_TTL_SEC}`,
    'SameSite=Lax',
  ];
  if (IS_PROD) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Cookie для refresh-токена. Те же атрибуты, что у access, но дольше Max-Age.
 * Path=/ — чтобы logout мог его прочитать. Можно сузить до /auth/refresh
 * для меньшей поверхности атаки, но тогда логаут потеряет refresh-cookie
 * и в случае утерянного access не сможет почистить за собой.
 */
function buildRefreshCookie(token: string): string {
  const parts = [
    `${REFRESH_COOKIE}=${token}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${REFRESH_TOKEN_TTL_SEC}`,
    'SameSite=Lax',
  ];
  if (IS_PROD) parts.push('Secure');
  return parts.join('; ');
}

/** Cookie с истёкшим Max-Age — браузер удаляет её сразу. */
function buildExpiredCookie(name: string): string {
  const parts = [`${name}=`, 'HttpOnly', 'Path=/', 'Max-Age=0', 'SameSite=Lax'];
  if (IS_PROD) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Установить обе cookie (access + refresh) одним вызовом setHeader.
 * Express допускает массив значений Set-Cookie — браузер прочитает оба.
 */
function setAuthCookies(res: import('express').Response, accessToken: string, refreshToken: string) {
  res.setHeader('Set-Cookie', [buildAccessCookie(accessToken), buildRefreshCookie(refreshToken)]);
}

/** Стереть обе cookie. */
function clearAuthCookies(res: import('express').Response) {
  res.setHeader('Set-Cookie', [
    buildExpiredCookie(ACCESS_COOKIE),
    buildExpiredCookie(REFRESH_COOKIE),
  ]);
}

/**
 * Достать первый IP из X-Forwarded-For (если за прокси) или req.ip.
 * Для UI «активные сессии» нужно отображаемое значение, не строгая
 * аутентификация — достаточно best-effort.
 */
function extractIp(req: import('express').Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    // Может быть «clientIp, proxy1, proxy2» — берём первый.
    return fwd.split(',')[0].trim();
  }
  return req.ip ?? '';
}

/**
 * Единый whitelist полей, которые мы отдаём фронту в auth-ответах.
 * Держим в одном месте, чтобы register / login / me / patch не разъехались.
 * passwordHash сюда сознательно не попадает (он select:false, но дополнительно
 * перестраховываемся явным отбором).
 */
type UserLike = {
  _id: unknown;
  email: string;
  name: string;
  interestMode?: 'auto' | 'manual';
  preferences?: Partial<UserPreferences> | { toObject(): Partial<UserPreferences> };
  twoFactor?: {
    enabled?: boolean;
    enabledAt?: Date | null;
    backupCodes?: string[];
    // secret и lastUsedTotpStep сюда сознательно не указываем — они
    // никогда не должны попадать в ответ. Поле select:false на схеме,
    // но даже если случайно подгрузим — спред subdocument'а защищён
    // через plainTwoFactor() ниже.
  } | { toObject(): { enabled?: boolean; enabledAt?: Date | null; backupCodes?: string[] } };
};

/**
 * Привести user.preferences к plain-объекту.
 *
 * В разных code path сюда попадает либо чистый POJO (после `.lean()`),
 * либо Mongoose-subdocument (после `User.create()` / `findOne()` без lean).
 * Спред Mongoose-subdocument'а опасен: он тянет внутренности — `$__parent`
 * (ссылка на родительский документ, в т.ч. с passwordHash), `$__`, `_doc`.
 * Они попадают в JSON-ответ → реальная утечка хеша пароля и общий мусор
 * в `user.preferences` на фронте, из-за которого `Object.keys(preferences)`
 * и подобные итерации ломаются.
 *
 * Лечится одним из двух: `.toObject()` у subdocument'а (Mongoose сам
 * отдаст чистый POJO с разрешёнными полями) либо использование как есть,
 * если уже plain. Здесь — type guard через наличие метода `toObject`.
 */
function plainPreferences(
  prefs: UserLike['preferences']
): Partial<UserPreferences> {
  if (!prefs) return {};
  if (typeof (prefs as { toObject?: unknown }).toObject === 'function') {
    return (prefs as { toObject(): Partial<UserPreferences> }).toObject();
  }
  return prefs as Partial<UserPreferences>;
}

/**
 * Привести user.twoFactor к plain-объекту — та же защита от спреда
 * Mongoose-subdocument, что и у plainPreferences (см. выше).
 */
function plainTwoFactor(
  tf: UserLike['twoFactor']
): { enabled?: boolean; enabledAt?: Date | null; backupCodes?: string[] } {
  if (!tf) return {};
  if (typeof (tf as { toObject?: unknown }).toObject === 'function') {
    return (tf as { toObject(): { enabled?: boolean; enabledAt?: Date | null; backupCodes?: string[] } }).toObject();
  }
  return tf;
}

function serializeUser(user: UserLike) {
  // Сливаем сохранённые поля с дефолтами — у старых аккаунтов (созданных до
  // появления preferences) поля в БД нет, и без merge фронт получил бы
  // undefined и сломался на сравнениях с дефолтами.
  const preferences: UserPreferences = {
    ...DEFAULT_PREFERENCES,
    ...plainPreferences(user.preferences),
  };

  // 2FA: отдаём только три публичных поля — включена ли, когда включена,
  // и сколько backup-кодов осталось. Сам secret и хеши кодов не передаём
  // никогда, даже если случайно подгрузились (select:false должен защищать,
  // но дополнительная фильтрация на serializer — defence in depth).
  const tf = plainTwoFactor(user.twoFactor);
  const twoFactor = {
    enabled: tf.enabled === true,
    enabledAt: tf.enabledAt ?? null,
    backupCodesRemaining: Array.isArray(tf.backupCodes) ? tf.backupCodes.length : 0,
  };

  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    interestMode: user.interestMode ?? 'auto',
    preferences,
    twoFactor,
  };
}

/**
 * POST /auth/register
 * Body: { email, name, password }
 *
 * Создаёт пользователя, хеширует пароль через scrypt, выпускает access +
 * refresh, оба кладёт в HttpOnly cookie. Пользователь после регистрации
 * уже залогинен.
 */
router.post('/register', async (req, res) => {
  try {
    const { email, name, password } = req.body ?? {};

    // Простая валидация. На фронте уже стоят required, но бэк не должен
    // верить фронту: запрос мог прийти из curl.
    if (!email || !name || !password) {
      return res.status(400).json({ error: 'Нужны email, name и password' });
    }
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
    }

    // E-mail приводим к lowercase до проверки на дубль — иначе «Anna@x»
    // и «anna@x» пройдут как разные, а Mongo потом упадёт на уникальном индексе.
    const normalizedEmail = String(email).toLowerCase().trim();

    const exists = await User.findOne({ email: normalizedEmail });
    if (exists) {
      // 409 — стандартный код «конфликт ресурса», подходит лучше 400.
      return res.status(409).json({ error: 'Аккаунт с таким email уже существует' });
    }

    const user = await User.create({
      email: normalizedEmail,
      name: String(name).trim(),
      passwordHash: hashPassword(password),
    });

    const session = await createSession({
      userId: user._id as import('mongoose').Types.ObjectId,
      userAgent: req.headers['user-agent'] ?? '',
      ip: extractIp(req),
    });
    const accessToken = issueAccessToken(String(user._id), session.sessionId);
    setAuthCookies(res, accessToken, session.refreshToken);

    // В ответе НЕ возвращаем passwordHash — он select:false, но дополнительно
    // явно отдадим только поля, нужные UI (см. serializeUser выше).
    res.status(201).json(serializeUser(user));
  } catch (err) {
    console.error('[POST /auth/register]', err);
    res.status(500).json({ error: 'Не удалось создать аккаунт' });
  }
});

/**
 * POST /auth/login
 * Body: { email, password }
 *
 * Возвращаем одинаковый текст ошибки для «нет такого пользователя» и
 * «неверный пароль» — чтобы атакующий не мог по разным сообщениям
 * проверять, какие email зарегистрированы (enumeration attack).
 *
 * При успехе создаём новую Session — старые сессии пользователя не
 * трогаем. Семантика «вход на ещё одном устройстве», не «вход везде
 * перезапускает». Старые сессии гасит logout / удаление аккаунта /
 * forgot-password reset.
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Нужны email и password' });
    }

    const normalizedEmail = String(email).toLowerCase().trim();

    // passwordHash скрыт select:false — явно подгружаем его обратно.
    const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
    if (!user) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    if (!verifyPassword(String(password), user.passwordHash)) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    // Если у пользователя включён 2FA — НЕ создаём сессию сразу. Возвращаем
    // короткоживущий challenge-токен (5 минут, signed JWT с typ='2fa_challenge')
    // и ждём, что фронт пришлёт его в POST /auth/2fa/verify вместе с TOTP-кодом.
    // Cookie на этом шаге не выставляем — пользователь ещё не аутентифицирован
    // полностью.
    if (user.twoFactor?.enabled) {
      const challengeToken = issueChallengeToken(String(user._id));
      return res.json({
        requires2FA: true,
        challengeToken,
        // ttlSeconds — для UX-таймера на фронте «осталось 04:59».
        challengeTtlSeconds: 5 * 60,
      });
    }

    const session = await createSession({
      userId: user._id as import('mongoose').Types.ObjectId,
      userAgent: req.headers['user-agent'] ?? '',
      ip: extractIp(req),
    });
    const accessToken = issueAccessToken(String(user._id), session.sessionId);
    setAuthCookies(res, accessToken, session.refreshToken);

    res.json(serializeUser(user));
  } catch (err) {
    console.error('[POST /auth/login]', err);
    res.status(500).json({ error: 'Не удалось войти' });
  }
});

/**
 * POST /auth/logout
 *
 * Серверный отзыв: удаляем документ Session по `sid` из access-токена.
 * После этого даже не истёкший access JWT перестаёт работать (requireAuth
 * проверяет наличие сессии в БД).
 *
 * Особый случай: пришёл запрос БЕЗ валидного access (cookie стёрта,
 * токен подделан, exp давно прошёл). Тогда `sid` мы прочитать не можем,
 * но можем попробовать вытащить сессию через refresh-cookie — на случай,
 * если у клиента остался refresh, но access уже не работает. Если и
 * этого нет — просто стираем cookie у клиента и отвечаем 200: пользователь
 * не должен зависать в «выйти не получается».
 */
router.post('/logout', async (req, res) => {
  try {
    // Сначала пробуем по access (стандартный путь): через requireAuth-
    // парсинг, но без жёсткого 401. Если access валиден — у нас есть sid.
    // Парсим вручную, чтобы не пускать requireAuth (он 401-ит при отсутствии).
    const cookies = parseCookies(req.headers.cookie);
    const access = cookies[ACCESS_COOKIE];
    let sessionRevoked = false;

    if (access) {
      const payload = verifyToken(access);
      if (payload) {
        sessionRevoked = await revokeSession(payload.sid);
      }
    }

    // Подстраховка: если access не валиден, попробуем найти сессию по
    // refresh-cookie. Так logout «убирает за собой» даже когда access
    // уже истёк, но пользователь нажал «Выйти» в открытой вкладке.
    if (!sessionRevoked) {
      const refresh = cookies[REFRESH_COOKIE];
      if (refresh) {
        const session = await findSessionByRefreshToken(refresh);
        if (session) {
          await revokeSession(session._id);
        }
      }
    }

    clearAuthCookies(res);
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /auth/logout]', err);
    // Даже при ошибке — стираем cookie, чтобы UX не залипал.
    clearAuthCookies(res);
    res.json({ ok: true });
  }
});

/**
 * POST /auth/refresh
 *
 * Обмен refresh-токена (HttpOnly cookie `refresh_token`) на свежий
 * access-JWT. Refresh при этом НЕ ротируется: вращение даёт защиту от
 * replay-атак, но требует deduplication параллельных refresh-запросов
 * на фронте и грейс-периода на бэке. Для дипломного скоупа — лишняя
 * сложность; SameSite=Lax + HttpOnly + sha256-хеш в БД дают достаточную
 * защиту. Ротацию можно включить отдельно (отдать новый refresh-токен
 * вместе с новым access).
 *
 * 401 — refresh отсутствует, истёк или не найден в БД. Фронт-клиент
 * получит 401 и редиректнет на /login.
 */
router.post('/refresh', async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const refresh = cookies[REFRESH_COOKIE];
    if (!refresh) {
      return res.status(401).json({ error: 'Нет refresh-токена' });
    }

    const session = await findSessionByRefreshToken(refresh);
    if (!session) {
      // Не различаем «не найден» и «истёк» — в обоих случаях для клиента
      // одинаково: «логинься заново». Также не различаем «токен подделан»
      // и «сессия отозвана» — атакующий не должен по таймингу понять, что
      // конкретно пошло не так.
      clearAuthCookies(res);
      return res.status(401).json({ error: 'Refresh-токен невалиден или истёк' });
    }

    // Выписываем свежий access. sid сохраняем тот же — это та же сессия,
    // мы её просто «продлили» новым access. Refresh-cookie тоже остаётся
    // прежним (без ротации).
    const accessToken = issueAccessToken(session.userId.toString(), session._id);
    res.setHeader('Set-Cookie', buildAccessCookie(accessToken));

    // Возвращаем минимум — фронту достаточно знать «ок, токен обновлён».
    // Профиль он не перезапрашивает, AuthContext.user остаётся прежним.
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /auth/refresh]', err);
    res.status(500).json({ error: 'Не удалось обновить сессию' });
  }
});

/**
 * GET /auth/me
 *
 * Возвращает данные текущего пользователя. Защищён requireAuth.
 * Фронт дёргает этот эндпоинт при загрузке, чтобы понять «залогинен ли
 * пользователь» и подтянуть имя/email в сайдбар.
 */
router.get('/me', requireAuth, async (req, res) => {
  try {
    // req.user.id гарантированно есть после requireAuth.
    const user = await User.findById(req.user!.id).lean();
    if (!user) {
      // Редкий, но возможный случай: токен валиден, но пользователя удалили
      // вручную из БД. Тогда честнее всего 401 — пусть клиент вытолкнет на /login.
      return res.status(401).json({ error: 'Пользователь не найден' });
    }
    res.json(serializeUser(user));
  } catch (err) {
    console.error('[GET /auth/me]', err);
    res.status(500).json({ error: 'Не удалось получить данные пользователя' });
  }
});

/**
 * GET /auth/me/stats
 *
 * Возвращает сводку «отношений пользователя с продуктом» — 4 числа,
 * которые показываются в LogoutModal (перед подтверждением выхода) и
 * на GoodbyeScreen (после выхода). Эти же цифры пойдут в шапку
 * ProfilePage. Один эндпоинт вместо четырёх отдельных запросов —
 * модалка показывает сводку мгновенно, без лесенки спиннеров.
 *
 * Поля:
 *   - daysActive       — целых дней с момента регистрации (≥1)
 *   - articlesRead     — уникальных статей с положительными событиями
 *                        (click / save / read). Уникальность по articleId —
 *                        иначе один сильно прокликанный материал считался бы
 *                        несколько раз.
 *   - sourcesCount     — активных источников
 *   - avgSourceWeight  — среднее Source.weight по активным источникам, [0..1].
 *                        0, если активных источников нет.
 *   - savedCount       — текущее число закладок в SavedArticle.
 */
router.get('/me/stats', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;

    // Параллельно — все 4 независимых запроса к Mongo.
    // Promise.all поднимает первую ошибку, что нас устраивает: если хоть
    // одно из чисел не посчиталось, лучше отдать 500 и показать на фронте
    // фоллбек, чем вернуть «частичный профиль».
    const [user, articlesRead, sources, savedCount] = await Promise.all([
      User.findById(userId).select('createdAt').lean(),
      Event.distinct('articleId', {
        userId,
        kind: { $in: ['click', 'save', 'read'] },
      }).then((arr) => arr.length),
      Source.find({ userId, active: true }).select('weight').lean(),
      SavedArticle.countDocuments({ userId }),
    ]);

    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }

    // Дни с момента регистрации. Минимум 1 — для «нулевого дня» (только что
    // зарегистрировался) на UI смотрится естественнее, чем «0 дней».
    const msInDay = 1000 * 60 * 60 * 24;
    const daysActive = Math.max(
      1,
      Math.floor((Date.now() - user.createdAt.getTime()) / msInDay)
    );

    const sourcesCount = sources.length;
    const avgSourceWeight =
      sourcesCount === 0
        ? 0
        : sources.reduce((sum, s) => sum + (s.weight ?? 0), 0) / sourcesCount;

    res.json({
      daysActive,
      articlesRead,
      sourcesCount,
      // Округляем до 2 знаков — на UI всё равно показываем как «0.74».
      // Без округления тащим хвост float'а в JSON, что выглядит мусорно.
      avgSourceWeight: Math.round(avgSourceWeight * 100) / 100,
      savedCount,
    });
  } catch (err) {
    console.error('[GET /auth/me/stats]', err);
    res.status(500).json({ error: 'Не удалось получить статистику' });
  }
});

/**
 * PATCH /auth/me
 * Body: { name?: string }
 *
 * Частичное обновление профиля. Сейчас поддерживаем только смену имени —
 * email требует подтверждения по почте (отдельный токен-flow, не сделан).
 * Если в body есть email — мы его игнорируем и в ответе остаётся старый,
 * чтобы фронт явно увидел, что смена не прошла.
 *
 * Возвращаем обновлённого пользователя (id/email/name) в том же формате,
 * что `GET /auth/me` — AuthContext подменит запись в state одним setState.
 */
router.patch('/me', requireAuth, async (req, res) => {
  try {
    const { name } = req.body ?? {};

    const update: { name?: string } = {};
    if (typeof name === 'string') {
      const trimmed = name.trim();
      if (trimmed.length === 0) {
        return res.status(400).json({ error: 'Имя не может быть пустым' });
      }
      if (trimmed.length > 80) {
        return res.status(400).json({ error: 'Имя слишком длинное (макс. 80 символов)' });
      }
      update.name = trimmed;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'Нечего обновлять' });
    }

    const user = await User.findByIdAndUpdate(
      req.user!.id,
      { $set: update },
      { new: true }
    ).lean();

    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }

    res.json(serializeUser(user));
  } catch (err) {
    console.error('[PATCH /auth/me]', err);
    res.status(500).json({ error: 'Не удалось обновить профиль' });
  }
});

/**
 * PATCH /auth/me/preferences
 * Body: Partial<UserPreferences> — { dailyGoal?, readingTime?, recalcWindowDays?, hideRead? }
 *
 * Частичное обновление настроек таба «Чтение» в ProfilePage (CLAUDE.md 6.8).
 * Каждое поле валидируется отдельно — фронт может прислать любое подмножество.
 *
 * Возвращает всего пользователя в формате serializeUser — AuthContext
 * подменит запись одним setState. Так UI после ответа не нужно лишний
 * раз дёргать /auth/me ради синхронизации.
 */
router.patch('/me/preferences', requireAuth, async (req, res) => {
  try {
    const body = (req.body ?? {}) as Partial<UserPreferences>;
    const update: Partial<Record<string, unknown>> = {};

    if (body.dailyGoal !== undefined) {
      const n = Number(body.dailyGoal);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        return res.status(400).json({ error: 'dailyGoal должен быть целым числом 1..20' });
      }
      update['preferences.dailyGoal'] = n;
    }

    if (body.readingTime !== undefined) {
      if (body.readingTime !== 'morning' && body.readingTime !== 'day' && body.readingTime !== 'evening') {
        return res.status(400).json({ error: 'readingTime должен быть morning/day/evening' });
      }
      update['preferences.readingTime'] = body.readingTime;
    }

    if (body.recalcWindowDays !== undefined) {
      const n = Number(body.recalcWindowDays);
      if (n !== 7 && n !== 30 && n !== 90) {
        return res.status(400).json({ error: 'recalcWindowDays должен быть 7, 30 или 90' });
      }
      update['preferences.recalcWindowDays'] = n;
    }

    if (body.hideRead !== undefined) {
      if (typeof body.hideRead !== 'boolean') {
        return res.status(400).json({ error: 'hideRead должен быть boolean' });
      }
      update['preferences.hideRead'] = body.hideRead;
    }

    if (body.language !== undefined) {
      if (body.language !== 'ru' && body.language !== 'en') {
        return res.status(400).json({ error: 'language должен быть ru или en' });
      }
      update['preferences.language'] = body.language;
    }

    if (body.theme !== undefined) {
      if (body.theme !== 'paper' && body.theme !== 'ink' && body.theme !== 'auto') {
        return res.status(400).json({ error: 'theme должен быть paper/ink/auto' });
      }
      update['preferences.theme'] = body.theme;
    }

    if (body.timezone !== undefined) {
      // IANA-id: длина 0..64, без управляющих символов. Пустая строка
      // допустима — это сигнал «не задан, используй браузерный». Глубокую
      // валидацию (существование зоны) делает на фронте Intl.DateTimeFormat;
      // на бэке достаточно ограничителя длины и регулярки на разрешённые
      // символы. Если зона невалидна, она нигде не сломает логику —
      // используется только для отображения.
      if (typeof body.timezone !== 'string') {
        return res.status(400).json({ error: 'timezone должен быть строкой' });
      }
      const tz = body.timezone.trim();
      if (tz.length > 64) {
        return res.status(400).json({ error: 'timezone слишком длинный' });
      }
      if (tz.length > 0 && !/^[A-Za-z0-9_+\-/]+$/.test(tz)) {
        return res.status(400).json({ error: 'timezone содержит недопустимые символы' });
      }
      update['preferences.timezone'] = tz;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'Нечего обновлять' });
    }

    // Точечный $set по dot-path — иначе вложенный объект схлопывался бы
    // в один документ, и непереданные поля затёрлись бы дефолтами.
    const user = await User.findByIdAndUpdate(
      req.user!.id,
      { $set: update },
      { new: true }
    ).lean();
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });

    // Если поменялось окно или флаг hideRead — taste-вектор был посчитан
    // для другой выборки событий, дальше кэш врёт. Инвалидируем сразу,
    // чтобы следующий /feed сразу пересчитал.
    if (
      update['preferences.recalcWindowDays'] !== undefined ||
      update['preferences.hideRead'] !== undefined
    ) {
      invalidateTasteCache(req.user!.id);
    }

    res.json(serializeUser(user));
  } catch (err) {
    console.error('[PATCH /auth/me/preferences]', err);
    res.status(500).json({ error: 'Не удалось обновить настройки' });
  }
});

/**
 * POST /auth/password
 * Body: { currentPassword, newPassword }
 *
 * Смена пароля с проверкой текущего. Текущий проверяем через
 * verifyPassword (тот же scrypt + timingSafeEqual) — без этого любой,
 * кто угнал сессию, мог бы тихо сменить пароль и заблокировать настоящего
 * владельца.
 *
 * После смены — отзываем ВСЕ остальные сессии этого пользователя
 * (revokeOtherSessions). Семантика: «я сменил пароль здесь, выкиньте
 * меня из других вкладок/устройств». Текущую сессию оставляем — иначе
 * пользователь моментально получил бы 401 в этой же вкладке, что
 * выглядит как баг.
 */
router.post('/password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'Нужны currentPassword и newPassword' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Новый пароль должен быть не короче 6 символов' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'Новый пароль совпадает с текущим' });
    }

    const user = await User.findById(req.user!.id).select('+passwordHash');
    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }

    if (!verifyPassword(currentPassword, user.passwordHash)) {
      // Не «текущий пароль неверен» — общая фраза, чтобы не делать таймер-атаку
      // на проверку. Хотя верификация уже постоянного времени, плюс мы
      // вернули 401 — это согласуется с поведением /login.
      return res.status(401).json({ error: 'Неверный текущий пароль' });
    }

    user.passwordHash = hashPassword(newPassword);
    await user.save();

    // Отзываем все остальные сессии. Текущая (req.sessionId) остаётся —
    // пользователь не должен моргнуть в этой же вкладке.
    const revoked = await revokeOtherSessions(req.user!.id, req.sessionId!);

    res.json({ ok: true, otherSessionsRevoked: revoked });
  } catch (err) {
    console.error('[POST /auth/password]', err);
    res.status(500).json({ error: 'Не удалось сменить пароль' });
  }
});

/**
 * POST /auth/password/forgot
 * Body: { email }
 *
 * Запрос на восстановление пароля. Генерирует одноразовый токен в
 * коллекции `password_reset_tokens` (TTL 1 час, см. модель), и логирует
 * ссылку в console — это заглушка SMTP, как и в notifications.ts.
 * При подключении реального почтового релея — здесь будет sendMail().
 *
 * Защита от user enumeration:
 *   Эндпоинт всегда возвращает 200, независимо от того, существует ли
 *   пользователь с таким email. Иначе атакующий мог бы по разнице в
 *   ответах проверять, какие адреса зарегистрированы — то же самое мы
 *   делаем в /auth/login (одинаковый текст для «нет email» и «не тот
 *   пароль»).
 *
 * Перед записью нового токена удаляем все предыдущие токены этого
 * пользователя — иначе у него могло бы накопиться 10 валидных ссылок,
 * каждая из которых может быть перехвачена.
 */
router.post('/password/forgot', async (req, res) => {
  try {
    const { email } = req.body ?? {};
    if (typeof email !== 'string' || email.length === 0) {
      // 400 здесь — это про синтаксис запроса, не про существование email.
      // enumeration не страдает.
      return res.status(400).json({ error: 'Нужен email' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).lean();

    // Главное правило: ответ ОДИН И ТОТ ЖЕ независимо от того, нашли мы
    // пользователя или нет. Если нашли — генерируем токен и логируем,
    // если нет — тихо ничего не делаем. Атакующий не видит разницы.
    if (user) {
      // Сбрасываем все предыдущие токены этого пользователя — старая
      // ссылка из почты не должна работать после повторного запроса.
      await PasswordResetToken.deleteMany({ userId: user._id });

      // 32 байта = 64 hex-символа. Энтропии достаточно, чтобы brute-force
      // был невозможен в обозримое время даже без rate-limit'а.
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 час

      await PasswordResetToken.create({
        userId: user._id,
        token,
        expiresAt,
      });

      // Реальная отправка через services/email.ts. Если SMTP не настроен
      // (нет SMTP_HOST/USER/PASS в .env) — sendEmail упадёт в console.log
      // как заглушка, сохранив прежнее поведение для разработки.
      const resetUrl = `${config.webBaseUrl}/reset-password?token=${token}`;
      const subject = 'ForU: восстановление пароля';
      const text = [
        'Вы запросили восстановление пароля в ForU.',
        '',
        `Перейдите по ссылке, чтобы задать новый пароль (она действует 1 час):`,
        resetUrl,
        '',
        'Если вы этого не делали, проигнорируйте это письмо — пароль останется прежним.',
      ].join('\n');
      const html = renderEmailHtml({
        heading: 'Восстановление пароля',
        bodyHtml: `
          <p>Вы запросили восстановление пароля в ForU.</p>
          <p>Перейдите по кнопке ниже, чтобы задать новый пароль. Ссылка действует один час.</p>`,
        ctaUrl: resetUrl,
        ctaLabel: 'Задать новый пароль',
        footnote:
          'Если вы не запрашивали восстановление — просто проигнорируйте это письмо. Никаких действий с вашим аккаунтом не произведено.',
      });

      // sendEmail сам не бросает исключений: при ошибке SMTP логирует
      // и возвращает { ok: false }. Это важно для защиты от user
      // enumeration: ответ клиенту ниже одинаков независимо от того,
      // нашли мы пользователя и доставили ли письмо.
      await sendEmail({ to: user.email, subject, text, html });
    }

    // Универсальный ответ: «если такой email есть, мы отправили ссылку».
    // Под капотом могло быть и так, и сяк — фронт никогда не различит.
    res.json({
      ok: true,
      message: 'Если такой адрес зарегистрирован, на него отправлена ссылка для восстановления.',
    });
  } catch (err) {
    console.error('[POST /auth/password/forgot]', err);
    res.status(500).json({ error: 'Не удалось обработать запрос' });
  }
});

/**
 * POST /auth/password/reset
 * Body: { token, newPassword }
 *
 * Подтверждение восстановления. Проверяем токен, обновляем пароль,
 * стираем токен (и все другие токены пользователя — на случай гонок).
 *
 * Намеренно НЕ выпускаем новую сессию автоматически: после смены
 * пользователь видит «успех», возвращается на /login и логинится заново.
 * Это даёт UX-сигнал «пароль действительно поменялся» и заодно
 * подтверждает работоспособность нового пароля сразу.
 *
 * Отзываем ВСЕ существующие сессии пользователя: если кто-то восстановил
 * пароль (значит, имел доступ к почте), все ранее выданные access/refresh
 * — недоверенные, текущие живые сессии надо погасить. Это симметрично
 * рекомендации OWASP «After successful password reset, all sessions
 * should be invalidated».
 */
router.post('/password/reset', async (req, res) => {
  try {
    const { token, newPassword } = req.body ?? {};
    if (typeof token !== 'string' || token.length === 0) {
      return res.status(400).json({ error: 'Нужен token' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({
        error: 'Новый пароль должен быть не короче 6 символов',
      });
    }

    // Достаём токен. TTL-индекс уже мог удалить истёкший, но на всякий
    // случай дополнительно проверяем expiresAt вручную — мониторинг
    // Mongo может пройти не сразу.
    const resetDoc = await PasswordResetToken.findOne({ token }).lean();
    if (!resetDoc) {
      return res.status(400).json({
        error: 'Ссылка недействительна. Запросите новую.',
      });
    }
    if (resetDoc.expiresAt < new Date()) {
      // Уберём за TTL'ом, чтобы не висел даже минуту.
      await PasswordResetToken.deleteOne({ _id: resetDoc._id });
      return res.status(400).json({
        error: 'Ссылка истекла. Запросите новую.',
      });
    }

    const user = await User.findById(resetDoc.userId).select('+passwordHash');
    if (!user) {
      // Редкий, но возможный случай: пользователь удалил аккаунт между
      // запросом forgot и переходом по ссылке.
      await PasswordResetToken.deleteOne({ _id: resetDoc._id });
      return res.status(400).json({ error: 'Аккаунт не найден' });
    }

    user.passwordHash = hashPassword(newPassword);
    await user.save();

    // Стираем все токены этого пользователя — успешный reset одной
    // ссылкой инвалидирует все остальные (мало ли, успели сгенерировать
    // несколько подряд). Заодно убираем любые висящие email-change-
    // токены: если кто-то имел доступ к старому ящику (а это подтверждает
    // успешный reset через почту), он мог запустить и смену email.
    await Promise.all([
      PasswordResetToken.deleteMany({ userId: user._id }),
      EmailChangeToken.deleteMany({ userId: user._id }),
    ]);

    // Отзываем все живые сессии пользователя — никаких «висящих» вкладок
    // после смены пароля по почте быть не должно.
    await revokeUserSessions(user._id as import('mongoose').Types.ObjectId);

    res.json({ ok: true, email: user.email });
  } catch (err) {
    console.error('[POST /auth/password/reset]', err);
    res.status(500).json({ error: 'Не удалось сменить пароль' });
  }
});

/**
 * POST /auth/email/change-request
 * Body: { newEmail, currentPassword }
 *
 * Шаг 1 смены email. Авторизованный пользователь вводит новый адрес и
 * подтверждает текущим паролем. Бэк выпускает одноразовый EmailChangeToken
 * (TTL 1 час), логирует ссылку через email-заглушку (как forgot-password).
 *
 * Защиты:
 *   - currentPassword обязателен. Без него угнанная сессия позволяла бы
 *     тихо переадресовать аккаунт на адрес злоумышленника. Это та же
 *     политика, что у /auth/password (смена пароля): «чувствительная
 *     операция требует re-auth».
 *   - Проверяем, что newEmail не совпадает с текущим — нечего подтверждать.
 *   - Проверяем, что newEmail никем не занят. Возвращаем ОБЩУЮ ошибку
 *     «адрес недоступен» — иначе атакующий мог бы перечислять занятые
 *     адреса. На фронте мы тоже не пишем «уже занят», а сообщаем нейтрально.
 *   - Стираем все предыдущие токены пользователя — у него не должно
 *     накопиться несколько ссылок на разные адреса.
 *
 * Письмо отправляется НА НОВЫЙ адрес, не на старый: это даёт второй
 * фактор — пользователь должен иметь доступ к новому ящику, иначе смена
 * не пройдёт. На старый адрес уведомление «ваш email меняют» — задел на
 * будущее (когда подключим реальный SMTP, и появится смысл).
 */
router.post('/email/change-request', requireAuth, async (req, res) => {
  try {
    const { newEmail, currentPassword } = req.body ?? {};

    if (typeof newEmail !== 'string' || typeof currentPassword !== 'string') {
      return res.status(400).json({ error: 'Нужны newEmail и currentPassword' });
    }

    // Простая email-валидация: что-то-собака-что-то-точка-что-то. Глубже
    // валидировать на бэке нет смысла — реальная проверка адреса
    // происходит при доставке письма. Здесь — отсеять явный мусор.
    const normalized = newEmail.toLowerCase().trim();
    if (normalized.length === 0 || normalized.length > 254) {
      return res.status(400).json({ error: 'Введите корректный email' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return res.status(400).json({ error: 'Введите корректный email' });
    }

    // Пользователь и его passwordHash — нужен для re-auth.
    const user = await User.findById(req.user!.id).select('+passwordHash');
    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }

    if (normalized === user.email) {
      // Нечего подтверждать — это тот же адрес. 400, не 200, чтобы фронт
      // показал понятное сообщение, а не «проверьте почту».
      return res.status(400).json({ error: 'Это уже ваш текущий адрес' });
    }

    if (!verifyPassword(currentPassword, user.passwordHash)) {
      return res.status(401).json({ error: 'Неверный текущий пароль' });
    }

    // Проверка занятости адреса. Если занят — общая фраза «недоступен»,
    // чтобы не работать как user-enumeration (см. /auth/login).
    const exists = await User.findOne({ email: normalized }).select('_id').lean();
    if (exists) {
      return res.status(409).json({ error: 'Этот адрес недоступен' });
    }

    // Стираем все предыдущие change-токены пользователя — старая ссылка
    // из почты не должна работать после нового запроса. Это аналогично
    // forgot-password: один запрос — одна валидная ссылка.
    await EmailChangeToken.deleteMany({ userId: user._id });

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 час

    await EmailChangeToken.create({
      userId: user._id,
      newEmail: normalized,
      token,
      expiresAt,
    });

    // Реальная отправка письма с подтверждением на НОВЫЙ адрес (см.
    // обоснование в шапке роута: «письмо отправляется НА НОВЫЙ адрес,
    // не на старый — это второй фактор»). Если SMTP не настроен —
    // sendEmail логирует ссылку в stdout как заглушка.
    const confirmUrl = `${config.webBaseUrl}/confirm-email?token=${token}`;
    const subject = 'ForU: подтвердите новый email';
    const text = [
      `Привет, ${user.name}.`,
      '',
      `Вы запросили смену email в ForU. Текущий адрес: ${user.email}.`,
      `Новый адрес: ${normalized}.`,
      '',
      `Перейдите по ссылке, чтобы подтвердить смену (ссылка действует 1 час):`,
      confirmUrl,
      '',
      'Если это не вы — проигнорируйте письмо, email останется прежним.',
    ].join('\n');
    const html = renderEmailHtml({
      heading: 'Подтвердите новый email',
      bodyHtml: `
        <p>Вы запросили смену email-адреса в ForU.</p>
        <p>Текущий: <strong>${escapeHtml(user.email)}</strong><br/>
           Новый: <strong>${escapeHtml(normalized)}</strong></p>
        <p>Подтвердите смену, перейдя по кнопке ниже. Ссылка действует один час.</p>`,
      ctaUrl: confirmUrl,
      ctaLabel: 'Подтвердить смену email',
      footnote:
        'Если это не вы — проигнорируйте письмо. Email останется прежним, никаких действий с аккаунтом не произведено.',
    });
    await sendEmail({ to: normalized, subject, text, html });

    // Уведомление на СТАРЫЙ адрес — задел из шапки роута, теперь
    // реализован. Если кто-то угнал сессию и запустил смену email,
    // владелец старого ящика увидит уведомление и сможет восстановить
    // пароль до того, как новая ссылка будет подтверждена.
    // Уведомление не отменяет процесс (только подтверждение по ссылке),
    // но даёт реальный сигнал владельцу.
    const noticeText = [
      `Привет, ${user.name}.`,
      '',
      `Кто-то (вероятно, вы) запросил смену email на адрес ${normalized}.`,
      'Подтверждение требует перехода по ссылке, отправленной на новый адрес.',
      '',
      'Если это не вы — срочно смените пароль:',
      `${config.webBaseUrl}/forgot-password`,
    ].join('\n');
    const noticeHtml = renderEmailHtml({
      heading: 'Запрошена смена email',
      bodyHtml: `
        <p>Кто-то (вероятно, вы) запросил смену email-адреса аккаунта на <strong>${escapeHtml(normalized)}</strong>.</p>
        <p>Сама смена произойдёт только после перехода по ссылке, отправленной на новый адрес. До этого момента ваш текущий email остаётся в силе.</p>
        <p style="color:#A14242;"><strong>Если это не вы</strong> — срочно смените пароль аккаунта и проверьте безопасность.</p>`,
      ctaUrl: `${config.webBaseUrl}/forgot-password`,
      ctaLabel: 'Сменить пароль',
      footnote: 'Это уведомление безопасности. Оно отправляется на текущий адрес аккаунта при любых попытках смены email.',
    });
    await sendEmail({
      to: user.email,
      subject: 'ForU: запрошена смена email',
      text: noticeText,
      html: noticeHtml,
    });

    res.json({
      ok: true,
      message: 'Ссылка для подтверждения отправлена на новый адрес.',
      // newEmail полезен фронту: чтобы показать «проверьте письмо на foo@bar.com»,
      // не дёргая никаких дополнительных эндпоинтов.
      newEmail: normalized,
    });
  } catch (err) {
    console.error('[POST /auth/email/change-request]', err);
    res.status(500).json({ error: 'Не удалось запросить смену email' });
  }
});

/**
 * POST /auth/email/confirm
 * Body: { token }
 *
 * Шаг 2 смены email. Пользователь перешёл по ссылке из письма; фронт
 * отправил токен. Бэк находит документ EmailChangeToken, проверяет срок,
 * ПОВТОРНО проверяет, что newEmail всё ещё свободен (между запросом и
 * подтверждением кто-то мог зарегистрироваться), обновляет User.email,
 * стирает все токены этого пользователя.
 *
 * Сессии НЕ отзываем: пользователь не утратил доверие к устройствам —
 * он просто переименовал почту. Это симметрично смене имени (PATCH /me),
 * где тоже ничего не отзывается. Если в будущем появится 2FA по почте —
 * политику можно ужесточить.
 *
 * Эндпоинт защищён requireAuth: подтверждение должно происходить из
 * залогиненной сессии того же пользователя, что запросил смену. Без
 * этого ограничения злоумышленник, перехвативший ссылку, мог бы
 * подтвердить смену из своего браузера и захватить аккаунт. Дополнительная
 * проверка userId === token.userId внутри роута закрывает «пользователь A
 * получил ссылку B (например, общий компьютер)» — токен принадлежит
 * конкретному userId.
 */
router.post('/email/confirm', requireAuth, async (req, res) => {
  try {
    const { token } = req.body ?? {};
    if (typeof token !== 'string' || token.length === 0) {
      return res.status(400).json({ error: 'Нужен token' });
    }

    const changeDoc = await EmailChangeToken.findOne({ token }).lean();
    if (!changeDoc) {
      return res.status(400).json({ error: 'Ссылка недействительна. Запросите новую.' });
    }
    if (changeDoc.expiresAt < new Date()) {
      // Подстраховка от лага TTL-демона (раз в 60 сек).
      await EmailChangeToken.deleteOne({ _id: changeDoc._id });
      return res.status(400).json({ error: 'Ссылка истекла. Запросите новую.' });
    }

    // Токен должен принадлежать тому же пользователю, что сейчас залогинен.
    // Иначе сценарий «А выпустил ссылку на свой ящик, Б случайно перешёл
    // по ней из своей сессии — аккаунт Б получает чужой email» — лазейка.
    if (String(changeDoc.userId) !== String(req.user!.id)) {
      // Не раскрываем, почему именно отказ — общая 403.
      return res.status(403).json({ error: 'Эта ссылка не для вашей сессии' });
    }

    // Повторная проверка занятости newEmail. Между change-request и
    // confirm кто-то другой мог зарегистрироваться (TTL у токена час —
    // окно достаточное). Если занят — отдаём 409 и стираем токен, чтобы
    // пользователь не дёргал бесконечно.
    const occupied = await User.findOne({ email: changeDoc.newEmail })
      .select('_id')
      .lean();
    if (occupied && String(occupied._id) !== String(changeDoc.userId)) {
      await EmailChangeToken.deleteOne({ _id: changeDoc._id });
      return res.status(409).json({ error: 'Этот адрес уже занят. Запросите смену на другой.' });
    }

    // Главное обновление. findByIdAndUpdate с { new: true } сразу
    // отдаёт обновлённый документ — удобно для serializeUser ниже.
    const updated = await User.findByIdAndUpdate(
      req.user!.id,
      { $set: { email: changeDoc.newEmail } },
      { new: true }
    ).lean();
    if (!updated) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }

    // Чистим все токены пользователя — успешный confirm одной ссылкой
    // инвалидирует все остальные (в т.ч. на старый адрес, если случайно
    // был выпущен повторный токен между запросами).
    await EmailChangeToken.deleteMany({ userId: req.user!.id });

    res.json(serializeUser(updated));
  } catch (err) {
    // Дублирование email защищено уникальным индексом — если по гонке
    // мы всё же дошли до записи и упёрлись в индекс, Mongo бросит код 11000.
    // Возвращаем 409 — то же сообщение, что в обычной проверке выше.
    if ((err as { code?: number }).code === 11000) {
      return res.status(409).json({ error: 'Этот адрес уже занят. Запросите смену на другой.' });
    }
    console.error('[POST /auth/email/confirm]', err);
    res.status(500).json({ error: 'Не удалось подтвердить смену email' });
  }
});

/**
 * GET /auth/sessions
 *
 * Список активных серверных сессий пользователя — для UI «активные
 * сессии» в табе «Безопасность» ProfilePage (CLAUDE.md 6.8).
 *
 * Поля sessionAgent/ip/lastSeenAt уже наполняются при создании сессии и
 * обновляются throttled в middleware/auth.ts. Здесь — простая выборка
 * по userId с пометкой «это та самая сессия, в которой пользователь
 * сейчас сидит» (флаг current). Без current невозможно правильно
 * показать «Завершить»: текущую сессию завершать через этот эндпоинт
 * мы не даём (для выхода есть POST /auth/logout, который дополнительно
 * чистит cookie).
 *
 * Сортировка по lastSeenAt:-1 в listUserSessions — текущая почти всегда
 * первой (touchSession обновляет её на каждом запросе).
 */
router.get('/sessions', requireAuth, async (req, res) => {
  try {
    const sessions = await listUserSessions(req.user!.id);
    res.json(
      sessions.map((s) => ({
        id: s._id,
        userAgent: s.userAgent,
        ip: s.ip,
        lastSeenAt: s.lastSeenAt,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        // Текущая сессия — та, чей sid лежит в access JWT этого запроса.
        // На UI её рендерим с тэгом «Активна» и без кнопки «Завершить».
        current: s._id === req.sessionId,
      }))
    );
  } catch (err) {
    console.error('[GET /auth/sessions]', err);
    res.status(500).json({ error: 'Не удалось получить список сессий' });
  }
});

/**
 * DELETE /auth/sessions/:id
 *
 * Завершить чужое устройство со страницы «Активные сессии» в
 * ProfilePage. Идемпотентно: если сессии уже нет (истекла, удалена
 * другим устройством), отвечаем 200 — UI получит «больше нет» и просто
 * перечитает список.
 *
 * Защита от попытки удалить чужую сессию: фильтр в revokeSessionByUser
 * содержит и _id, и userId — атомарно. Без проверки на userId
 * пользователь A, угадавший sid пользователя B, мог бы выпилить чужую
 * сессию (sid — 96 бит энтропии, угадать практически невозможно, но
 * polish-уровень защиты дешёвый и правильный).
 *
 * Текущую сессию через этот эндпоинт завершать НЕ даём — для выхода
 * есть POST /auth/logout, который ещё и cookie стирает. Если фронт по
 * ошибке прислал свой же sid — 400 «используйте /auth/logout».
 */
router.delete('/sessions/:id', requireAuth, async (req, res) => {
  try {
    const sid = req.params.id;
    if (typeof sid !== 'string' || sid.length === 0) {
      return res.status(400).json({ error: 'Нужен id сессии' });
    }
    if (sid === req.sessionId) {
      // Текущую сессию завершать через этот эндпоинт нельзя — у клиента
      // останется стёртая в БД сессия в cookie, и следующий запрос
      // получил бы 401 без понятного UX. Отправляем на /auth/logout.
      return res.status(400).json({
        error: 'Для завершения текущей сессии используйте выход из аккаунта',
      });
    }

    const removed = await revokeSessionByUser(sid, req.user!.id);
    // Идемпотентность: «нечего удалять» — это не ошибка, UI отрисует
    // обновлённый список сам.
    res.json({ ok: true, removed });
  } catch (err) {
    console.error('[DELETE /auth/sessions/:id]', err);
    res.status(500).json({ error: 'Не удалось завершить сессию' });
  }
});

/**
 * DELETE /auth/me
 *
 * Каскадное удаление аккаунта: User + все принадлежащие пользователю
 * Source, Event, TopicWeight, WeightSnapshot, SavedArticle, Session.
 * Сами Article НЕ удаляем — статьи в перспективе могут принадлежать
 * другим пользователям (если введём дедупликацию по URL); сейчас они
 * «висят» без владельца, что приемлемо для дипломного масштаба (Source
 * удалится, Article без активного источника невидим в ленте).
 *
 * Удаление сессий важно даже после удаления User: пока сессии есть в
 * БД, requireAuth их видит и пропускает запрос дальше, и только потом
 * /auth/me падает с «пользователь не найден». Чтобы 401 пришёл сразу,
 * сессии лучше убрать одновременно с пользователем.
 */
router.delete('/me', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;

    // Удалить пользователя и все его дочерние сущности. Параллельно —
    // каждая коллекция своя, никаких зависимостей между удалениями нет.
    // Если хоть одна упадёт, фронт получит 500 и попробует снова (или
    // админ разберёт остатки руками). Article намеренно не трогаем.
    const [sourceIds] = await Promise.all([
      Source.find({ userId }).select('_id').lean(),
    ]);
    const sourceIdList = sourceIds.map((s) => s._id);

    await Promise.all([
      User.deleteOne({ _id: userId }),
      Source.deleteMany({ userId }),
      Event.deleteMany({ userId }),
      TopicWeight.deleteMany({ userId }),
      WeightSnapshot.deleteMany({ userId }),
      SavedArticle.deleteMany({ userId }),
      HiddenArticle.deleteMany({ userId }),
      // Article без явной userId-привязки — но при удалении источника
      // его статьи «осиротевают». Удаляем их тоже, чтобы не разрастить
      // коллекцию articles на каждое удаление аккаунта. Если в будущем
      // введём URL-дедупликацию (одна Article на много пользователей),
      // эту строку придётся убрать.
      sourceIdList.length > 0
        ? Article.deleteMany({ sourceId: { $in: sourceIdList } })
        : Promise.resolve(),
      // Висящие reset-токены пользователя — TTL их и так уберёт через час,
      // но почистим явно, чтобы не оставлять ссылок на удалённого юзера.
      PasswordResetToken.deleteMany({ userId }),
      // То же для не подтверждённых смен email — на удалённого юзера
      // никаких живых ссылок остаться не должно.
      EmailChangeToken.deleteMany({ userId }),
      // Все сессии пользователя — иначе их по-прежнему можно было бы
      // предъявлять для каких-то операций (хотя они и упёрлись бы в
      // отсутствие User, лучше выпилить сразу).
      revokeUserSessions(userId),
    ]);

    clearAuthCookies(res);
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /auth/me]', err);
    res.status(500).json({ error: 'Не удалось удалить аккаунт' });
  }
});

// =====================================================================
// 2FA — TOTP + backup-коды.
//
// Flow включения:
//   1. POST /auth/2fa/setup        { password }
//      → { secret, otpauthUrl, qrDataUrl }
//      Генерим новый secret (НЕ сохраняем в User), отдаём фронту вместе
//      с готовой data-URL картинкой QR. Фронт показывает QR, пользователь
//      сканирует в Google Authenticator, видит 6-значный код.
//
//   2. POST /auth/2fa/enable       { secret, code }
//      → { backupCodes: string[] }
//      Проверяем код. Если совпал — сохраняем secret в User, генерируем 10
//      backup-кодов, хешируем через scrypt, сохраняем хеши. Возвращаем
//      открытые коды ПЕРВЫЙ И ПОСЛЕДНИЙ раз — пользователь должен скопировать.
//      Дополнительно отзываем все остальные сессии (revokeOtherSessions):
//      включение второго фактора — это «у меня могла быть компрометация,
//      выгоните остальные устройства» (OWASP-рекомендация).
//
// Flow проверки на логине:
//   3. POST /auth/2fa/verify       { challengeToken, code }
//      → { user }
//      challengeToken получен из POST /auth/login (когда у юзера twoFactor.enabled).
//      Проверяем code как TOTP, если не подошёл — как backup-код. На успехе
//      создаём Session, выставляем cookie, возвращаем serializeUser.
//
// Flow выключения:
//   4. POST /auth/2fa/disable      { password, code }
//      → { ok }
//      Требуем ОБА фактора: пароль (timing-safe) И TOTP/backup-код. Без
//      обоих угнанная сессия с известным паролем могла бы выключить 2FA
//      и угнать аккаунт. Чистим secret и backupCodes.
//
// Regenerate backup-кодов:
//   5. POST /auth/2fa/backup-codes/regenerate  { password, code }
//      → { backupCodes: string[] }
//      Те же фактор-требования, что у disable. Выпускаем новую пачку,
//      старые становятся невалидными мгновенно (старые хеши заменены).
// =====================================================================

/**
 * POST /auth/2fa/setup
 * Body: { password }
 *
 * Шаг 1 включения 2FA. Re-auth текущим паролем (как у /auth/password —
 * чувствительная операция), генерим новый TOTP-секрет, возвращаем фронту
 * вместе с otpauth-URI и QR-картинкой.
 *
 * Важно: secret здесь ещё НЕ сохраняется в БД. Если пользователь закроет
 * модалку, не подтвердив кодом — никакого «полуактивного» состояния не
 * остаётся. Фронт держит secret в стейте и шлёт его обратно в /enable.
 *
 * Это та же модель, что у GitHub / Google: сначала отдать секрет, потом
 * принять подтверждение. Можно было бы хранить ENROLLMENT-документ с TTL,
 * но это +1 коллекция и +1 cron на чистку ради 10-минутного окна. Текущая
 * схема проще и не оставляет следов в БД.
 */
router.post('/2fa/setup', requireAuth, async (req, res) => {
  try {
    const { password } = req.body ?? {};
    if (typeof password !== 'string' || password.length === 0) {
      return res.status(400).json({ error: 'Нужен текущий пароль' });
    }

    const user = await User.findById(req.user!.id).select('+passwordHash');
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });

    if (user.twoFactor?.enabled) {
      // Сначала отключите, потом включите заново. Не позволяем «перенастроить
      // не отключая» — это спутало бы пользователя (старый Google Authenticator
      // продолжал бы показывать коды для отозванного секрета).
      return res.status(409).json({
        error: 'Двухфакторная аутентификация уже включена. Сначала отключите её.',
      });
    }

    if (!verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Неверный текущий пароль' });
    }

    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpauthUrl(secret, user.email, 'ForU');
    // QR — data:image/png;base64,... — фронт вставит в <img src={...}>.
    // margin: 1 — почти без полей, errorCorrectionLevel: 'M' — стандартный
    // компромисс читаемости и плотности.
    const qrDataUrl = await qrcode.toDataURL(otpauthUrl, {
      margin: 1,
      width: 240,
      errorCorrectionLevel: 'M',
    });

    res.json({
      secret,
      otpauthUrl,
      qrDataUrl,
      // Подсказка для UX: «введите код из 6 цифр».
      digits: TOTP_CONSTANTS.digits,
      periodSeconds: TOTP_CONSTANTS.periodSeconds,
    });
  } catch (err) {
    console.error('[POST /auth/2fa/setup]', err);
    res.status(500).json({ error: 'Не удалось подготовить 2FA' });
  }
});

/**
 * POST /auth/2fa/enable
 * Body: { secret, code }
 *
 * Шаг 2 включения 2FA. Проверяем, что introduced code соответствует
 * secret — это доказывает, что пользователь успешно записал секрет в свой
 * аутентификатор. Только тогда сохраняем secret в БД и активируем флаг.
 *
 * Дополнительно — отзываем ВСЕ остальные сессии пользователя. Логика:
 * включение второго фактора — это явный security upgrade, обычно после
 * подозрения на компрометацию. «Выкиньте всех остальных» — стандартная
 * рекомендация OWASP для такого момента.
 */
router.post('/2fa/enable', requireAuth, async (req, res) => {
  try {
    const { secret, code } = req.body ?? {};
    if (typeof secret !== 'string' || typeof code !== 'string') {
      return res.status(400).json({ error: 'Нужны secret и code' });
    }

    const user = await User.findById(req.user!.id).select('+twoFactor.secret +twoFactor.backupCodes');
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    if (user.twoFactor?.enabled) {
      return res.status(409).json({ error: 'Двухфакторная аутентификация уже включена' });
    }

    // Проверяем код против предложенного secret. minAcceptableStep=0 —
    // защита от replay включается ПОСЛЕ первого успешного использования
    // (lastUsedTotpStep будет 0 до записи).
    const verifyResult = verifyTotp(secret, code, 0);
    if (!verifyResult) {
      return res.status(400).json({ error: 'Код не подошёл. Проверьте время на телефоне и попробуйте ещё раз.' });
    }

    // Генерируем backup-коды. Открытые — пользователю в ответе, хеши — в БД.
    const plainBackupCodes = generateBackupCodes();
    const hashedBackupCodes = hashBackupCodes(plainBackupCodes);

    user.twoFactor = {
      enabled: true,
      secret,
      backupCodes: hashedBackupCodes,
      enabledAt: new Date(),
      lastUsedTotpStep: verifyResult.usedStep,
    };
    await user.save();

    // Отзываем все остальные сессии. Аналогично /auth/password: текущую
    // оставляем, чтобы не выкидывать пользователя из вкладки.
    const revoked = await revokeOtherSessions(req.user!.id, req.sessionId!);

    // Уведомление по почте: включение 2FA — security-чувствительное
    // действие. GitHub и другие почтовые сервисы шлют такое письмо как
    // безопасностный задел: если 2FA включил не сам владелец (а угнавший
    // сессию), хозяин ящика увидит уведомление и сможет восстановить
    // контроль через сброс пароля (что отзовёт все сессии и сбросит 2FA
    // косвенно — атакующий не сможет залогиниться без пароля). Если
    // SMTP не настроен — sendEmail упадёт в console.log.
    const noticeText = [
      `Привет, ${user.name}.`,
      '',
      'В вашем аккаунте ForU только что включена двухфакторная аутентификация.',
      'При следующем входе помимо пароля потребуется код из приложения-аутентификатора.',
      '',
      'Все остальные ваши сессии (на других устройствах) были автоматически завершены.',
      '',
      'Если 2FA включили НЕ ВЫ — срочно смените пароль:',
      `${config.webBaseUrl}/forgot-password`,
    ].join('\n');
    const noticeHtml = renderEmailHtml({
      heading: 'Двухфакторная аутентификация включена',
      bodyHtml: `
        <p>В вашем аккаунте ForU только что включена двухфакторная аутентификация (TOTP).</p>
        <p>При следующем входе помимо пароля потребуется 6-значный код из приложения-аутентификатора или один из ваших резервных кодов.</p>
        <p>Все остальные ваши сессии (на других устройствах) автоматически завершены.</p>
        <p style="color:#A14242;"><strong>Если 2FA включили не вы</strong> — срочно смените пароль через ссылку ниже.</p>`,
      ctaUrl: `${config.webBaseUrl}/forgot-password`,
      ctaLabel: 'Сменить пароль',
      footnote:
        'Это уведомление безопасности. Оно отправляется при каждом изменении настроек двухфакторной аутентификации.',
    });
    // await'им: для демо важно, чтобы письмо ушло до ответа клиенту
    // (иначе тест «включил 2FA → увидел письмо» получит race). sendEmail
    // ограничен таймаутом 10 сек и сам ловит ошибки SMTP.
    await sendEmail({
      to: user.email,
      subject: 'ForU: двухфакторная аутентификация включена',
      text: noticeText,
      html: noticeHtml,
    });

    res.json({
      ok: true,
      backupCodes: plainBackupCodes,
      otherSessionsRevoked: revoked,
    });
  } catch (err) {
    console.error('[POST /auth/2fa/enable]', err);
    res.status(500).json({ error: 'Не удалось включить 2FA' });
  }
});

/**
 * POST /auth/2fa/verify
 * Body: { challengeToken, code }
 *
 * Шаг 2 логина при включённом 2FA. challengeToken получен из POST /login,
 * code — 6 цифр из аутентификатора или 8 символов backup-кода.
 *
 * Сначала проверяем как TOTP. Если не совпало — пробуем как backup-код.
 * Если оба пути не подошли — 401. Backup-коды одноразовые: успешное
 * использование удаляет хеш из массива.
 *
 * На успехе создаём Session и выставляем cookie — после этого пользователь
 * полностью аутентифицирован.
 */
router.post('/2fa/verify', async (req, res) => {
  try {
    const { challengeToken, code } = req.body ?? {};
    if (typeof challengeToken !== 'string' || typeof code !== 'string') {
      return res.status(400).json({ error: 'Нужны challengeToken и code' });
    }

    const payload = verifyChallengeToken(challengeToken);
    if (!payload) {
      // Истёк или подделан — попросим залогиниться заново.
      return res.status(401).json({ error: 'Сессия входа истекла. Войдите заново.' });
    }

    const user = await User.findById(payload.sub).select('+twoFactor.secret +twoFactor.backupCodes');
    if (!user || !user.twoFactor?.enabled) {
      // Между login и verify пользователь мог отключить 2FA в другой вкладке.
      // Тогда challenge становится бессмысленным — пусть зайдёт заново.
      return res.status(401).json({ error: 'Сессия входа недействительна. Войдите заново.' });
    }

    // 1) Сначала пробуем как TOTP. minAcceptableStep = lastUsedTotpStep + 1 —
    //    защита от replay: тот же код за то же 30-сек окно второй раз не
    //    пройдёт.
    const totpResult = verifyTotp(user.twoFactor.secret, code, user.twoFactor.lastUsedTotpStep + 1);

    let usedBackup = false;
    let backupRemaining = user.twoFactor.backupCodes.length;

    if (totpResult) {
      // Записываем новый lastUsedTotpStep — следующая проверка с тем же
      // шагом или меньше отклонится.
      user.twoFactor.lastUsedTotpStep = totpResult.usedStep;
      await user.save();
    } else {
      // 2) Не TOTP — пробуем backup-код.
      const consumed = consumeBackupCode(user.twoFactor.backupCodes, code);
      if (!consumed) {
        return res.status(401).json({ error: 'Неверный код' });
      }
      user.twoFactor.backupCodes = consumed.newHashes;
      await user.save();
      usedBackup = true;
      backupRemaining = consumed.newHashes.length;
    }

    // Аутентификация успешна — создаём сессию ровно так же, как в обычном /login.
    const session = await createSession({
      userId: user._id as import('mongoose').Types.ObjectId,
      userAgent: req.headers['user-agent'] ?? '',
      ip: extractIp(req),
    });
    const accessToken = issueAccessToken(String(user._id), session.sessionId);
    setAuthCookies(res, accessToken, session.refreshToken);

    res.json({
      ...serializeUser(user),
      // Метаданные про факт использования backup-кода — фронт может
      // показать баннер «вы использовали backup-код, осталось N».
      usedBackupCode: usedBackup,
      backupCodesRemaining: backupRemaining,
    });
  } catch (err) {
    console.error('[POST /auth/2fa/verify]', err);
    res.status(500).json({ error: 'Не удалось завершить вход' });
  }
});

/**
 * POST /auth/2fa/disable
 * Body: { password, code }
 *
 * Выключение 2FA. Требуем ОБА фактора (пароль + код) — без этого
 * злоумышленник, угнавший сессию с известным паролем, мог бы выключить
 * 2FA одним запросом. Это та же позиция, что в GitHub: «disable требует
 * подтверждения вторым фактором».
 *
 * code может быть TOTP-кодом ИЛИ backup-кодом. При успехе backup-код
 * НЕ расходуется (мы всё равно сейчас обнулим backupCodes) — для простоты
 * логики.
 */
router.post('/2fa/disable', requireAuth, async (req, res) => {
  try {
    const { password, code } = req.body ?? {};
    if (typeof password !== 'string' || typeof code !== 'string') {
      return res.status(400).json({ error: 'Нужны пароль и код' });
    }

    const user = await User.findById(req.user!.id).select('+passwordHash +twoFactor.secret +twoFactor.backupCodes');
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    if (!user.twoFactor?.enabled) {
      return res.status(409).json({ error: '2FA не включена' });
    }

    if (!verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Неверный пароль' });
    }

    // Принимаем TOTP или backup-код. Здесь нам не важен сам шаг (мы всё равно
    // сейчас обнулим secret) — просто доказательство второго фактора.
    const totpOk = verifyTotp(user.twoFactor.secret, code, user.twoFactor.lastUsedTotpStep + 1);
    const backupOk = totpOk ? null : consumeBackupCode(user.twoFactor.backupCodes, code);
    if (!totpOk && !backupOk) {
      return res.status(401).json({ error: 'Неверный код' });
    }

    user.twoFactor = {
      enabled: false,
      secret: '',
      backupCodes: [],
      enabledAt: null,
      lastUsedTotpStep: 0,
    };
    await user.save();

    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /auth/2fa/disable]', err);
    res.status(500).json({ error: 'Не удалось выключить 2FA' });
  }
});

/**
 * POST /auth/2fa/backup-codes/regenerate
 * Body: { password, code }
 *
 * Выпустить новую пачку backup-кодов взамен старой. Старые мгновенно
 * становятся невалидными (хеши перезаписаны).
 *
 * Те же фактор-требования, что у disable: пароль + код. Иначе любой,
 * кто угнал сессию, мог бы получить новую пачку и пользоваться ей.
 */
router.post('/2fa/backup-codes/regenerate', requireAuth, async (req, res) => {
  try {
    const { password, code } = req.body ?? {};
    if (typeof password !== 'string' || typeof code !== 'string') {
      return res.status(400).json({ error: 'Нужны пароль и код' });
    }

    const user = await User.findById(req.user!.id).select('+passwordHash +twoFactor.secret +twoFactor.backupCodes');
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    if (!user.twoFactor?.enabled) {
      return res.status(409).json({ error: '2FA не включена' });
    }

    if (!verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Неверный пароль' });
    }

    const totpOk = verifyTotp(user.twoFactor.secret, code, user.twoFactor.lastUsedTotpStep + 1);
    if (!totpOk) {
      // Здесь принимаем только TOTP, не backup-код — иначе пользователь, у
      // которого один backup-код украли, мог бы им же выпустить новую пачку.
      // TOTP подтверждает живой доступ к телефону.
      return res.status(401).json({ error: 'Неверный код. Введите код из приложения-аутентификатора.' });
    }
    // Записываем lastUsedTotpStep — этот код больше нельзя переиспользовать.
    user.twoFactor.lastUsedTotpStep = totpOk.usedStep;

    const plain = generateBackupCodes();
    user.twoFactor.backupCodes = hashBackupCodes(plain);
    await user.save();

    res.json({
      ok: true,
      backupCodes: plain,
      count: BACKUP_CODES_CONSTANTS.count,
    });
  } catch (err) {
    console.error('[POST /auth/2fa/backup-codes/regenerate]', err);
    res.status(500).json({ error: 'Не удалось обновить backup-коды' });
  }
});

export default router;
