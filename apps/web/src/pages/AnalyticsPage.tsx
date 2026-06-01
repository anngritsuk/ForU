// =====================================================================
// AnalyticsPage — дашборд читательских привычек.
//
// Дизайн: тёмный фон (--night-0…--night-edge из tokens.css) — это
// единственный «инвертированный» экран в продукте по README дизайн-
// системы. На светлой палитре аналитика теряется визуально; на тёмной
// — ember-полоски ярко выделяются и читаются как «жар внимания».
//
// Пять блоков:
//   1. Веса источников — горизонтальные полосы (GET /analytics/source-weights)
//   2. Распределение времени по темам (GET /analytics/topic-distribution)
//   3. Самое читаемое за неделю — топ источников и топ тем (GET /analytics/top-week)
//   4. Эволюция весов во времени — line-chart (GET /analytics/weight-history)
//   5. Карта активности по часам и дням недели (GET /analytics/activity)
//
// Графики реализованы через CSS и inline SVG без сторонних библиотек —
// это совпадает с минималистичным языком дизайн-системы (см. README)
// и не тянет дополнительных зависимостей в проект.
// =====================================================================

import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { useT } from '../i18n';
import styles from './AnalyticsPage.module.css';

// ─────────────────────────────────────────────────────────────────────
// Типы ответов API — соответствуют routes/analytics.ts на бэке.
// ─────────────────────────────────────────────────────────────────────

interface SourceWeight {
  id: string;
  name: string;
  url: string;
  kind: string;
  weight: number;
}

interface TopicMinutes {
  topic: string;
  minutes: number;
  events: number;
}

interface TopWeek {
  sources: Array<{ id: string; name: string; events: number }>;
  topics: Array<{ topic: string; events: number }>;
  periodDays: number;
}

interface ActivityData {
  cells: Array<{ day: number; hour: number; count: number }>;
  periodDays: number;
  maxCount: number;
}

interface WeightLine {
  key: string;
  label: string;
  points: Array<{ at: string; weight: number }>;
}

interface WeightHistory {
  sources: WeightLine[];
  topics: WeightLine[];
  period: '24h' | '7d' | '30d';
  since: string;
}

/** Hero KPI + bar-chart по дням недели — см. GET /analytics/hero. */
interface HeroData {
  period: '7d' | '30d' | 'all';
  periodDays: number;
  articlesRead: number;
  readingMinutes: number;
  avgMinutesPerDay: number;
  /** null — недостаточно данных для расчёта тренда (предыдущее окно пустое или режим 'all'). */
  trendPercent: number | null;
  /** 7 чисел: минуты по дням недели (0=пн … 6=вс) за последние 7 дней. */
  weeklyBars: number[];
}

/** Какие периоды доступны на hero-карточке. */
type HeroPeriod = '7d' | '30d' | 'all';
// Конфиги с ключами перевода вместо хардкода RU-лейблов. См. t(opt.key) в JSX.
const HERO_PERIOD_OPTIONS: Array<{ value: HeroPeriod; key: string }> = [
  { value: '7d', key: 'analytics.period.7d' },
  { value: '30d', key: 'analytics.period.30d' },
  { value: 'all', key: 'analytics.period.all' },
];

/** Ключи переводов дней недели (0=пн ... 6=вс) — соответствует analytics.day.*. */
const DAY_KEYS = [
  'analytics.day.mon',
  'analytics.day.tue',
  'analytics.day.wed',
  'analytics.day.thu',
  'analytics.day.fri',
  'analytics.day.sat',
  'analytics.day.sun',
];

/** Какие периоды доступны на line-chart «эволюция весов». */
type HistoryPeriod = '24h' | '7d' | '30d';
const PERIOD_OPTIONS: Array<{ value: HistoryPeriod; key: string }> = [
  { value: '24h', key: 'analytics.history.period.24h' },
  { value: '7d', key: 'analytics.history.period.7d' },
  { value: '30d', key: 'analytics.history.period.30d' },
];

/** Какой набор линий показываем — источники или темы. */
type HistoryView = 'sources' | 'topics';

/**
 * Палитра для линий графика. Не делаем «радугу» — это противоречит
 * монохромному языку продукта; берём пять CSS-токенов из дизайн-системы,
 * различимых на тёмном фоне. Порядок: от самого яркого ember к холодному
 * tide, чтобы «top-1 по весу» сразу читался как доминирующий.
 */
const LINE_COLORS = [
  'var(--ember-400)',
  'var(--ember-200)',
  'var(--tide-400)',
  'var(--ember-500)',
  'var(--tide-300)',
];

export default function AnalyticsPage() {
  const { t } = useT();
  // Каждый блок грузится независимо — на ошибке одного остальные показываются.
  // Это удобнее на демо: если что-то одно упало, ничего не «чернеет» целиком.
  const [sourceWeights, setSourceWeights] = useState<SourceWeight[] | null>(null);
  const [topicDist, setTopicDist] = useState<TopicMinutes[] | null>(null);
  const [topWeek, setTopWeek] = useState<TopWeek | null>(null);
  const [activity, setActivity] = useState<ActivityData | null>(null);
  const [history, setHistory] = useState<WeightHistory | null>(null);
  const [hero, setHero] = useState<HeroData | null>(null);

  // Период hero-карточки. Меняется кликом по чипу — триггерит refetch
  // ТОЛЬКО hero-блока (остальные 5 карточек живут своими окнами).
  const [heroPeriod, setHeroPeriod] = useState<HeroPeriod>('7d');
  const [heroLoading, setHeroLoading] = useState(false);

  // Управление line-chart «эволюция весов»:
  //   period — окно времени (24ч / 7дн / 30дн)
  //   view   — какой набор линий показываем (источники vs темы)
  // Оба влияют только на этот один блок, перезагружают только его.
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>('7d');
  const [historyView, setHistoryView] = useState<HistoryView>('sources');
  const [historyLoading, setHistoryLoading] = useState(false);

  // Простой флаг «загрузка»: пока всё не приехало — показываем мягкий
  // плейсхолдер. Ошибки логируем, но всё равно ставим null → пустой блок.
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    // Параллельная загрузка всех блоков. Promise.allSettled —
    // чтобы один упавший запрос не сорвал остальные.
    Promise.allSettled([
      api<SourceWeight[]>('/analytics/source-weights'),
      api<TopicMinutes[]>('/analytics/topic-distribution'),
      api<TopWeek>('/analytics/top-week'),
      api<ActivityData>('/analytics/activity'),
    ]).then((results) => {
      if (cancelled) return;
      if (results[0].status === 'fulfilled') setSourceWeights(results[0].value);
      if (results[1].status === 'fulfilled') setTopicDist(results[1].value);
      if (results[2].status === 'fulfilled') setTopWeek(results[2].value);
      if (results[3].status === 'fulfilled') setActivity(results[3].value);
      results.forEach((r, i) => {
        if (r.status === 'rejected') {
          console.error(`[AnalyticsPage] block ${i} failed:`, r.reason);
        }
      });
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Отдельный эффект для hero: перезапускается при смене heroPeriod.
  // Hero загружается одним запросом — 4 KPI и weeklyBars приходят вместе.
  useEffect(() => {
    let cancelled = false;
    setHeroLoading(true);
    api<HeroData>(`/analytics/hero?period=${heroPeriod}`)
      .then((data) => {
        if (!cancelled) setHero(data);
      })
      .catch((err) => {
        console.error('[AnalyticsPage] hero failed:', err);
        if (!cancelled) setHero(null);
      })
      .finally(() => {
        if (!cancelled) setHeroLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [heroPeriod]);

  // Отдельный эффект для weight-history: перезапускается при смене периода.
  // View переключается без сетевого запроса — оба набора (sources/topics)
  // приходят одним ответом. Это и быстрее, и даёт мгновенный switch на
  // экране без лоадера.
  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    api<WeightHistory>(`/analytics/weight-history?period=${historyPeriod}&limit=5`)
      .then((data) => {
        if (cancelled) return;
        setHistory(data);
      })
      .catch((err) => {
        console.error('[AnalyticsPage] weight-history failed:', err);
        if (!cancelled) setHistory(null);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [historyPeriod]);

  // Полилайны рассчитываем в useMemo — пересчёт только при смене данных
  // или активного view. SVG строится с фиксированным viewBox, чтобы
  // быть отзывчивым к ширине контейнера без потери чёткости.
  const chartLines = useMemo(() => {
    if (!history) return [];
    const lines = historyView === 'sources' ? history.sources : history.topics;
    const sinceMs = new Date(history.since).getTime();
    const nowMs = Date.now();
    const windowMs = Math.max(nowMs - sinceMs, 1);

    // SVG-координаты: ось X — время, ось Y — вес [0..1].
    // viewBox 1000×280 — широкий «канвас», стрейчится по ширине контейнера.
    const PAD_LEFT = 36;
    const PAD_RIGHT = 12;
    const PAD_TOP = 12;
    const PAD_BOTTOM = 28;
    const W = 1000;
    const H = 280;
    const chartW = W - PAD_LEFT - PAD_RIGHT;
    const chartH = H - PAD_TOP - PAD_BOTTOM;

    return lines.map((line, idx) => {
      const xy = line.points.map((p) => {
        const t = new Date(p.at).getTime();
        const x = PAD_LEFT + ((t - sinceMs) / windowMs) * chartW;
        const y = PAD_TOP + (1 - p.weight) * chartH;
        return { x, y, weight: p.weight, at: p.at };
      });
      const polyline = xy.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
      return {
        key: line.key,
        label: line.label,
        color: LINE_COLORS[idx % LINE_COLORS.length],
        polyline,
        points: xy,
        currentWeight: line.points[line.points.length - 1]?.weight ?? 0,
      };
    });
  }, [history, historyView]);

  // Ось X — несколько подписей дат, чтобы дать масштаб. Кол-во и формат
  // зависят от периода.
  const xAxisTicks = useMemo(() => {
    if (!history) return [];
    const sinceMs = new Date(history.since).getTime();
    const nowMs = Date.now();
    const tickCount = historyPeriod === '24h' ? 5 : historyPeriod === '7d' ? 7 : 6;
    const fmt = (ms: number) => {
      const d = new Date(ms);
      if (historyPeriod === '24h') {
        return `${String(d.getHours()).padStart(2, '0')}:00`;
      }
      // 7d / 30d — день и месяц коротко: «18.05», «25.05».
      return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
    };
    const ticks: Array<{ x: number; label: string }> = [];
    for (let i = 0; i < tickCount; i++) {
      const frac = i / (tickCount - 1);
      const ms = sinceMs + frac * (nowMs - sinceMs);
      // 36 — PAD_LEFT, 952 — chartW (1000 - 36 - 12); важно держать в
      // синхроне с chartLines, иначе подписи поплывут.
      const x = 36 + frac * 952;
      ticks.push({ x, label: fmt(ms) });
    }
    return ticks;
  }, [history, historyPeriod]);

  /** Округление веса для подписей. */
  const fmtWeight = (w: number) => w.toFixed(2);
  // Форматируем минуты единообразно через common.minutesShort: «42 мин» /
  // «1380 мин». На длинных значениях это менее красиво, чем «23 ч», но
  // полностью переводимо одним ключом и не зависит от языковых вариаций
  // «часов» (1 час, 2 часа, 5 часов в RU).
  const fmtMinutes = (m: number) => t('common.minutesShort', { n: m });

  /** Максимум для нормировки полос. Не делим на 0 — миним 0.0001. */
  const weightMax = sourceWeights?.length
    ? Math.max(...sourceWeights.map((s) => s.weight), 0.0001)
    : 1;
  const minutesMax = topicDist?.length
    ? Math.max(...topicDist.map((t) => t.minutes), 1)
    : 1;

  /**
   * Класс ячейки тепловой карты по нормированному значению [0..1].
   * Пять уровней — от пустого до плотного ember. Дискретность нужна,
   * чтобы карта читалась глазом, а не превращалась в «мутный градиент».
   */
  const heatLevel = (value: number): string => {
    if (value <= 0) return styles.heat0;
    if (value < 0.2) return styles.heat1;
    if (value < 0.4) return styles.heat2;
    if (value < 0.7) return styles.heat3;
    return styles.heat4;
  };

  return (
    <div className={styles.page}>
      {/* Шапка экрана. На тёмном фоне — белый/светло-серый текст. */}
      <header className={styles.header}>
        <h1 className={styles.title}>{t('analytics.title')}</h1>
        <p className={styles.subtitle}>
          {loading ? t('common.loading') : t('analytics.subtitle')}
        </p>
      </header>

      <section className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroEyebrow}>{t('analytics.title')}</div>
          <div
            className={styles.heroPeriods}
            role="radiogroup"
            aria-label={t('analytics.title')}
          >
            {HERO_PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={heroPeriod === opt.value}
                onClick={() => setHeroPeriod(opt.value)}
                disabled={heroLoading}
                className={`${styles.heroPeriod} ${heroPeriod === opt.value ? styles.heroPeriodActive : ''}`}
              >
                {t(opt.key)}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.heroKpis}>
          <HeroKpi
            value={hero?.articlesRead ?? null}
            label={t('analytics.kpi.read')}
            loading={!hero && heroLoading}
          />
          <HeroKpi
            value={hero ? formatHeroMinutes(hero.readingMinutes) : null}
            label={t('analytics.kpi.minutes')}
            loading={!hero && heroLoading}
          />
          <HeroKpi
            value={hero?.avgMinutesPerDay ?? null}
            label={t('analytics.kpi.avg')}
            loading={!hero && heroLoading}
            suffix={t('common.minutesShort', { n: '' }).trim()}
          />
          <HeroKpi
            value={
              hero === null
                ? null
                : hero.trendPercent === null
                  ? '—'
                  : `${hero.trendPercent >= 0 ? '+' : ''}${hero.trendPercent}%`
            }
            label={hero?.period === 'all' ? t('analytics.kpi.trendUnavailable') : t('analytics.kpi.trend')}
            loading={!hero && heroLoading}
            tone={
              hero && hero.trendPercent !== null
                ? hero.trendPercent >= 0
                  ? 'positive'
                  : 'negative'
                : 'neutral'
            }
          />
        </div>

        <div className={styles.heroBarChart}>
          <div className={styles.heroBarHeader}>
            <span>{t('analytics.weeklyBars.title')}</span>
          </div>
          <HeroBars bars={hero?.weeklyBars ?? null} />
        </div>
      </section>

      {/* Сетка дашборда. На широких экранах — две колонки, на узких одна. */}
      <div className={styles.grid}>
        {/* ── Блок 1: Веса источников ───────────────────────── */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>{t('analytics.sources.title')}</h2>
            <span className={styles.cardMeta}>
              {sourceWeights?.length ? String(sourceWeights.length) : ''}
            </span>
          </div>
          {sourceWeights === null && (
            <p className={styles.empty}>{t('common.loading')}</p>
          )}
          {sourceWeights && sourceWeights.length === 0 && (
            <p className={styles.empty}>{t('analytics.sources.empty')}</p>
          )}
          {sourceWeights && sourceWeights.length > 0 && (
            <ul className={styles.weightList}>
              {sourceWeights.map((s) => {
                const pct = Math.max(2, Math.round((s.weight / weightMax) * 100));
                return (
                  <li key={s.id} className={styles.weightRow}>
                    <span className={styles.weightName} title={s.url}>
                      {s.name}
                    </span>
                    <div className={styles.weightTrack}>
                      <div
                        className={styles.weightFill}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className={styles.weightValue}>{fmtWeight(s.weight)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ── Блок 2: Распределение времени по темам ────────── */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>{t('analytics.topics.title')}</h2>
            <span className={styles.cardMeta}>{t('analytics.period.30d')}</span>
          </div>
          {topicDist === null && <p className={styles.empty}>{t('common.loading')}</p>}
          {topicDist && topicDist.length === 0 && (
            <p className={styles.empty}>{t('analytics.topics.empty')}</p>
          )}
          {topicDist && topicDist.length > 0 && (
            <ul className={styles.weightList}>
              {topicDist.map((t) => {
                const pct = Math.max(2, Math.round((t.minutes / minutesMax) * 100));
                return (
                  <li key={t.topic} className={styles.weightRow}>
                    <span className={styles.weightName}>{t.topic}</span>
                    <div className={styles.weightTrack}>
                      <div
                        className={styles.weightFill}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className={styles.weightValue}>{fmtMinutes(t.minutes)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ── Блок 3: Топ недели ────────────────────────────── */}
        <section className={`${styles.card} ${styles.cardWide}`}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>{t('analytics.topWeek.title')}</h2>
            <span className={styles.cardMeta}>
              {topWeek ? `${topWeek.periodDays} · ${t('analytics.period.7d')}` : ''}
            </span>
          </div>
          {topWeek === null && <p className={styles.empty}>{t('common.loading')}</p>}
          {topWeek &&
            topWeek.sources.length === 0 &&
            topWeek.topics.length === 0 && (
              <p className={styles.empty}>{t('analytics.topWeek.empty')}</p>
            )}
          {topWeek && (topWeek.sources.length > 0 || topWeek.topics.length > 0) && (
            <div className={styles.twoCols}>
              <div>
                <div className={styles.subhead}>{t('analytics.topWeek.sources')}</div>
                <ol className={styles.rankList}>
                  {topWeek.sources.map((s, i) => (
                    <li key={s.id} className={styles.rankRow}>
                      <span className={styles.rankNum}>{i + 1}</span>
                      <span className={styles.rankLabel}>{s.name}</span>
                      <span className={styles.rankValue}>{s.events}</span>
                    </li>
                  ))}
                  {topWeek.sources.length === 0 && (
                    <li className={styles.empty}>{t('common.empty')}</li>
                  )}
                </ol>
              </div>
              <div>
                <div className={styles.subhead}>{t('analytics.topWeek.topics')}</div>
                <ol className={styles.rankList}>
                  {topWeek.topics.map((tw, i) => (
                    <li key={tw.topic} className={styles.rankRow}>
                      <span className={styles.rankNum}>{i + 1}</span>
                      <span className={styles.rankLabel}>{tw.topic}</span>
                      <span className={styles.rankValue}>{tw.events}</span>
                    </li>
                  ))}
                  {topWeek.topics.length === 0 && (
                    <li className={styles.empty}>{t('common.empty')}</li>
                  )}
                </ol>
              </div>
            </div>
          )}
        </section>

        {/* ── Блок 4: Эволюция весов во времени (line-chart) ── */}
        <section className={`${styles.card} ${styles.cardWide}`}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>{t('analytics.history.title')}</h2>
            <span className={styles.cardMeta}>
              {history
                ? t(PERIOD_OPTIONS.find((o) => o.value === history.period)?.key ?? '')
                : ''}
            </span>
          </div>

          {/* Переключатели view и period — компактная панель над графиком. */}
          <div className={styles.chartControls}>
            <div className={styles.chartTabs}>
              <button
                type="button"
                className={`${styles.chartTab} ${historyView === 'sources' ? styles.chartTabActive : ''}`}
                onClick={() => setHistoryView('sources')}
              >
                {t('analytics.history.view.sources')}
              </button>
              <button
                type="button"
                className={`${styles.chartTab} ${historyView === 'topics' ? styles.chartTabActive : ''}`}
                onClick={() => setHistoryView('topics')}
              >
                {t('analytics.history.view.topics')}
              </button>
            </div>
            <div className={styles.chartPeriods}>
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`${styles.chartPeriod} ${historyPeriod === opt.value ? styles.chartPeriodActive : ''}`}
                  onClick={() => setHistoryPeriod(opt.value)}
                >
                  {t(opt.key)}
                </button>
              ))}
            </div>
          </div>

          {history === null && historyLoading && (
            <p className={styles.empty}>{t('common.loading')}</p>
          )}
          {history && chartLines.length === 0 && (
            <p className={styles.empty}>{t('analytics.history.empty')}</p>
          )}
          {history && chartLines.length > 0 && (
            <div className={styles.chartWrap}>
              {/* SVG масштабируется по ширине, viewBox держит координаты
                  в синхроне с расчётом точек в chartLines. */}
              <svg
                className={styles.chartSvg}
                viewBox="0 0 1000 280"
                preserveAspectRatio="none"
                role="img"
                aria-label="Эволюция весов во времени"
              >
                {/* Горизонтальные опорные линии: 0.0 / 0.5 / 1.0. */}
                {[0, 0.25, 0.5, 0.75, 1].map((w) => {
                  const y = 12 + (1 - w) * (280 - 12 - 28);
                  return (
                    <g key={w}>
                      <line
                        x1={36}
                        x2={988}
                        y1={y}
                        y2={y}
                        className={styles.chartGrid}
                        // Без preserveAspectRatio="none" линии бы скакали,
                        // здесь — горизонтальные, им stretch не вредит.
                      />
                      {/* Подписи только на круглых уровнях — не захламляем. */}
                      {(w === 0 || w === 0.5 || w === 1) && (
                        <text
                          x={30}
                          y={y + 3}
                          textAnchor="end"
                          className={styles.chartAxisLabel}
                        >
                          {w.toFixed(1)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Сами линии. vector-effect=non-scaling-stroke — толщина
                    остаётся 1.5px независимо от ширины контейнера. */}
                {chartLines.map((line) => (
                  <g key={line.key}>
                    <polyline
                      points={line.polyline}
                      fill="none"
                      stroke={line.color}
                      strokeWidth={1.5}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Точки на линии — небольшие круги, чтобы видеть
                        дискретные снимки (особенно если их 2-3). */}
                    {line.points.map((p, i) => (
                      <circle
                        key={i}
                        cx={p.x}
                        cy={p.y}
                        r={2.2}
                        fill={line.color}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </g>
                ))}

                {/* Подписи оси X. */}
                {xAxisTicks.map((t, i) => (
                  <text
                    key={i}
                    x={t.x}
                    y={280 - 8}
                    textAnchor="middle"
                    className={styles.chartAxisLabel}
                  >
                    {t.label}
                  </text>
                ))}
              </svg>

              {/* Легенда: цвет линии + название + текущий вес. Без
                  легенды график непонятен — 5 одинаковых линий не
                  идентифицировать. */}
              <ul className={styles.chartLegend}>
                {chartLines.map((line) => (
                  <li key={line.key} className={styles.chartLegendItem}>
                    <span
                      className={styles.chartLegendSwatch}
                      style={{ background: line.color }}
                    />
                    <span className={styles.chartLegendLabel} title={line.label}>
                      {line.label}
                    </span>
                    <span className={styles.chartLegendValue}>
                      {line.currentWeight.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* ── Блок 5: Тепловая карта активности ─────────────── */}
        <section className={`${styles.card} ${styles.cardWide}`}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>{t('analytics.activity.title')}</h2>
            <span className={styles.cardMeta}>
              {activity ? `${activity.periodDays} · ${t('analytics.period.30d')}` : ''}
            </span>
          </div>
          {activity === null && <p className={styles.empty}>{t('common.loading')}</p>}
          {activity && activity.maxCount === 0 && (
            <p className={styles.empty}>{t('analytics.activity.empty')}</p>
          )}
          {activity && activity.maxCount > 0 && (
            <div className={styles.heatmap}>
              {/* Часовая шкала по верху: 0, 3, 6, …, 21. Без всех 24 —
                  не уместятся читаемо. */}
              <div className={styles.heatHourLabels}>
                <span /> {/* пустой угол под колонку дней */}
                {Array.from({ length: 24 }, (_, h) => (
                  <span
                    key={h}
                    className={styles.heatHourLabel}
                    style={{ opacity: h % 3 === 0 ? 1 : 0 }}
                  >
                    {h % 3 === 0 ? h : ''}
                  </span>
                ))}
              </div>
              {DAY_KEYS.map((dayKey, day) => {
                const dayLabel = t(dayKey);
                return (
                  <div key={day} className={styles.heatRow}>
                    <span className={styles.heatDayLabel}>{dayLabel}</span>
                    {Array.from({ length: 24 }, (_, hour) => {
                      const cell = activity.cells.find(
                        (c) => c.day === day && c.hour === hour
                      );
                      const value = (cell?.count ?? 0) / activity.maxCount;
                      return (
                        <div
                          key={hour}
                          className={`${styles.heatCell} ${heatLevel(value)}`}
                          title={`${dayLabel} ${hour}:00`}
                        />
                      );
                    })}
                  </div>
                );
              })}
              <div className={styles.heatLegend}>
                <span>{t('common.none')}</span>
                <div className={`${styles.heatCell} ${styles.heat0}`} />
                <div className={`${styles.heatCell} ${styles.heat1}`} />
                <div className={`${styles.heatCell} ${styles.heat2}`} />
                <div className={`${styles.heatCell} ${styles.heat3}`} />
                <div className={`${styles.heatCell} ${styles.heat4}`} />
                <span>{t('analytics.activity.title')}</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// =====================================================================
// Hero-helpers — компоненты и формат для крупных KPI и bar-chart.
// Вынесены вниз файла, чтобы основной JSX оставался читаемым.
// =====================================================================

/**
 * Формат для «минут чтения». До 60 мин — просто число. Дальше — «1ч 23м»,
 * это компактнее для большого шрифта (Fraunces opsz 144) и не «разъезжается»
 * по высоте при росте до 4-значных чисел.
 */
function formatHeroMinutes(minutes: number): string {
  if (minutes < 60) return String(minutes);
  const h = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return `${h}ч`;
  return `${h}ч ${rest}м`;
}

interface HeroKpiProps {
  /** null — данных ещё нет (loading). Число — для лаконичных метрик, строка — для уже отформатированного значения. */
  value: number | string | null;
  label: string;
  loading: boolean;
  /** «мин», «ч» — постфикс мелким шрифтом справа от числа. */
  suffix?: string;
  /** Тренд: окрашиваем «+12%» в ember-positive, «-8%» в чуть приглушённый bord. */
  tone?: 'neutral' | 'positive' | 'negative';
}

function HeroKpi({ value, label, loading, suffix, tone = 'neutral' }: HeroKpiProps) {
  const displayValue = value === null ? (loading ? '…' : '—') : value;
  const toneClass =
    tone === 'positive' ? styles.heroKpiPositive : tone === 'negative' ? styles.heroKpiNegative : '';
  return (
    <div className={styles.heroKpi}>
      <div className={`${styles.heroKpiNumber} ${toneClass}`}>
        {displayValue}
        {suffix && value !== null && <span className={styles.heroKpiSuffix}>{suffix}</span>}
      </div>
      <div className={styles.heroKpiLabel}>{label}</div>
    </div>
  );
}

interface HeroBarsProps {
  bars: number[] | null;
}

/**
 * Inline bar-chart на 7 столбиков. Без сторонних библиотек — простой
 * flex-layout, высоты задаются через CSS-переменную `--h` (0..1).
 * Если все нули — рендерим «бледную» шкалу с подписью «нет чтения
 * за неделю», чтобы пустой блок не выглядел сломанным.
 */
function HeroBars({ bars }: HeroBarsProps) {
  const { t } = useT();
  if (!bars) {
    return <div className={styles.heroBarsEmpty}>{t('common.loading')}</div>;
  }
  const max = bars.reduce((m, v) => Math.max(m, v), 0);
  if (max === 0) {
    return (
      <div className={styles.heroBarsEmpty}>{t('analytics.weeklyBars.empty')}</div>
    );
  }
  return (
    <div className={styles.heroBars}>
      {bars.map((minutes, idx) => {
        const ratio = minutes / max;
        const dayLabel = t(DAY_KEYS[idx]);
        return (
          <div key={idx} className={styles.heroBarCol}>
            <div
              className={styles.heroBarTrack}
              title={`${dayLabel} — ${t('common.minutesShort', { n: minutes })}`}
            >
              <div
                className={styles.heroBarFill}
                style={{ ['--h' as string]: ratio.toFixed(3) }}
              />
            </div>
            <div className={styles.heroBarValue}>
              {minutes > 0 ? minutes : ''}
            </div>
            <div className={styles.heroBarDay}>{dayLabel}</div>
          </div>
        );
      })}
    </div>
  );
}
