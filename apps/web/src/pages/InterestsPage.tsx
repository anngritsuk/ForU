// =====================================================================
// InterestsPage — экран профиля интересов.
//
// Визуальный язык:
//   - Полосы весов тем (preview/12-weight-motif.html) — «тепло = релевантность»:
//       >= 0.7 → горячий бордо (bord-400)
//       >= 0.4 → средний (bord-200)
//       <  0.4 → холодный (ink-4)
//   - Чипы активных тем (preview/11-chips-tags.html)
//
// Источник данных: GET /interests → массив { topic, weight, explicit }.
// Если API пустой (ещё нет поведенческих событий) — показываем моковые
// данные, чтобы интерфейс выглядел живым при демонстрации на предзащите.
// Реальные данные появятся после подключения цикла событий (день 4 плана).
// =====================================================================

import { useState, useEffect } from 'react';
import { api } from '../api/client';
import styles from './InterestsPage.module.css';

// Тип, как его возвращает API (/interests → модель TopicWeight).
interface TopicWeightDoc {
  _id: string;
  topic: string;
  /** Вес [0..1] — накапливается от кликов, сохранений, прочтений. */
  weight: number;
  /** true — тема выбрана пользователем явно, false — выведена из поведения. */
  explicit: boolean;
}

// Моковые данные для предзащиты.
// Подобраны так, чтобы показать весь диапазон «температур»: от горячих тем
// к холодным — ровно как в weight-motif из README дизайн-системы.
const MOCK_TOPICS: TopicWeightDoc[] = [
  { _id: 'm1', topic: 'машинное обучение', weight: 0.92, explicit: true },
  { _id: 'm2', topic: 'дизайн интерфейсов', weight: 0.71, explicit: true },
  { _id: 'm3', topic: 'типографика',        weight: 0.55, explicit: false },
  { _id: 'm4', topic: 'астрономия',         weight: 0.45, explicit: false },
  { _id: 'm5', topic: 'экономика',          weight: 0.38, explicit: false },
  { _id: 'm6', topic: 'политика',           weight: 0.12, explicit: false },
];

/**
 * Возвращает CSS-класс заливки полосы по значению веса.
 * Логика идентична heat-edge у FeedCard — «тепло = релевантность».
 */
function barClass(weight: number): string {
  if (weight >= 0.7) return styles.barHot;
  if (weight >= 0.4) return styles.barMid;
  return styles.barCold;
}

export default function InterestsPage() {
  const [topics, setTopics] = useState<TopicWeightDoc[]>([]);
  const [loading, setLoading] = useState(true);
  // Показываем ненавязчивую плашку, если данные — моки, а не реальные.
  const [usingMock, setUsingMock] = useState(false);

  useEffect(() => {
    api<TopicWeightDoc[]>('/interests')
      .then(data => {
        if (data.length === 0) {
          // История пуста — до первых взаимодействий показываем моки.
          setTopics(MOCK_TOPICS);
          setUsingMock(true);
        } else {
          setTopics(data);
        }
      })
      .catch(() => {
        // API недоступен — показываем моки, чтобы не сломать демо.
        setTopics(MOCK_TOPICS);
        setUsingMock(true);
      })
      .finally(() => setLoading(false));
  }, []);

  // «Активные» темы — те, с которыми пользователь взаимодействовал достаточно,
  // или выбрал явно при регистрации.
  const activeTopics = topics.filter(t => t.weight >= 0.5 || t.explicit);

  return (
    <div className={styles.page}>

      {/* ── Шапка ──────────────────────────────────────────────── */}
      <header className={styles.header}>
        <h1 className={styles.title}>Профиль интересов</h1>
        <p className={styles.subtitle}>
          {usingMock
            ? 'Примерные данные — профиль заполнится после первых взаимодействий с лентой'
            : `${topics.length} ${pluralTopics(topics.length)} · вес рассчитывается по чтению за 30 дней`}
        </p>
      </header>

      {loading && <p className={styles.loadingText}>Загрузка...</p>}

      {!loading && (
        <>
          {/* ── Полосы весов ───────────────────────────────────── */}
          <section className={styles.section}>
            <div className={styles.sectionLabel}>Веса тем</div>
            <div className={styles.weightList}>
              {topics.map(t => (
                <div key={t._id} className={styles.weightRow}>
                  <div className={styles.topicName}>{t.topic}</div>
                  <div className={styles.weightBarWrap}>
                    <div
                      className={`${styles.weightFill} ${barClass(t.weight)}`}
                      style={{ width: `${Math.round(t.weight * 100)}%` }}
                    />
                  </div>
                  <div
                    className={`${styles.weightNum} ${t.weight < 0.4 ? styles.weightNumDim : ''}`}
                  >
                    {t.weight.toFixed(1)}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ── Чипы активных тем ──────────────────────────────── */}
          {activeTopics.length > 0 && (
            <section className={styles.section}>
              <div className={styles.sectionLabel}>Активные темы</div>
              <p className={styles.sectionHint}>
                Темы, которые вы читаете чаще всего. Вес выше 0.5 — тема попадает сюда автоматически.
              </p>
              <div className={styles.chips}>
                {activeTopics.map(t => (
                  <span
                    key={t._id}
                    className={`${styles.chip} ${t.explicit ? styles.chipExplicit : ''}`}
                    title={t.explicit ? 'Тема выбрана вами явно' : `Вес: ${t.weight.toFixed(1)}`}
                  >
                    {t.topic}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* ── Пояснение к формуле ────────────────────────────── */}
          <section className={styles.section}>
            <div className={styles.sectionLabel}>Как это работает</div>
            <div className={styles.explainer}>
              <div className={styles.explainerRow}>
                <span className={styles.explainerBar} style={{ background: 'var(--bord-400)', width: 32 }} />
                <span className={styles.explainerText}>Высокий вес (≥ 0.7) — тема активно читается</span>
              </div>
              <div className={styles.explainerRow}>
                <span className={styles.explainerBar} style={{ background: 'var(--bord-200)', width: 32 }} />
                <span className={styles.explainerText}>Средний вес (0.4–0.7) — периодически интересна</span>
              </div>
              <div className={styles.explainerRow}>
                <span className={styles.explainerBar} style={{ background: 'var(--ink-4)', width: 32 }} />
                <span className={styles.explainerText}>Низкий вес (&lt; 0.4) — редкий интерес, медленно затухает</span>
              </div>
              <p className={styles.explainerNote}>
                Каждый клик даёт +0.05, сохранение — +0.10, прочтение до конца — +0.15.
                Ежедневно применяется коэффициент затухания 0.99, чтобы старые интересы не доминировали.
              </p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

// Склонение слова «тема».
function pluralTopics(n: number): string {
  if (n % 10 === 1 && n % 100 !== 11) return 'тема';
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return 'темы';
  return 'тем';
}
