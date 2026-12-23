import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not(:disabled), textarea:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]';

/** Giữ focus trong hộp thoại, đóng bằng Escape, khóa cuộn nền và trả focus về chỗ cũ khi đóng. */
export function useDialogFocus(
  dialog: RefObject<HTMLElement | null>,
  { isOpen, busy, onClose, initialFocus }: { isOpen: boolean; busy: boolean; onClose: () => void; initialFocus: 'first' | 'dialog' }
) {
  const close = useRef(onClose);
  const locked = useRef(busy);
  useLayoutEffect(() => {
    close.current = onClose;
    locked.current = busy;
  }, [onClose, busy]);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    const focusable = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !locked.current) close.current();
      if (event.key !== 'Tab') return;
      const items = focusable();
      const first = items[0];
      const last = items.at(-1);
      const active = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
        dialog.current?.focus();
      } else if (event.shiftKey && (active === first || active === dialog.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || active === dialog.current)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    ((initialFocus === 'first' ? focusable()[0] : null) ?? dialog.current)?.focus();
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', handleKeyDown);
      previous?.focus();
    };
  }, [dialog, isOpen, initialFocus]);
}
