// =====================================================================
// Модель Event — событие взаимодействия пользователя со статьёй.
//
// Это ОСНОВА поведенческого анализа: каждый клик, сохранение и факт
// «дочитал до конца» порождает Event, который потом учитывается
// при пересчёте весов источника и тем (services/ranking.ts).
//
// Типы событий:
//   - view  — статья показалась пользователю в ленте (низкий сигнал)
//   - click — пользователь открыл статью (средний сигнал)
//   - save  — отложил в «Сохранённое» (сильный сигнал)
//   - read  — дочитал до конца (сильнейший сигнал)
//   - hide  — явно скрыл статью кнопкой в карточке (негативный сигнал;
//             понижает веса источника и тем, см. EVENT_DELTA в ranking.ts)
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

export type EventKind = 'view' | 'click' | 'save' | 'read' | 'hide';

export interface IEvent extends Document {
  userId: mongoose.Types.ObjectId;
  articleId: mongoose.Types.ObjectId;
  sourceId: mongoose.Types.ObjectId;
  kind: EventKind;
  /**
   * Снимок тем статьи на момент события — нужен, чтобы при пересчёте
   * весов не зависеть от того, что темы могут поменяться позже.
   */
  topics: string[];
  /** Время события. */
  at: Date;
}

const EventSchema = new Schema<IEvent>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
  sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true, index: true },
  kind: {
    type: String,
    enum: ['view', 'click', 'save', 'read', 'hide'],
    required: true,
  },
  topics: { type: [String], default: [] },
  at: { type: Date, default: Date.now, index: true },
});

// Индекс по (userId, at) — для быстрых выборок «история пользователя за последние 30 дней».
EventSchema.index({ userId: 1, at: -1 });

export const Event = mongoose.model<IEvent>('Event', EventSchema);
