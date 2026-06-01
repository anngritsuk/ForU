// =====================================================================
// Bootstrap админ-ролей при старте API.
//
// Зачем:
//   Если бы единственным способом стать админом было «зайти в Mongo и
//   обновить документ руками» — продукт практически не имел бы админов
//   (всем лень, защита превращается в формальность). Поэтому мы даём
//   конфиг-канал: список email'ов в .env.ADMIN_EMAILS. На каждом старте
//   API убеждается, что эти пользователи (если они уже зарегистрированы)
//   имеют role='admin'.
//
// Поведение:
//   - .env пустой / переменная не задана → ничего не делаем, всё остаётся
//     'user'. /admin/* эндпоинты для всех закрыты — defaults secure.
//   - Email в списке, пользователя с таким email пока нет → пропускаем,
//     запись не создаём. Когда он зарегистрируется и при следующем
//     рестарте API роль будет проставлена.
//   - Email в списке, пользователь есть, role='user' → апгрейд до 'admin'.
//   - Email в списке, пользователь уже admin → noop.
//
// Что НЕ делаем:
//   - Не разжалуем существующих админов, если они выпали из списка.
//     Это намеренно: ADMIN_EMAILS — «добавить нового», а не «полный
//     срез прав». Разжалование требует более явного шага (например,
//     отдельной admin-CLI команды), чтобы не сорвать на rollback'е env.
// =====================================================================

import { User } from '../models/User.js';
import { config } from '../config.js';

export interface AdminBootstrapResult {
  /** Сколько email'ов было в .env. */
  configured: number;
  /** Сколько пользователей получили role='admin' на этом старте. */
  promoted: number;
  /** Сколько уже были админами (noop). */
  alreadyAdmin: number;
  /** Сколько email'ов из списка не нашли в БД (ещё не зарегистрированы). */
  notFound: number;
}

export async function bootstrapAdmins(): Promise<AdminBootstrapResult> {
  const emails = config.adminEmails;
  const result: AdminBootstrapResult = {
    configured: emails.length,
    promoted: 0,
    alreadyAdmin: 0,
    notFound: 0,
  };

  if (emails.length === 0) {
    return result;
  }

  // Идём по списку последовательно: записей мало (1–3 имени), параллелизм
  // не нужен, а так логи читаемые и порядок предсказуемый.
  for (const email of emails) {
    const user = await User.findOne({ email }).select('email role').lean();
    if (!user) {
      result.notFound++;
      continue;
    }
    if (user.role === 'admin') {
      result.alreadyAdmin++;
      continue;
    }
    await User.updateOne({ _id: user._id }, { $set: { role: 'admin' } });
    result.promoted++;
  }

  return result;
}
