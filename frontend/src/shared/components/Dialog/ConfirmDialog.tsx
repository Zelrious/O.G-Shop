import React, { useRef, useId } from 'react';
import { Button } from '../Button/Button';
import { Icon } from '../Icon/Icon';
import { useDialogFocus } from './useDialogFocus';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string | React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'primary' | 'warning';
  isLoading?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmText = 'Xác nhận',
  cancelText = 'Hủy bỏ',
  variant = 'primary',
  isLoading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}) => {
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(dialog, { isOpen, busy: isLoading, onClose: onCancel, initialFocus: 'first' });

  if (!isOpen) return null;

  return (
    <div
      className="og-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={dialog}
      tabIndex={-1}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isLoading) onCancel();
      }}
    >
      <div className="og-modal-dialog">
        <div className="og-modal-dialog__header">
          <h3 id={titleId} className="og-modal-dialog__title">
            {variant === 'danger' && <><Icon name="alert" size={18} />{' '}</>}
            {title}
          </h3>
        </div>
        <div className="og-modal-dialog__body">
          {typeof message === 'string' ? <p style={{ margin: 0 }}>{message}</p> : message}
        </div>
        <div className="og-modal-dialog__footer">
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={isLoading}>
            {cancelText}
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            isLoading={isLoading}
            disabled={confirmDisabled}
          >
            {confirmText}
          </Button>
        </div>
      </div>
    </div>
  );
};
