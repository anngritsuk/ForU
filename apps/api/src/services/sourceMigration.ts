// =====================================================================
// Бэкфилл поля Source.order для документов, созданных ДО введения
// drag-and-drop в SourcesPage (см. CLAUDE.md §6.4).
//
// Проблема: поле order появилось позже, и у старых Source-документов
// его нет (undefined в Mongo). При сортировке `{ order: 1 }` MongoDB
// помещает null/missing-значения ПЕРЕД любыми числами — значит, старые
// документы сидели бы плотным комом на самом верху, а новые с дефолтом
// `-Date.now()` (большой отрицательный) уезжали бы вниз, что ломает
// привычное «новое наверху».
//
// Решение: на старте API один раз пройтись по Source без поля order
// и проставить `order = -createdAt.getTime()`. Семантика та же, что у
// дефолта для новых документов — смещённая отрицательная шкала, новое
// сверху. После бэкфилла у всех документов есть числовой order, и
// drag-and-drop / reorder работают единообразно.
//
// Идемпотентно: повторный запуск проверяет $exists и не трогает уже
// заполненные документы. Если коллекция пуста или поле везде есть —
// функция возвращается мгновенно, ничего не пишет.
//
// Вызывается из index.ts после connectDB(), параллельно с
// bootstrapAdmins(). Не блокирует старт API — собственная ошибка не
// валит процесс, только логируется.
// =====================================================================

import { Source } from '../models/Source.js';

export interface SourceOrderBackfillResult {
  /** Сколько документов нашли без order. */
  found: number;
  /** Сколько успешно обновили. */
  updated: number;
}

export async function backfillSourceOrder(): Promise<SourceOrderBackfillResult> {
  // Берём только _id + createdAt — больше нам ничего не нужно.
  // Документы с числовым order пропускаются автоматически через $exists.
  const docs = await Source.find(
    { order: { $exists: false } },
    { _id: 1, createdAt: 1 }
  ).lean();

  if (docs.length === 0) {
    return { found: 0, updated: 0 };
  }

  // bulkWrite — одна транзакция к Mongo вместо N отдельных updateOne.
  // Для типичной БД дипломного проекта (десятки-сотни источников) это
  // мгновенно, но привычка хорошая: при росте до тысяч документов код
  // не придётся переписывать.
  const ops = docs.map((d) => ({
    updateOne: {
      filter: { _id: d._id },
      update: { $set: { order: -d.createdAt.getTime() } },
    },
  }));

  const result = await Source.bulkWrite(ops, { ordered: false });
  return {
    found: docs.length,
    updated: result.modifiedCount ?? 0,
  };
}
