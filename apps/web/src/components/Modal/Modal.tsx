// =====================================================================
// Modal — общая обёртка для модальных окон.
//
// Затемнённый оверлей на rgba(26, 24, 20, 0.4), карточка по центру с
// бумажной поверхностью, escape-ловушка и клик-наружу для закрытия.
//
// Зачем выделена отдельно: спецификация продукта обещает минимум три
// модалки (выход из аккаунта, смена пароля, опасные подтверждения вроде
// «архивировать все закладки»). Чтобы оверлей и поведение «esc/клик-вне»
// не дублировались в каждом месте — общий компонент с одной точкой правки.
//
// API:
//   <Modal open={...} onClose={...}>
//     <div>...содержимое...</div>
//   </Modal>
//
// Контент обязан сам управлять своей шириной и паддингами — Modal только
// центрирует и отвечает за фон/появление.
// =====================================================================

import { useEffect, type ReactNode } from 'react';
import styles from './Modal.module.css';

export interface ModalProps {
  /** Открыта ли модалка. Если false — DOM-узлы не рендерим вовсе. */
  open: boolean;
  /** Колбек закрытия — вызывается на ESC и клике по фону. */
  onClose: () => void;
  /** Содержимое модалки. */
  children: ReactNode;
  /**
   * ARIA-метка для всего диалога. Лучше всего — имя действия из заголовка
   * («Выйти из ForU?»), чтобы скринридер озвучивал контекст.
   */
  ariaLabel?: string;
}

export default function Modal({ open, onClose, children, ariaLabel }: ModalProps) {
  // ESC закрывает модалку. Слушатель навешиваем на window, а не на оверлей,
  // чтобы он работал даже когда фокус внутри input'а (иначе input
  // «съедает» событие). Снимаем при размонтировании или закрытии.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Пока модалка открыта — блокируем скролл body. Иначе можно
  // прокрутить фон под оверлеем, что выглядит сломанным.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={onClose}
    >
      {/* Карточка — останавливаем клик, чтобы он не закрыл модалку
          (бэкграунд закрывает, но контент — нет). */}
      <div
        className={styles.card}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
