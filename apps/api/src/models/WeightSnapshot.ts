// =====================================================================
// Модель WeightSnapshot — снимок весов источников и тем во времени.
//
// ─────────────────────────────────────────────────────────────────────
//  ЗАЧЕМ ОТДЕЛЬНАЯ КОЛЛЕКЦИЯ
// ─────────────────────────────────────────────────────────────────────
//
// `Source.weight` и `TopicWeight.weight` — это текущее состояние модели
// интересов. Без отдельного лога невозможно построить line-chart
// «эволюция весов во времени» (упомянут в CLAUDE.md как блок аналитики).
//
// Альтернативы, которые рассматривались:
//
//   1. РЕКОНСТРУКЦИЯ ИЗ events + EVENT_DELTA + DAILY_DECAY. Теоретически
//      возможно: пройти журнал событий, применить дельты и затухания,
//      и получить веса на любой момент времени. На практике — дорого
//      (O(N_events) на запрос аналитики), хрупко (любая правка формулы
//      ломает прошлое) и не отражает «горячих правок» через POST /admin/decay.
//
//   2. РАСШИРЕНИЕ САМИХ Source / TopicWeight массивом history[].
//      Раздувает документ и каждое чтение текущего веса. MongoDB любит
//      «плоские» коллекции, а history — это write-heavy time series.
//
//   3. ТЕКУЩЕЕ РЕШЕНИЕ — отдельная коллекция weight_snapshots с
//      денормализованным label. Один документ = «вес такой-то сущности
//      в такой-то момент». Хронологические запросы становятся простыми
//      `find({userId, capturedAt: {$gte}}).sort({capturedAt:1})`.
//
// ─────────────────────────────────────────────────────────────────────
//  ЧТО ИМЕННО ХРАНИМ
// ─────────────────────────────────────────────────────────────────────
//
//   { userId, kind: 'source' | 'topic', key, label, weight, capturedAt }
//
//   • kind     — различает источники и темы в одной коллекции, чтобы
//                на стороне line-chart их можно было раскрасить отдельно.
//   • key      — для source = stringified ObjectId источника, для topic =
//                сама нормализованная строка темы. Это «идентификатор
//                ряда» line-chart: точки с одинаковым (userId, kind, key)
//                образуют одну линию.
//   • label    — человекочитаемое имя на момент снимка. Денормализация:
//                источник можно переименовать или удалить, но точки на
//                графике должны остаться подписанными. Это аналогично
//                тому, как Event.topics хранит снимок тем статьи на
//                момент события.
//   • capturedAt — время снимка. Индексирован вместе с userId для
//                быстрых выборок «за последние 24 часа / 7 дней / 30 дней».
//
// Размер: ~150 байт на документ. При 50 источниках + 30 темах × раз в
// час × 30 дней ≈ 57 600 документов ≈ 8 МБ — терпимо. Если фид
// разрастётся, добавим TTL-индекс на capturedAt (например 90 дней).
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

export type WeightSnapshotKind = 'source' | 'topic';

export interface IWeightSnapshot extends Document {
  userId: mongoose.Types.ObjectId;
  kind: WeightSnapshotKind;
  /** Идентификатор ряда: ObjectId источника или строка темы. */
  key: string;
  /** Подпись для графика (имя источника или название темы) на момент снимка. */
  label: string;
  /** Вес в момент снимка, [0..1]. */
  weight: number;
  /** Время снимка — UTC. */
  capturedAt: Date;
}

const WeightSnapshotSchema = new Schema<IWeightSnapshot>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['source', 'topic'], required: true },
    key: { type: String, required: true },
    label: { type: String, required: true },
    weight: { type: Number, required: true, min: 0, max: 1 },
    capturedAt: { type: Date, required: true, default: () => new Date() },
  },
  // timestamps:false — у нас есть свой capturedAt с понятной семантикой,
  // createdAt от Mongoose дублировал бы его.
  { timestamps: false }
);

// Главный индекс для time-series запросов: «снимки пользователя за период».
WeightSnapshotSchema.index({ userId: 1, capturedAt: -1 });

// Дополнительный индекс под фильтр «история одной сущности» (kind+key).
// Полезен, если когда-нибудь захотим график одной темы или одного источника.
WeightSnapshotSchema.index({ userId: 1, kind: 1, key: 1, capturedAt: -1 });

export const WeightSnapshot = mongoose.model<IWeightSnapshot>(
  'WeightSnapshot',
  WeightSnapshotSchema
);
