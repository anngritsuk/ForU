// =====================================================================
// Модель HiddenArticle — статья, которую пользователь явно скрыл из ленты.
//
// ─────────────────────────────────────────────────────────────────────
//  ПОЧЕМУ ОТДЕЛЬНАЯ КОЛЛЕКЦИЯ, А НЕ ПОЛЕ User.hiddenArticleIds?
// ─────────────────────────────────────────────────────────────────────
//
// Альтернатива «массив id в User» отвергнута по тем же причинам, что
// и в случае SavedArticle (см. шапку models/SavedArticle.ts), плюс одна
// специфичная для скрытий:
//
//   1. Неограниченный рост. SavedArticle растёт медленно (закладки —
//      редкое осознанное действие), а HiddenArticle — наоборот, может
//      расти быстро («скрыл 5 статей подряд из плохого источника»).
//      Embedded-массив в User замедлял бы каждый /auth/me и каждый
//      /feed по мере роста — Mongo пересылает весь документ.
//   2. Индексы. Уникальный (userId, articleId) даёт идемпотентность
//      «hide того же дважды → один документ», что в массиве пришлось
//      бы эмулировать через $addToSet.
//   3. Семантика. Это «состояние», как и закладки: «не показывай мне
//      это в ленте». Event с kind='hide' — поведенческий сигнал
//      (он остаётся для аналитики и пересчёта весов), HiddenArticle —
//      производное стабильное состояние, которое читается на каждом
//      запросе ленты.
//
// ─────────────────────────────────────────────────────────────────────
//  ОТНОШЕНИЕ С EVENT { kind: 'hide' }
// ─────────────────────────────────────────────────────────────────────
//
// POST /events { kind: 'hide' } ПРОДОЛЖАЕТ работать как раньше:
//   - пишет Event (для аналитики и истории),
//   - понижает Source.weight на 0.10 (negative delta),
//   - в auto-режиме понижает веса каждой темы статьи на 0.10.
// ВДОБАВОК он теперь делает upsert в HiddenArticle. То есть:
//   - «мягкий сигнал» (decay весов) остался,
//   - «жёсткое скрытие» (статья больше не появится в /feed) добавилось.
//
// Если пользователь захочет вернуть статью — DELETE /hidden/:articleId
// удалит запись из HiddenArticle. Накопленный отрицательный сигнал
// от Event'а останется — это «история отдельно от состояния», тот же
// принцип, что в InterestsPage manual-режиме.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

/** TypeScript-интерфейс документа HiddenArticle. */
export interface IHiddenArticle extends Document {
  /** Пользователь, скрывший статью. */
  userId: mongoose.Types.ObjectId;
  /** Скрытая статья. */
  articleId: mongoose.Types.ObjectId;
  /**
   * Денормализуем sourceId — позволяет каскадно почистить скрытия
   * при удалении источника (`DELETE /sources/:id` или цепочка
   * `DELETE /auth/me`). Без этого пришлось бы делать JOIN-подобный
   * запрос «найди скрытые → найди их articles → проверь sourceId».
   */
  sourceId: mongoose.Types.ObjectId;
  /** Когда скрыли — для отладки и потенциальной UI «скрытые: свежее сверху». */
  hiddenAt: Date;
}

const HiddenArticleSchema = new Schema<IHiddenArticle>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
  sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
  hiddenAt: { type: Date, default: Date.now },
});

// Уникальность пары (userId, articleId): одно скрытие — одна запись.
// upsert в routes/events.ts опирается на этот индекс — параллельные
// клики по «Скрыть» не плодят дубликатов.
HiddenArticleSchema.index({ userId: 1, articleId: 1 }, { unique: true });

// Индекс для основной операции — фильтрации ленты: «дай мне все
// hiddenArticleIds пользователя X». Через .distinct('articleId',...).
// Покрывается основным индексом выше (prefix userId), отдельный делать
// не нужно — оставляем коммент как маркер.

// Композитный индекс для каскадной очистки при удалении источника:
// `HiddenArticle.deleteMany({ userId, sourceId })`. Без него Mongo
// сканировал бы все hidden пользователя и проверял sourceId в каждой.
HiddenArticleSchema.index({ userId: 1, sourceId: 1 });

export const HiddenArticle = mongoose.model<IHiddenArticle>(
  'HiddenArticle',
  HiddenArticleSchema
);
