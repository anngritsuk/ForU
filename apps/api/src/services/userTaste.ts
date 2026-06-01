// =====================================================================
// services/userTaste.ts — «вкусовой вектор» пользователя.
//
// Что это и зачем:
//
//   Базовая формула ранжирования (ranking.ts) использует w_topic —
//   совпадение тем статьи с весами тем пользователя. Это работает,
//   пока темы есть и они нормализованы. Часто это не так: RSS-теги
//   разреженные, новостные источники их вообще не ставят.
//
//   Эмбеддинги дают семантический сигнал, не зависящий от тегов:
//   каждая статья — точка в 384-мерном пространстве, семантически
//   близкие статьи лежат рядом.
//
//   «Вкусовой вектор» пользователя — это взвешенное среднее
//   эмбеддингов положительно оценённых им статей. Косинусная близость
//   между ним и эмбеддингом кандидата даёт прокси-метрику
//   «насколько этот материал в духе того, что пользователь обычно читает».
//
//   В формулу ранжирования таставку (taste) подмешиваем через
//   behavior_boost (см. ranking.ts → rankArticle).
//
// Где считаем — на стороне Node:
//   Усреднение векторов — задача линейная и копеечная. Тащить ради неё
//   ещё один поход в Python-сервис было бы лишней сетевой петлёй и
//   усложнением. Эмбеддинги уже лежат в Mongo в Article.embedding,
//   доставать их из БД и сложить — три миллисекунды.
//
// Кэш в памяти:
//   Лента грузится при каждом заходе на главную, и считать taste-вектор
//   на каждый запрос — дорого (десятки/сотни статей × 384 числа).
//   Делаем in-memory TTL cache: Map<userId, { vector, expiresAt }>,
//   TTL = 5 минут. После каждого нового события (POST /events,
//   POST /saved) явно инвалидируем кэш пользователя — чтобы свежий
//   click/save сразу влиял на порядок ленты.
// =====================================================================

import mongoose from 'mongoose';
import { Article } from '../models/Article.js';
import { Event } from '../models/Event.js';
import { User, DEFAULT_PREFERENCES } from '../models/User.js';
import { EVENT_DELTA } from './ranking.js';

export { cosine } from './vector.js';

/** Любой допустимый идентификатор пользователя — строка или ObjectId. */
export type UserIdLike = string | mongoose.Types.ObjectId;

/** Срок жизни записи в кэше (мс). */
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 минут

/**
 * Окно истории по умолчанию. Раньше было захардкожено в 30 дней,
 * сейчас читается из User.preferences.recalcWindowDays (7/30/90 — см.
 * таб «Чтение» в ProfilePage). Эта константа используется как fallback,
 * если запрос к User упал или поля не было у старого аккаунта.
 */
const DEFAULT_HISTORY_WINDOW_DAYS = DEFAULT_PREFERENCES.recalcWindowDays;

/**
 * Минимум событий для построения taste-вектора. Если у пользователя
 * меньше — сигнал считается недостаточным, возвращаем null и
 * behaviorBoost откатывается к нулю. Иначе случайные клики в первые
 * дни жизни аккаунта будут перекашивать ленту.
 */
const MIN_EVENTS_FOR_TASTE = 2;

interface CacheEntry {
  vector: number[] | null;
  expiresAt: number;
}

const tasteCache = new Map<string, CacheEntry>();

/**
 * Сколько каждый kind события «весит» при усреднении.
 * Используем те же коэффициенты, что и при обновлении весов
 * источника/тем (EVENT_DELTA из ranking.ts), но с маленьким
 * минимумом для view — иначе все view'ы будут просто проигнорированы.
 *
 * read >> save > click >> view — логика «насколько сильно сигнал
 * говорит, что пользователю реально понравился контент».
 */
function eventVectorWeight(kind: keyof typeof EVENT_DELTA): number {
  // EVENT_DELTA: view=0, click=0.05, save=0.10, read=0.15
  // Делаем view нулём (показ — не предпочтение), остальное по EVENT_DELTA.
  return EVENT_DELTA[kind];
}

/**
 * Затухание влияния события по возрасту.
 * Свежее событие «весит» 1, событие 30 дней назад — exp(-30/15) ≈ 0.13.
 * Halflife = 15 дней — компромисс «учитывать историю, но реагировать
 * на смену интересов».
 */
function ageDecay(at: Date): number {
  const ageDays = (Date.now() - at.getTime()) / (1000 * 60 * 60 * 24);
  if (ageDays <= 0) return 1;
  const halflifeDays = 15;
  return Math.exp(-ageDays / halflifeDays);
}

/**
 * Считает taste-вектор пользователя «с нуля».
 * Шаги:
 *   1. Достаём события click/save/read за HISTORY_WINDOW_DAYS дней.
 *   2. Берём уникальные articleId (одна статья = один вклад,
 *      не хотим, чтобы повторные view'ы одной и той же статьи
 *      «перевешивали» её в усреднении).
 *   3. Загружаем эмбеддинги этих статей (одним запросом, $in).
 *   4. Усредняем векторы с весами kind × ageDecay.
 *
 * Возвращает null, если данных недостаточно или эмбеддингов нет —
 * это нормальная ситуация для нового пользователя; вызывающий код
 * должен обработать null как «boost = 0».
 */
async function computeTasteVector(userId: UserIdLike): Promise<number[] | null> {
  // Окно берём из настроек пользователя. На ошибке/отсутствии — дефолт 30.
  // Это пара миллисекунд на проекцию одного поля — несущественно по сравнению
  // с расчётом самого вектора.
  const userDoc = await User.findById(userId).select('preferences').lean();
  const windowDays =
    userDoc?.preferences?.recalcWindowDays ?? DEFAULT_HISTORY_WINDOW_DAYS;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

  const events = await Event.find({
    userId,
    at: { $gte: since },
    kind: { $in: ['click', 'save', 'read'] },
  })
    .select({ articleId: 1, kind: 1, at: 1 })
    .lean();

  if (events.length < MIN_EVENTS_FOR_TASTE) return null;

  // Для каждой статьи берём максимальный сигнал (если на одну статью
  // были и click, и save — учитываем именно save). Это снимает проблему
  // «одну статью видели N раз, она перетянула вектор».
  const bestEventPerArticle = new Map<string, { kind: keyof typeof EVENT_DELTA; at: Date }>();
  for (const ev of events) {
    const key = String(ev.articleId);
    const existing = bestEventPerArticle.get(key);
    if (!existing || eventVectorWeight(ev.kind) > eventVectorWeight(existing.kind)) {
      bestEventPerArticle.set(key, { kind: ev.kind, at: ev.at });
    }
  }

  // Эмбеддинги выбранных статей. Фильтруем заранее — пустые/null
  // отсеиваются на уровне $exists+$ne, чтобы не возить их по сети.
  const articleIds = [...bestEventPerArticle.keys()];
  const articles = await Article.find({
    _id: { $in: articleIds },
    embedding: { $exists: true, $ne: null },
  })
    .select({ _id: 1, embedding: 1 })
    .lean();

  if (articles.length < MIN_EVENTS_FOR_TASTE) return null;

  // Накапливаем взвешенное среднее.
  let dim = 0;
  let acc: number[] | null = null;
  let totalWeight = 0;

  for (const article of articles) {
    const embedding = article.embedding;
    if (!embedding || embedding.length === 0) continue;

    if (acc === null) {
      dim = embedding.length;
      acc = new Array(dim).fill(0);
    } else if (embedding.length !== dim) {
      // Защита от смены модели на лету: вектор другой размерности
      // тихо пропускаем, чтобы не сломать таблицу.
      continue;
    }

    const info = bestEventPerArticle.get(String(article._id));
    if (!info) continue;
    const w = eventVectorWeight(info.kind) * ageDecay(info.at);
    if (w <= 0) continue;

    for (let i = 0; i < dim; i++) acc[i] += embedding[i] * w;
    totalWeight += w;
  }

  if (!acc || totalWeight === 0) return null;

  // Усредняем. Длина результата не единичная — это «накопленный
  // вкусовой профиль», cosine() сам учтёт нормы.
  for (let i = 0; i < dim; i++) acc[i] /= totalWeight;
  return acc;
}

/**
 * Достаёт taste-вектор из кэша или считает заново.
 * Возвращает `null`, если у пользователя ещё недостаточно поведения —
 * вызывающий код в этом случае не должен использовать семантический boost.
 */
export async function getUserTasteVector(userId: UserIdLike): Promise<number[] | null> {
  const key = String(userId);
  const cached = tasteCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.vector;
  }

  const vector = await computeTasteVector(userId);
  tasteCache.set(key, { vector, expiresAt: Date.now() + CACHE_TTL_MS });
  return vector;
}

/**
 * Вытирает закэшированный taste-вектор пользователя.
 * Вызывается из POST /events и POST /saved/:id, чтобы свежий
 * click/save сразу влиял на следующий запрос ленты.
 */
export function invalidateTasteCache(userId: UserIdLike): void {
  tasteCache.delete(String(userId));
}
