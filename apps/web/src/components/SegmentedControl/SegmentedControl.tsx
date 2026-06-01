// =====================================================================
// SegmentedControl — пилл-переключатель из 2-4 опций.
//
// Используется в ProfilePage:
//   - Язык интерфейса (Русский / English)
//   - Тема оформления (Бумага / Чернила / Авто)
//   - Время чтения (утро / день / вечер)
//   - Окно пересчёта весов (7 / 30 / 90 дней)
//   - Канал доставки (email / в приложении / и там, и там)
//
// Дизайн: пилл-фон --bg-sunken, активный сегмент — приподнятая карточка
// с фоном --paper-1 и тенью; неактивные — прозрачные с серым текстом.
// Скруглённые края (--r-pill), внутренние сегменты — --r-md.
//
// Управляемый компонент — родитель держит value и обрабатывает onChange.
// Опции — массив { value, label, icon? }; icon — необязательный unicode-
// символ слева от метки.
// =====================================================================

import styles from './SegmentedControl.module.css';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Опциональная иконка (unicode-символ) — рендерится слева от метки. */
  icon?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentOption<T>[];
  /** Если true — переключатель в read-only состоянии, мягко затемнён. */
  disabled?: boolean;
  /** ARIA-метка для всей группы (как у radio-group). */
  ariaLabel?: string;
}

export default function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  disabled = false,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`${styles.group} ${disabled ? styles.groupDisabled : ''}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => !disabled && onChange(opt.value)}
            className={`${styles.segment} ${active ? styles.segmentActive : ''}`}
          >
            {opt.icon && <span className={styles.icon} aria-hidden>{opt.icon}</span>}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
