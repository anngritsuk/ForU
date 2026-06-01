// =====================================================================
// services/snapshot.ts — логирование снимков весов источников и тем.
//
// ─────────────────────────────────────────────────────────────────────
//  ЗАЧЕМ ЭТО
// ─────────────────────────────────────────────────────────────────────
//
// AnalyticsPage показывает line-chart «эволюция весов во времени».
// Чтобы было что рисовать, нужно ПЕРИОДИЧЕСКИ фиксировать текущие
// значения Source.weight и TopicWeight.weight в отдельную коллекцию
// WeightSnapshot.
//
// Обоснование отдельной коллекции — в шапке модели WeightSnapshot.ts.
//
// ─────────────────────────────────────────────────────────────────────
//  КАК ЭТО РАБОТАЕТ
// ─────────────────────────────────────────────────────────────────────
//
// 1. Раз в час cron в index.ts вызывает captureWeightSnapshot().
// 2. Функция выбирает ВСЕ Source и ВСЕ TopicWeight всех пользователей
//    одним find'ом (по полям, нужным для снимка — без лишнего).
// 3. Собирает плоский массив документов { userId, kind, key, label, weight, capturedAt }
//    и пишет одним insertMany — это атомарный bulk без N сетевых раундов.
// 4. Возвращает сводку — сколько источников и тем зафиксировано.
//
// Если у пользователя 0 источников и 0 тем — снимка для него не будет.
// Это нормально: line-chart на пустой коллекции просто покажет «нет
// данных», и не нужно «звенеть» пустыми документами.
//
// ─────────────────────────────────────────────────────────────────────
//  ПОЧЕМУ ОДИН capturedAt НА ВЕСЬ ПРОГОН
// ─────────────────────────────────────────────────────────────────────
//
// Если каждый документ получит свой `new Date()` в default-значении —
// между чтением Source и записью snapshot пройдёт несколько мс, и
// разные точки одного «снимка» будут с разными временными метками.
// На графике это создаст крошечные «расхождения» линий по оси X.
// Поэтому фиксируем ОДНО startedAt в начале и используем его для всех
// документов прогона — это и точнее (один снимок = одно время), и
// упрощает выборки «дай мне все точки на момент T».
// =====================================================================

import { Source } from '../models/Source.js';
import { TopicWeight } from '../models/TopicWeight.js';
import { WeightSnapshot } from '../models/WeightSnapshot.js';

/**
 * Результат прогона снапшоттера — сводка для логов и для ручного
 * вызова POST /admin/snapshot.
 */
export interface SnapshotResult {
  sourcesCaptured: number;
  topicsCaptured: number;
  capturedAt: string;
  elapsedMs: number;
}

/**
 * Записывает «снимок» весов всех источников и тем в WeightSnapshot.
 * Одна точка на каждую (userId, kind, key) с единой меткой времени.
 *
 * Можно вызывать сколько угодно часто — таблица растёт линейно от
 * частоты вызовов × числа сущностей. По умолчанию час — компромисс
 * между «достаточно частая дискретизация для line-chart» и «не
 * раздуваем коллекцию».
 */
export async function captureWeightSnapshot(): Promise<SnapshotResult> {
  const startedAt = Date.now();
  const capturedAt = new Date(startedAt);

  // 1. Источники. Берём только активные — отключённые не участвуют в
  //    ленте, и их «вес» в линии графика сбивал бы интерпретацию.
  //    Если пользователь снова включит источник, новая точка появится
  //    в следующем снимке — это естественное поведение.
  const sources = await Source.find({ active: true })
    .select({ _id: 1, userId: 1, name: 1, weight: 1 })
    .lean();

  // 2. Темы — все, явный фильтр по explicit/значению не нужен: тема с
  //    нулевым весом — тоже валидная точка истории («раньше было 0.6,
  //    сейчас 0»). Если потом окажется, что слишком много шума —
  //    можно отсечь `weight: { $gt: 0 }`.
  const topics = await TopicWeight.find({})
    .select({ _id: 1, userId: 1, topic: 1, weight: 1 })
    .lean();

  // 3. Собираем плоский массив документов под insertMany.
  const docs: Array<{
    userId: typeof sources[number]['userId'];
    kind: 'source' | 'topic';
    key: string;
    label: string;
    weight: number;
    capturedAt: Date;
  }> = [];

  for (const s of sources) {
    docs.push({
      userId: s.userId,
      kind: 'source',
      key: String(s._id),
      label: s.name,
      weight: s.weight,
      capturedAt,
    });
  }

  for (const t of topics) {
    docs.push({
      userId: t.userId,
      kind: 'topic',
      // Для тем key и label совпадают — это намеренная избыточность:
      // фронт всегда читает label, и не нужно делать ветвление «если
      // kind==='topic' тогда показывай key, иначе label».
      key: t.topic,
      label: t.topic,
      weight: t.weight,
      capturedAt,
    });
  }

  // 4. Запись. ordered:false — если одна строка не пройдёт валидацию
  //    (вряд ли, но мало ли), bulk не упадёт целиком.
  if (docs.length > 0) {
    await WeightSnapshot.insertMany(docs, { ordered: false });
  }

  const elapsedMs = Date.now() - startedAt;
  console.log(
    `[snapshot] captured weights: sources=${sources.length}, ` +
      `topics=${topics.length}, total=${docs.length}, elapsed=${elapsedMs}ms`
  );

  return {
    sourcesCaptured: sources.length,
    topicsCaptured: topics.length,
    capturedAt: capturedAt.toISOString(),
    elapsedMs,
  };
}
