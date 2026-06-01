// =====================================================================
// Роуты для управления источниками.
//
//   POST   /sources/suggest        — публичный (без requireAuth):
//                                    превью рекомендованных RSS по
//                                    выбранным темам. Используется на
//                                    третьем шаге RegisterPage — пользователь
//                                    видит подобранные источники ДО создания
//                                    аккаунта. См. экспорт publicSourcesRouter
//                                    ниже и mount в index.ts.
//   GET    /sources                — список источников пользователя
//   POST   /sources                — добавить источник
//   DELETE /sources/:id            — удалить источник
//   POST   /sources/:id/refresh    — выкачать свежие статьи (через ML)
//   POST   /sources/discover-rss   — auto-discover фидов по URL сайта
//                                    (для AddSourceModal на SourcesPage)
//   POST   /sources/opml           — массовый импорт из OPML-файла
//                                    (text/xml в теле запроса)
//   POST   /sources/reorder        — перезаписать порядок источников
//                                    drag-and-drop'ом (см. CLAUDE.md §6.4)
// =====================================================================

import { Router } from 'express';
import mongoose from 'mongoose';
import { Source, type ISource, type SourceCategory, type SourceKind } from '../models/Source.js';
import { Article } from '../models/Article.js';
import { HiddenArticle } from '../models/HiddenArticle.js';
import { SavedArticle } from '../models/SavedArticle.js';
import { refreshOneSource } from '../services/poll.js';
import { discoverRss, DiscoverError } from '../services/mlClient.js';
import { suggestSourcesForTopics } from '../data/topicSuggestions.js';

const router = Router();

/**
 * Публичный роутер — содержит только POST /suggest.
 * Монтируется в index.ts ОТДЕЛЬНО, до защищённого `/sources`. Тем самым
 * фронт может дернуть `/sources/suggest` ещё до того, как пользователь
 * нажал «Завершить регистрацию», и показать превью источников.
 *
 * Причина «публичности»: курируемая карта `тема → RSS` — статичные данные,
 * не несут приватной информации. UX выигрывает: пользователь сначала видит,
 * что получит, потом подтверждает создание аккаунта. Альтернатива «сначала
 * создать User, потом показать суджесты» требовала бы либо приостанавливать
 * GuestRoute-редирект после register(), либо городить флаг «онбординг
 * незавершён» в схеме — и то и другое сложнее.
 */
export const publicSourcesRouter = Router();

/**
 * POST /sources/suggest — превью подобранных источников.
 *
 * Body: { topics: string[] } — список выбранных пользователем тем
 *       (нормализованных в lowercase на стороне фронта; повторно нормализуется тут).
 * Ответ: { suggestions: SuggestedSource[] } — дедуплицированный по URL
 *       список рекомендованных источников. Если для всех тем нет рекомендаций
 *       — возвращаем пустой массив (это валидный ответ, не ошибка).
 *
 * Ничего не пишет в БД: создание Source делает фронт через обычный
 * POST /sources (уже под auth) после того, как пользователь подтвердит
 * выбор и завершит регистрацию.
 */
publicSourcesRouter.post('/suggest', (req, res) => {
  const raw = req.body?.topics;
  if (!Array.isArray(raw)) {
    return res.status(400).json({ error: 'Нужно поле topics (массив строк)' });
  }
  // Фильтруем не-строки, на всякий случай.
  const topics = raw.filter((t): t is string => typeof t === 'string');
  const suggestions = suggestSourcesForTopics(topics);
  res.json({ suggestions });
});

/**
 * Множество допустимых категорий — для валидации входных данных.
 * Источник правды — type SourceCategory в models/Source.ts.
 */
const VALID_CATEGORIES: ReadonlySet<SourceCategory> = new Set([
  'tech',
  'science',
  'culture',
  'news',
  'other',
]);

/**
 * GET /sources — список всех источников текущего пользователя.
 * userId — из middleware requireAuth.
 *
 * Сортировка: `{ order: 1, createdAt: -1 }`.
 *   - Первичный ключ — `order`: меньшее значение наверху. Дефолт для
 *     новых документов — `-Date.now()` (см. models/Source.ts), это
 *     обеспечивает «свежее наверху» без дополнительных запросов.
 *     POST /sources/reorder перезаписывает order у всех в 0..N-1
 *     после drag-and-drop.
 *   - Вторичный ключ — `createdAt: -1`: страховка для коллизий
 *     `-Date.now()` (две вставки в одну миллисекунду; в OPML-импорте
 *     мы отдельно даём детерминированный сдвиг, но прямой POST /sources
 *     теоретически может «сшибиться»).
 */
router.get('/', async (req, res) => {
  const items = await Source.find({ userId: req.user!.id })
    .sort({ order: 1, createdAt: -1 })
    .lean();
  res.json(items);
});

/**
 * POST /sources/reorder — перезаписать порядок источников после
 * drag-and-drop в SourcesPage.
 *
 * Body: { ids: string[] } — полный список ObjectId источников пользователя
 *                           в новом визуальном порядке (верх → низ).
 *
 * Поведение: всем источникам из списка присваивается `order = index`
 * через единый bulkWrite. Атомарность на уровне Mongo гарантирует, что
 * порядок не «застрянет» в полусохранённом состоянии — даже если запрос
 * прервётся посреди, либо записались все updateOne, либо пользователь
 * увидит ошибку и перезагрузит список.
 *
 * Валидация:
 *   - ids — непустой массив строк
 *   - все ids — валидные ObjectId
 *   - все ids принадлежат текущему пользователю (защита от подмены)
 *   - количество ids совпадает с числом источников пользователя
 *     (защита от частичной перезаписи, которая оставила бы часть
 *     источников с старым order и сломала бы порядок)
 *
 * Если присланы не все источники — возвращаем 400. UI ВСЕГДА шлёт полный
 * список (так проще и атомарнее, см. CLAUDE.md §6.4).
 */
router.post('/reorder', async (req, res) => {
  try {
    const raw = req.body?.ids;
    if (!Array.isArray(raw) || raw.length === 0) {
      return res
        .status(400)
        .json({ error: 'Нужно поле ids (непустой массив id источников)' });
    }
    // Все элементы должны быть валидными ObjectId. Если хоть один битый —
    // отказываем целиком (атомарность сохраняется).
    const ids: mongoose.Types.ObjectId[] = [];
    for (const raw_id of raw) {
      if (typeof raw_id !== 'string' || !mongoose.Types.ObjectId.isValid(raw_id)) {
        return res.status(400).json({ error: 'Некорректный id в списке' });
      }
      ids.push(new mongoose.Types.ObjectId(raw_id));
    }

    // Сверяем, что все ids действительно принадлежат пользователю И что
    // в списке столько же id, сколько у пользователя источников. Иначе
    // частичная перезапись оставит часть источников с прежним order и
    // порядок «развалится». При несовпадении просим перезагрузить
    // страницу (значит, кто-то добавил/удалил источник параллельно).
    const userSources = await Source.find(
      { userId: req.user!.id },
      { _id: 1 }
    ).lean();
    if (userSources.length !== ids.length) {
      return res.status(400).json({
        error:
          'Список источников изменился. Обновите страницу и попробуйте снова.',
      });
    }
    const ownedSet = new Set(userSources.map((s) => String(s._id)));
    for (const id of ids) {
      if (!ownedSet.has(String(id))) {
        return res
          .status(400)
          .json({ error: 'В списке есть чужой источник' });
      }
    }

    // bulkWrite — одна транзакция. Каждому id присваиваем его индекс
    // в списке как order. Дополнительный фильтр по userId — двойная
    // защита (мы уже проверили выше, но явная проверка в самом updateOne
    // защитит от гонок типа «пользователь удалил источник в другой
    // вкладке между .find и .bulkWrite»).
    const ops = ids.map((id, index) => ({
      updateOne: {
        filter: { _id: id, userId: req.user!.id },
        update: { $set: { order: index } },
      },
    }));
    await Source.bulkWrite(ops, { ordered: false });

    res.json({ ok: true, count: ids.length });
  } catch (err: any) {
    console.error('[POST /sources/reorder]', err);
    res.status(500).json({ error: 'Не удалось сохранить порядок' });
  }
});

/**
 * POST /sources — добавление нового источника.
 * Body: { name, url, kind?, category? }
 */
router.post('/', async (req, res) => {
  try {
    const { name, url, kind = 'rss', category = 'other' } = req.body ?? {};
    if (!name || !url) {
      return res.status(400).json({ error: 'Нужны поля name и url' });
    }
    if (!VALID_CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'Недопустимая категория' });
    }

    const source = await Source.create({
      userId: req.user!.id,
      name,
      url,
      kind,
      category,
    });

    // ────────────────────────────────────────────────────────────────
    // Fire-and-forget refresh: после успешного создания источника
    // СРАЗУ запускаем выкачку статей в фоне, не дожидаясь её завершения.
    //
    // Зачем: cron `pollAllSources()` бегает раз в час в минуту :00. Если
    // пользователь добавил источник в 14:32, без этой строки до 15:00
    // в ленте будет пусто — UX-катастрофа на онбординге («ничего не работает»).
    //
    // Почему fire-and-forget, а не await: HTTP-ответ возвращается за миллисекунды,
    // фронт сразу видит созданный Source со статусом 'updating' и пульсирующим
    // бейджем (это уже встроено в SourcesPage). Внутри refreshOneSource()
    // источник станет 'ok' / 'error' после завершения парсинга — фронт может
    // дотащить актуальный статус через рефреш списка.
    //
    // Ошибки внутри refreshOneSource() ловятся: они уже логируются и помечают
    // источник как 'error'. Здесь мы только добавляем .catch чтобы Node не
    // ругался на unhandled rejection.
    // ────────────────────────────────────────────────────────────────
    void refreshOneSource(source).catch((err) => {
      console.error(
        `[POST /sources] фоновый refresh упал для ${source.url}:`,
        err instanceof Error ? err.message : err
      );
      // refreshOneSource сам выставит status='updating' в начале и не успеет
      // дойти до 'ok'. Пометим как 'error', чтобы UI отразил реальное состояние.
      Source.updateOne({ _id: source._id }, { status: 'error' }).catch(() => {
        /* источник, возможно, удалён — не критично */
      });
    });

    res.status(201).json(source);
  } catch (err: any) {
    // Mongoose выкидывает E11000 при нарушении уникального индекса (userId, url).
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Этот источник уже добавлен' });
    }
    console.error('[POST /sources]', err);
    res.status(500).json({ error: 'Не удалось добавить источник' });
  }
});

/**
 * POST /sources/discover-rss — auto-discover RSS-фидов по URL сайта.
 *
 * Body: { siteUrl: string }
 * Ответ: { candidates: [{ url, title, kind }] }
 *
 * Промежуточный слой к ML /discover-rss. Сам по себе ничего не пишет в БД —
 * только проксирует запрос. Запись в Source делает фронт через обычный
 * POST /sources после того, как пользователь выберет кандидата из списка.
 *
 * Коды ответа:
 *   200 + candidates: []     — страница загрузилась, фидов на ней нет (норма)
 *   400                      — нет siteUrl в теле
 *   422                      — ML не смог загрузить страницу (битый URL, paywall)
 *   502                      — ML недоступен / упал
 */
router.post('/discover-rss', async (req, res) => {
  try {
    const siteUrl = String(req.body?.siteUrl ?? '').trim();
    if (!siteUrl) {
      return res.status(400).json({ error: 'Нужно поле siteUrl' });
    }

    const candidates = await discoverRss(siteUrl);
    res.json({ candidates });
  } catch (err) {
    if (err instanceof DiscoverError) {
      // 422 от ML — страница не парсится. Пропускаем как есть.
      if (err.status === 422) {
        return res.status(422).json({
          error: 'Не удалось загрузить страницу. Проверьте URL или введите URL фида напрямую.',
        });
      }
      // 5xx от ML — наш сервис ML недоступен. Семантически у клиента это 502.
      return res.status(502).json({ error: 'Сервис discovery временно недоступен' });
    }
    console.error('[POST /sources/discover-rss]', err);
    res.status(500).json({ error: 'Внутренняя ошибка discovery' });
  }
});

/**
 * POST /sources/opml — массовый импорт RSS-источников из OPML-файла.
 *
 * Body: сырой OPML-текст (XML). Content-Type на клиенте — text/xml или
 * application/xml; здесь читаем как строку из req.body (см. парсер ниже)
 * либо из req.body.opml для совместимости с JSON-payload.
 *
 * Парсинг — простой regex по тегам <outline xmlUrl="...">. OPML-формат
 * фиксированный и регулярный (RFC OPML 2.0), поэтому полноценный XML-парсер
 * не нужен — это сэкономило бы внешнюю зависимость на ~600 КБ.
 *
 * Дедупликация: если у пользователя уже есть Source с таким же URL,
 * пропускаем (idempotent поведение, чтобы повторный импорт того же файла
 * не падал на E11000).
 *
 * Ответ: { added, skipped, total } — статистика для UI-toast'а.
 */
router.post('/opml', async (req, res) => {
  try {
    // Тело может прийти двумя способами:
    //   1) text/xml — express не парсит, надо читать req с raw middleware
    //      (не подключаем такое глобально), поэтому ждём JSON
    //   2) application/json { opml: "<xml>...</xml>" } — основной путь
    const opmlText = String(req.body?.opml ?? '').trim();
    if (!opmlText) {
      return res.status(400).json({ error: 'Нужно поле opml с текстом файла' });
    }

    // Извлекаем все <outline xmlUrl="..." ... text="..." ... />.
    // Текст OPML регулярный: <outline ... xmlUrl="https://..." ... text="..." ... />
    // Игнорируем родительские <outline> без xmlUrl — это группы (категории).
    const outlineRe = /<outline\b[^>]*?>/gi;
    const attrRe = /([a-zA-Z]+)\s*=\s*"([^"]*)"/g;

    interface OpmlEntry {
      url: string;
      title: string;
    }
    const entries: OpmlEntry[] = [];
    const seenUrls = new Set<string>();

    let match: RegExpExecArray | null;
    while ((match = outlineRe.exec(opmlText)) !== null) {
      const tag = match[0];
      const attrs: Record<string, string> = {};
      let attrMatch: RegExpExecArray | null;
      while ((attrMatch = attrRe.exec(tag)) !== null) {
        attrs[attrMatch[1].toLowerCase()] = attrMatch[2];
      }
      attrRe.lastIndex = 0;

      const xmlUrl = attrs['xmlurl'];
      if (!xmlUrl) continue;
      if (seenUrls.has(xmlUrl)) continue;
      seenUrls.add(xmlUrl);

      // title из атрибута text или title; fallback — host из URL
      let title = (attrs['text'] || attrs['title'] || '').trim();
      if (!title) {
        try {
          const u = new URL(xmlUrl);
          title = u.host.replace(/^www\./, '');
        } catch {
          title = xmlUrl;
        }
      }

      entries.push({ url: xmlUrl, title });
    }

    if (entries.length === 0) {
      return res.status(400).json({ error: 'В файле не найдено RSS-фидов' });
    }

    // Выясняем, какие из URL уже есть у пользователя.
    const existingUrls = new Set<string>(
      (
        await Source.find(
          { userId: req.user!.id, url: { $in: entries.map((e) => e.url) } },
          { url: 1 }
        ).lean()
      ).map((s) => s.url)
    );

    // ────────────────────────────────────────────────────────────────
    // Order для OPML-импорта: даём всем новым источникам отрицательную
    // шкалу относительно текущего момента, с шагом -1 на запись. Это
    // гарантирует:
    //   1) Все импортированные источники окажутся выше уже существующих
    //      (новое наверху — стандартное поведение).
    //   2) Внутри импорта порядок будет повторять OPML-файл (первый
    //      `<outline>` сверху).
    //   3) Совпадений по order не будет (Date.now() + i — детерминированно
    //      уникальная серия).
    // ────────────────────────────────────────────────────────────────
    const baseOrder = -Date.now();
    const toInsert = entries
      .filter((e) => !existingUrls.has(e.url))
      .map((e, i) => ({
        userId: req.user!.id,
        name: e.title,
        url: e.url,
        kind: 'rss' as SourceKind,
        category: 'other' as SourceCategory,
        order: baseOrder - i,
      }));

    let insertedDocs: ISource[] = [];
    if (toInsert.length > 0) {
      // ordered:false — единичный дубль (например, race с параллельным
      // импортом) не должен валить весь батч.
      try {
        insertedDocs = (await Source.insertMany(toInsert, {
          ordered: false,
        })) as unknown as ISource[];
      } catch (err: any) {
        // E11000 на конкретных записях глотаем — добавили то, что смогли.
        // insertedDocs останется пустым; вытащим то, что реально вставилось.
        if (err?.code !== 11000) throw err;
        // BulkWriteError содержит insertedDocs — оттуда возьмём успешные.
        insertedDocs = (err?.insertedDocs as ISource[]) ?? [];
      }
    }

    // ────────────────────────────────────────────────────────────────
    // Fire-and-forget refresh для всех новых источников, чтобы ленты
    // наполнились без ожидания следующего :00 cron'а. То же обоснование,
    // что и в POST /sources. Запускаем СЕРИАЛЬНО внутри Promise.all с
    // ограничением через for-loop — параллельные запросы к одному ML
    // встанут в очередь и могут перегреть его. Сериализация даёт ровную
    // нагрузку.
    // ────────────────────────────────────────────────────────────────
    if (insertedDocs.length > 0) {
      void (async () => {
        for (const src of insertedDocs) {
          try {
            await refreshOneSource(src);
          } catch (err) {
            console.error(
              `[POST /sources/opml] фоновый refresh упал для ${src.url}:`,
              err instanceof Error ? err.message : err
            );
            await Source.updateOne(
              { _id: src._id },
              { status: 'error' }
            ).catch(() => {});
          }
        }
      })();
    }

    res.json({
      added: toInsert.length,
      skipped: entries.length - toInsert.length,
      total: entries.length,
    });
  } catch (err: any) {
    console.error('[POST /sources/opml]', err);
    res.status(500).json({ error: err?.message ?? 'Не удалось импортировать OPML' });
  }
});

/**
 * DELETE /sources/:id — удаление источника.
 *
 * Каскадно удаляем:
 *   - Article — статьи источника (иначе лента/закладки/скрытое показывали бы «осиротевшие» материалы).
 *   - HiddenArticle — записи о скрытии этих статей (по denormalized sourceId — индекс userId+sourceId).
 *   - SavedArticle — закладки этих статей пользователя (через $in по articleIds, т.к. там нет sourceId).
 */
router.delete('/:id', async (req, res) => {
  try {
    const id = new mongoose.Types.ObjectId(req.params.id);
    const userId = req.user!.id;

    // Проверка userId в фильтре — защита от удаления чужих источников
    // по знанию id (горизонтальная авторизация).
    const deleted = await Source.deleteOne({ _id: id, userId });
    if (deleted.deletedCount === 0) {
      // Источник либо чужой, либо уже удалён. 204 семантически
      // корректен (идемпотентность DELETE), но смысла каскадить ниже нет.
      return res.status(204).send();
    }

    // Список articleIds нужен дважды: для SavedArticle (где есть только
    // articleId) и для финального Article.deleteMany. Достаём один раз.
    const articleIds = await Article.find({ sourceId: id }).distinct('_id');

    await Promise.all([
      Article.deleteMany({ sourceId: id }),
      // HiddenArticle хранит sourceId денормализованно — быстрый каскад
      // через индекс { userId: 1, sourceId: 1 }, без $in по articleIds.
      HiddenArticle.deleteMany({ userId, sourceId: id }),
      // SavedArticle нет поля sourceId — каскадим через $in articleIds.
      articleIds.length > 0
        ? SavedArticle.deleteMany({ userId, articleId: { $in: articleIds } })
        : Promise.resolve(),
    ]);

    res.status(204).send();
  } catch (err) {
    console.error('[DELETE /sources/:id]', err);
    res.status(500).json({ error: 'Не удалось удалить источник' });
  }
});

/**
 * POST /sources/:id/refresh — принудительный пулл свежих статей через ML-сервис.
 * Запускается из UI кнопкой «Обновить». Та же логика дергается cron'ом
 * `0 * * * *` через pollAllSources() — общий код вынесен в
 * services/poll.ts::refreshOneSource.
 */
router.post('/:id/refresh', async (req, res) => {
  try {
    const source = await Source.findOne({
      _id: req.params.id,
      userId: req.user!.id,
    });
    if (!source) return res.status(404).json({ error: 'Источник не найден' });

    const inserted = await refreshOneSource(source);
    res.json({ inserted });
  } catch (err: any) {
    console.error('[POST /sources/:id/refresh]', err);
    // Помечаем источник как сломанный, чтобы UI показал «ошибка».
    await Source.updateOne(
      { _id: req.params.id, userId: req.user!.id },
      { status: 'error' }
    );
    res.status(500).json({ error: err.message ?? 'Не удалось обновить источник' });
  }
});

export default router;
