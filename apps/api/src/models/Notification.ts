// =====================================================================
// Модель Notification — in-app / email уведомление, сгенерированное
// триггером или периодической задачей.
//
// Источник CLAUDE.md 6.8 → таб «Уведомления» в ProfilePage:
//   - daily         (cron 08:00 UTC, ежедневно)
//   - weekly        (cron 08:00 UTC, воскресенье)
//   - sourceProblem (cron почасовой)
//   - weightChange  (cron ежедневный)
//
// Зачем отдельная коллекция (а не агрегация из других сущностей):
//
//   1. Уведомление — это «снимок состояния на момент генерации». Если
//      пересчитать daily summary через неделю, мы получим другой топ-5
//      (статьи устарели, веса декаянули). Поэтому snapshot нужен.
//   2. Поле `read` — пользовательское состояние. Без отдельной коллекции
//      пришлось бы хранить «какие сводки пользователь видел» в другой
//      сущности — что эквивалентно отдельной коллекции.
//   3. Канал доставки фиксируется фактом (delivered=['inapp']). Если позже
//      включим SMTP — добавим 'email' в delivered, не теряя историю.
//
// Уведомление НЕ генерируется, если у пользователя `notifications.daily`
// (или соответствующий флаг) выключен — это решается на уровне сервиса
// services/notifications.ts, не на уровне модели.
// =====================================================================

import mongoose, { Schema, type Document } from 'mongoose';

/**
 * Тип уведомления — определяет иконку, тон и шаблон тела на UI.
 *
 *   'daily-summary'  — утренняя сводка топа за 24 ч
 *   'weekly-digest'  — недельный обзор
 *   'source-error'   — источник упал и не отвечает
 *   'weight-change'  — резкое изменение веса источника/темы
 */
export type NotificationKind =
  | 'daily-summary'
  | 'weekly-digest'
  | 'source-error'
  | 'weight-change';

/**
 * Дополнительные данные, специфичные для типа уведомления. Опциональные,
 * UI рендерит на основе `kind` и достаёт нужное.
 *
 *   articles — для daily/weekly: snapshot топа (title + url + sourceName).
 *   sourceId — для source-error: чтобы кликом перейти на /sources с фильтром.
 *   topic    — для weight-change по теме.
 *   delta    — для weight-change: насколько изменилось значение (например +0.34).
 */
export interface NotificationPayload {
  articles?: Array<{ id: string; title: string; sourceName: string; url: string }>;
  sourceId?: string;
  sourceName?: string;
  topic?: string;
  delta?: number;
  weight?: number;
}

export interface INotification extends Document {
  /** Получатель уведомления. */
  userId: mongoose.Types.ObjectId;
  /** Тип уведомления — определяет иконку, тон, шаблон. */
  kind: NotificationKind;
  /** Краткий заголовок (одна строка, отображается в bell-dropdown). */
  title: string;
  /** Тело — 1–3 предложения, может содержать moustache-подобные шаблоны для UI. */
  body: string;
  /**
   * Доп. данные для рендеринга (топ-5 статей для сводки, sourceId для
   * проблемы с источником и т.д.). См. NotificationPayload.
   */
  payload?: NotificationPayload;
  /**
   * Каналы, по которым уведомление было «отправлено». 'inapp' — лежит
   * в этой коллекции и видно пользователю; 'email' — фактически отправлено
   * по почте (заглушка пока: просто помечаем флаг, без SMTP).
   */
  delivered: Array<'inapp' | 'email'>;
  /** Прочитано ли пользователем в UI. По умолчанию false. */
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: {
      type: String,
      enum: ['daily-summary', 'weekly-digest', 'source-error', 'weight-change'],
      required: true,
    },
    title: { type: String, required: true },
    body: { type: String, required: true },
    payload: { type: Schema.Types.Mixed },
    delivered: {
      type: [String],
      enum: ['inapp', 'email'],
      default: ['inapp'],
    },
    read: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

// Индекс под главный сценарий: «свежие уведомления текущего пользователя».
// userId + createdAt:-1 даёт быструю выборку bell-dropdown без сортировки в JS.
NotificationSchema.index({ userId: 1, createdAt: -1 });

// Дополнительный индекс под счётчик непрочитанных — отдельный от выборки
// списка, потому что unread-фильтрация горячая (на каждый рендер сайдбара).
NotificationSchema.index({ userId: 1, read: 1 });

export const Notification = mongoose.model<INotification>(
  'Notification',
  NotificationSchema
);
