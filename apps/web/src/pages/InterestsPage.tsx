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
// Два режима управления (см. AuthContext → User.interestMode):
//   - 'auto'   — алгоритм сам считает веса по поведению (как раньше).
//                Полосы статичные, кнопка удаления скрыта.
//   - 'manual' — пользователь сам управляет весами через слайдеры
//                и может удалять темы крестиком. В этом режиме events.ts
//                не обновляет TopicWeight.weight автоматически, но
//                Event-записи всё равно пишутся (история отдельно
//                от состояния — пользователь может вернуться в auto
//                без потери накопленных сигналов).
//
// Источник данных: GET /interests → массив { topic, weight, explicit, muted }.
// Если API пустой (ещё нет поведенческих событий) — показываем моковые
// данные, чтобы интерфейс выглядел живым у свежего аккаунта.
// =====================================================================

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { api } from '../api/client';
import { useAuth, type InterestMode } from '../auth/AuthContext';
import { STARTER_TOPICS } from '../data/starterTopics';
import { useT } from '../i18n';
import SuggestSourcesModal from '../components/SuggestSourcesModal/SuggestSourcesModal';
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

// Ответ POST /interests/explicit. Фронту нужны только числа для статуса.
interface ExplicitResponse {
  created: number;
  updated: number;
  topics: string[];
}

// Моковые данные для свежего аккаунта без истории.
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

/** Дебаунс ровно одного PATCH-запроса на тему. 400 мс — достаточно
 *  плавно для пользователя и редко для бэка. */
const PATCH_DEBOUNCE_MS = 400;

export default function InterestsPage() {
  const { user, setInterestMode } = useAuth();
  const { t } = useT();
  /** Текущий режим — auto по умолчанию (если user ещё не подгружен). */
  const mode: InterestMode = user?.interestMode ?? 'auto';

  // Реальные данные пользователя из API. Пустой массив — у нового аккаунта
  // ещё нет ни одного TopicWeight (либо API недоступен и сбросили в пусто).
  const [topics, setTopics] = useState<TopicWeightDoc[]>([]);
  const [loading, setLoading] = useState(true);
  // Флаг «API упал» — отличаем «новый аккаунт без истории» от «бэк недоступен».
  const [apiError, setApiError] = useState(false);
  /** Идёт ли запрос на смену режима — на это время toggle disabled. */
  const [modeSwitching, setModeSwitching] = useState(false);

  // Состояние секции «Расширить интересы».
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  // Сколько тем только что добавили — показываем короткий статус-флэш.
  const [justAddedCount, setJustAddedCount] = useState<number | null>(null);

  // Темы, под которые модалка ищет источники. Пустой массив —
  // модалка закрыта. Не используем отдельный boolean open, чтобы
  // не было состояния «открыто, но темы пустые».
  const [pendingSuggestTopics, setPendingSuggestTopics] = useState<string[]>([]);
  // Сколько источников реально подключилось — короткий статус-флэш под секцией.
  const [justAddedSourcesCount, setJustAddedSourcesCount] = useState<number | null>(null);

  // Карта таймеров debounce'а для PATCH /interests/:topic.
  // Ключ — topic, значение — id setTimeout. При новом onChange
  // отменяем предыдущий и ставим новый.
  const patchTimers = useRef<Map<string, number>>(new Map());

  // Загрузка списка тем. Вынесена в отдельную функцию, чтобы после
  // POST /interests/explicit можно было перечитать данные без дубля кода.
  const loadInterests = async () => {
    try {
      const data = await api<TopicWeightDoc[]>('/interests');
      setTopics(data);
      setApiError(false);
    } catch {
      // API недоступен — показываем моки, чтобы не сломать демо,
      // но кнопку добавления выключим: всё равно не запишется.
      setTopics([]);
      setApiError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInterests();
  }, []);

  // На unmount — гасим все «висящие» PATCH-таймеры, чтобы не утекли.
  useEffect(() => {
    const timers = patchTimers.current;
    return () => {
      for (const id of timers.values()) clearTimeout(id);
      timers.clear();
    };
  }, []);

  // Что показываем в списке весов. Если у пользователя пока ничего нет
  // (или API упал) — моки, иначе реальные данные.
  const usingMock = topics.length === 0;
  const displayTopics = usingMock ? MOCK_TOPICS : topics;

  // «Активные» темы — те, с которыми пользователь взаимодействовал достаточно,
  // или выбрал явно при регистрации.
  // Внутри map'ов используем `tw` (topic-weight), чтобы не конфликтовало
  // с функцией перевода `t` из useT — она нужна для подписей к строкам.
  const activeTopics = displayTopics.filter(tw => tw.weight >= 0.5 || tw.explicit);

  // ── Manual mode: правка веса слайдером ─────────────────────────────────
  // Локально обновляем topics сразу (плавная анимация ползунка), но PATCH
  // отправляем с debounce'ом 400 мс после последнего движения. На моковых
  // данных слайдеры disabled — id'шник вида 'm1' не существует в БД.
  const handleSliderChange = useCallback(
    (topic: string, newWeight: number) => {
      // Оптимистичное обновление локального стейта.
      setTopics((prev) =>
        prev.map((t) => (t.topic === topic ? { ...t, weight: newWeight } : t))
      );

      // Гасим предыдущий таймер этой темы — пользователь продолжает движение.
      const existingTimer = patchTimers.current.get(topic);
      if (existingTimer) clearTimeout(existingTimer);

      // Ставим новый. window.setTimeout — в браузере, поэтому number, не NodeJS.Timeout.
      const timerId = window.setTimeout(async () => {
        try {
          await api(`/interests/${encodeURIComponent(topic)}`, {
            method: 'PATCH',
            body: { weight: newWeight },
          });
        } catch (e) {
          // Не откатываем локальный стейт: пользователь видит ту цифру,
          // которую только что выбрал — откат сбил бы UX. Логируем и
          // движемся дальше; следующий слайдер пройдёт корректно.
          console.error('[InterestsPage] PATCH weight failed', e);
        }
        patchTimers.current.delete(topic);
      }, PATCH_DEBOUNCE_MS);

      patchTimers.current.set(topic, timerId);
    },
    []
  );

  // ── Manual mode: удаление темы крестиком ───────────────────────────────
  // Soft-delete на бэке (muted=true). Оптимистично убираем из локального
  // стейта; на ошибке возвращаем как было.
  const handleDelete = useCallback(async (topic: string) => {
    const prevTopics = topics;
    setTopics((curr) => curr.filter((t) => t.topic !== topic));
    try {
      await api(`/interests/${encodeURIComponent(topic)}`, { method: 'DELETE' });
    } catch (e) {
      console.error('[InterestsPage] DELETE topic failed', e);
      // Откатываем: тема возвращается в список.
      setTopics(prevTopics);
    }
  }, [topics]);

  // ── Переключение режима ────────────────────────────────────────────────
  const handleToggleMode = async (next: InterestMode) => {
    if (next === mode || modeSwitching) return;
    setModeSwitching(true);
    try {
      await setInterestMode(next);
    } catch (e) {
      console.error('[InterestsPage] setInterestMode failed', e);
    } finally {
      setModeSwitching(false);
    }
  };

  // ── Расширение интересов ───────────────────────────────────────────────
  // Фильтруем стартовый список по реальным темам пользователя (не по mock!).
  // Мок-данные — это «визуальная заглушка», их нельзя считать «уже добавленными».
  // Сравнение в lowercase: и STARTER_TOPICS, и Topic.topic нормализованы.
  const availableStarterTopics = useMemo(() => {
    const owned = new Set(topics.map((t) => t.topic.toLowerCase()));
    return STARTER_TOPICS.filter((t) => !owned.has(t.toLowerCase()));
  }, [topics]);

  const toggleSelected = (topic: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(topic)) next.delete(topic);
      else next.add(topic);
      return next;
    });
  };

  const handleAddInterests = async () => {
    if (selected.size === 0 || submitting || apiError) return;
    setSubmitting(true);
    setAddError(null);
    setJustAddedCount(null);
    setJustAddedSourcesCount(null);
    const addedTopics = Array.from(selected);
    try {
      const res = await api<ExplicitResponse>('/interests/explicit', {
        method: 'POST',
        body: { topics: addedTopics },
      });
      // Сразу очищаем выбор и перечитываем список — новые темы появятся
      // в полосах весов выше с весом 0.7 и в чипах активных тем.
      setSelected(new Set());
      setJustAddedCount(res.created + res.updated);
      await loadInterests();
      // Тема — это сигнал ранжирования, не команда «найди мне новости».
      // Чтобы лента сразу начала наполняться, предлагаем подключить
      // курируемые RSS под добавленные темы (тот же UX, что 3-й шаг
      // регистрации, но как модалка для существующего пользователя).
      setPendingSuggestTopics(addedTopics);
    } catch {
      setAddError(t('interests.addError'));
    } finally {
      setSubmitting(false);
    }
  };

  // Колбеки модалки «Подключить источники».
  const closeSuggestModal = useCallback(() => {
    setPendingSuggestTopics([]);
  }, []);

  const handleSuggestSuccess = useCallback((added: number) => {
    setPendingSuggestTopics([]);
    setJustAddedSourcesCount(added);
  }, []);

  // Слайдеры могут работать только в manual режиме и только на реальных
  // данных (моковые id 'm1' в БД нет — PATCH вернёт 404).
  const slidersEnabled = mode === 'manual' && !usingMock && !apiError;

  return (
    <div className={styles.page}>

      {/* ── Шапка ──────────────────────────────────────────────── */}
      <header className={styles.header}>
        <h1 className={styles.title}>{t('interests.title')}</h1>
        <p className={styles.subtitle}>
          {apiError
            ? t('common.networkError')
            : usingMock
              ? t('interests.subtitle')
              : `${topics.length} · ${t('interests.subtitle')}`}
        </p>
      </header>

      <div className={styles.modeBanner} role="region" aria-label={t('interests.modeTitle')}>
        <div className={styles.modeText}>
          <div className={styles.modeTitle}>{t('interests.modeTitle')}</div>
          <div className={styles.modeDesc}>
            {mode === 'auto'
              ? t('interests.modeAutoHint')
              : t('interests.modeManualHint')}
          </div>
        </div>
        <div className={styles.modeToggle} role="radiogroup" aria-label={t('interests.modeTitle')}>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'auto'}
            disabled={modeSwitching || apiError}
            onClick={() => handleToggleMode('auto')}
            className={`${styles.modeOption} ${mode === 'auto' ? styles.modeOptionActive : ''}`}
          >
            {t('interests.modeAuto')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'manual'}
            disabled={modeSwitching || apiError}
            onClick={() => handleToggleMode('manual')}
            className={`${styles.modeOption} ${mode === 'manual' ? styles.modeOptionActive : ''}`}
          >
            {t('interests.modeManual')}
          </button>
        </div>
      </div>

      {loading && <p className={styles.loadingText}>{t('common.loading')}</p>}

      {!loading && (
        <>
          {/* ── Полосы весов ───────────────────────────────────── */}
          <section className={styles.section}>
            <div className={styles.sectionLabel}>{t('interests.weightsTitle')}</div>
            {mode === 'manual' && usingMock && !apiError && (
              <p className={styles.sectionHint}>{t('interests.disabledHint')}</p>
            )}
            <div className={styles.weightList}>
              {displayTopics.map((tw) => {
                const pct = Math.round(tw.weight * 100);
                const cls = barClass(tw.weight);
                if (mode === 'manual') {
                  // ── Ручной режим: input range + кнопка × ───────────
                  return (
                    <div key={tw._id} className={styles.weightRow}>
                      <div className={styles.topicName}>{tw.topic}</div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={tw.weight}
                        disabled={!slidersEnabled}
                        onChange={(e) => handleSliderChange(tw.topic, parseFloat(e.target.value))}
                        className={`${styles.weightSlider} ${cls}`}
                        style={{ ['--fill' as string]: `${pct}%` }}
                        aria-label={tw.topic}
                        aria-valuetext={tw.weight.toFixed(2)}
                      />
                      <div
                        className={`${styles.weightNum} ${tw.weight < 0.4 ? styles.weightNumDim : ''}`}
                      >
                        {tw.weight.toFixed(1)}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(tw.topic)}
                        disabled={!slidersEnabled}
                        className={styles.removeButton}
                        aria-label={t('common.delete')}
                        title={t('common.delete')}
                      >
                        ×
                      </button>
                    </div>
                  );
                }
                // ── Автоматический режим: статичная полоса ───────────
                return (
                  <div key={tw._id} className={styles.weightRow}>
                    <div className={styles.topicName}>{tw.topic}</div>
                    <div className={styles.weightBarWrap}>
                      <div
                        className={`${styles.weightFill} ${cls}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div
                      className={`${styles.weightNum} ${tw.weight < 0.4 ? styles.weightNumDim : ''}`}
                    >
                      {tw.weight.toFixed(1)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* ── Чипы активных тем ──────────────────────────────── */}
          {activeTopics.length > 0 && (
            <section className={styles.section}>
              <div className={styles.sectionLabel}>{t('interests.chipsTitle')}</div>
              <div className={styles.chips}>
                {activeTopics.map(tw => (
                  <span
                    key={tw._id}
                    className={`${styles.chip} ${tw.explicit ? styles.chipExplicit : ''}`}
                    title={tw.weight.toFixed(1)}
                  >
                    {tw.topic}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* ── Расширить интересы ─────────────────────────────── */}
          {/*
              Тот же курируемый список STARTER_TOPICS, что в RegisterPage —
              единый онбординг и в момент регистрации, и в любой момент после.
              Бэк POST /interests/explicit идемпотентен:
                - новой темы у пользователя нет → создаём с weight=0.7 и explicit:true
                - тема уже есть → НЕ перетираем накопленный вес, только explicit:true
                - тема была удалена (muted=true) → сбрасываем muted в false (восстановление)
              Поэтому здесь безопасно показать любые темы, но мы дополнительно
              фильтруем уже добавленные — так пользователю понятнее, что новое,
              что уже в профиле.
          */}
          <section className={styles.section}>
            <div className={styles.sectionLabel}>{t('interests.expandTitle')}</div>
            <p className={styles.sectionHint}>{t('interests.expandHint')}</p>

            {apiError ? (
              <p className={styles.expandEmpty}>{t('common.networkError')}</p>
            ) : availableStarterTopics.length === 0 ? (
              <p className={styles.expandEmpty}>{t('interests.expandEmpty')}</p>
            ) : (
              <>
                <div className={styles.chipBtnGrid}>
                  {availableStarterTopics.map((topic) => {
                    const isSelected = selected.has(topic);
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => toggleSelected(topic)}
                        disabled={submitting}
                        aria-pressed={isSelected}
                        className={`${styles.chipBtn} ${isSelected ? styles.chipBtnSelected : ''}`}
                      >
                        {topic}
                      </button>
                    );
                  })}
                </div>

                <div className={styles.expandActions}>
                  <span className={styles.expandCounter}>
                    {t('auth.register.step2.selectedN', { n: selected.size })}
                  </span>
                  <button
                    type="button"
                    onClick={handleAddInterests}
                    disabled={selected.size === 0 || submitting}
                    className={styles.expandAddButton}
                  >
                    {submitting
                      ? t('common.saving')
                      : t('interests.addN', { n: selected.size })}
                  </button>
                </div>

                {addError && (
                  <p className={styles.expandError} role="alert">{addError}</p>
                )}
                {justAddedCount !== null && !addError && (
                  <p className={styles.expandSuccess}>
                    {t('common.savedAck')}
                  </p>
                )}
                {justAddedSourcesCount !== null && justAddedSourcesCount > 0 && (
                  <p className={styles.expandSuccess}>
                    {t('interests.sourcesAddedN', { n: justAddedSourcesCount })}
                  </p>
                )}
              </>
            )}
          </section>

          {/* ── Пояснение к формуле ────────────────────────────── */}
          <section className={styles.section}>
            <div className={styles.sectionLabel}>{t('interests.explainerTitle')}</div>
            <div className={styles.explainer}>
              <p className={styles.explainerNote}>{t('interests.explainer.body')}</p>
            </div>
          </section>
        </>
      )}

      {/* Модалка предложения источников. Открывается после успешного
          POST /interests/explicit — pendingSuggestTopics.length > 0
          одновременно служит флагом open и payload'ом. */}
      <SuggestSourcesModal
        open={pendingSuggestTopics.length > 0}
        topics={pendingSuggestTopics}
        onClose={closeSuggestModal}
        onSuccess={handleSuggestSuccess}
      />
    </div>
  );
}
