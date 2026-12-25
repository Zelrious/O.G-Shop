import { useEffect, useId, useRef, useState } from 'react';
import { Icon, type IconName } from '../../shared/components/Icon/Icon';

export interface ThreadAction { label: string; icon: IconName; onSelect: () => void }

export function ThreadMenu({ label, actions }: { label: string; actions: ThreadAction[] }) {
  const [open, setOpen] = useState(false), id = useId();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.scrollIntoView?.({ block: 'nearest' });
    panel.current?.querySelector('button')?.focus({ preventScroll: true });
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); };
  }, [open]);
  return <div className="og-chat-thread-menu" ref={root} onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <button ref={trigger} type="button" className="og-chat-icon-button" aria-label={label} title="Tùy chọn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}><Icon name="moreHorizontal" size={18} /></button>
    {open && <div id={id} ref={panel} className="og-chat-thread-menu-panel">{actions.map(action => <button key={action.label} type="button" onClick={() => { trigger.current?.focus(); setOpen(false); action.onSelect(); }}><Icon name={action.icon} size={16} />{action.label}</button>)}</div>}
  </div>;
}
