import { useId, useRef, type ReactNode } from 'react';
import { Icon } from '../Icon/Icon';
import { useDialogFocus } from './useDialogFocus';

interface ModalProps {
  title: string;
  /** Tên đọc của nút đóng. */
  closeLabel?: string;
  busy?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

/** Hộp thoại có nội dung tùy ý (form, danh sách). Hộp thoại chỉ hỏi xác nhận thì dùng ConfirmDialog. */
export function Modal({ title, closeLabel = 'Đóng', busy = false, onClose, footer, children }: ModalProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(dialog, { isOpen: true, busy, onClose, initialFocus: 'dialog' });

  return (
    <div
      className="og-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={dialog}
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="og-modal-dialog og-modal-dialog--wide">
        <div className="og-modal-dialog__header og-modal-dialog__header--closable">
          <h2 id={titleId} className="og-modal-dialog__title">{title}</h2>
          <button type="button" className="og-modal-dialog__close" aria-label={closeLabel} disabled={busy} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="og-modal-dialog__body">{children}</div>
        {footer && <div className="og-modal-dialog__footer">{footer}</div>}
      </div>
    </div>
  );
}
