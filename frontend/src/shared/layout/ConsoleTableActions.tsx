import { Button } from '../components/Button/Button';
import React, { useState, useRef, useEffect } from 'react';
import { ConsoleIcons } from './ConsoleIcons';

export interface ActionMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  variant?: 'normal' | 'danger';
  disabled?: boolean;
}

export interface TableActionDropdownProps {
  items: ActionMenuItem[];
  align?: 'right' | 'left';
  direction?: 'auto' | 'down' | 'up';
  ariaLabel?: string;
}

export const TableActionDropdown: React.FC<TableActionDropdownProps> = ({
  items,
  align = 'right',
  direction = 'auto',
  ariaLabel = 'Tùy chọn thao tác',
}) => {
  // Menu đặt theo màn hình (fixed) để khung cuộn ngang của bảng không cắt mất.
  const [position, setPosition] = useState<React.CSSProperties | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const isOpen = position !== null;

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (isOpen) {
      setPosition(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const upward = direction === 'up' || (direction === 'auto' && window.innerHeight - rect.bottom < 220 && rect.top > 200);
    setPosition({
      ...(upward ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      ...(align === 'right' ? { right: document.documentElement.clientWidth - rect.right } : { left: rect.left }),
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    const close = () => setPosition(null);
    const handleClickOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) close();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      close();
      containerRef.current?.querySelector('button')?.focus();
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="og-cx-menu">
      <button type="button" className="og-cx-menu__trigger" aria-label={ariaLabel} aria-haspopup="true" aria-expanded={isOpen} onClick={handleToggle}>
        <ConsoleIcons.MoreVertical size={16} />
      </button>
      {position && (
        <div role="menu" className="og-cx-menu__list" style={position} onClick={(e) => e.stopPropagation()}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.variant === 'danger' ? 'is-danger' : undefined}
              disabled={item.disabled}
              onClick={() => {
                setPosition(null);
                item.onClick();
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export interface BulkActionItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  variant?: 'primary' | 'danger' | 'warning' | 'default';
  disabled?: boolean;
}

export interface BulkActionBarProps {
  selectedCount: number;
  totalCount?: number;
  onClearSelection: () => void;
  actions: BulkActionItem[];
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  selectedCount,
  onClearSelection,
  actions,
}) => {
  if (selectedCount === 0) return null;

  return (
    <div className="og-bulk-bar">
      <div>
        <span>Đã chọn <strong>{selectedCount}</strong></span>
        <button type="button" onClick={onClearSelection}>Bỏ chọn tất cả</button>
      </div>
      <div>
        {actions.map((action) => (
          <Button
            key={action.label}
            type="button"
            size="sm"
            disabled={action.disabled}
            onClick={action.onClick}
            variant={action.variant === 'primary' ? 'primary' : action.variant === 'danger' ? 'danger-outline' : 'secondary'}
          >
            {action.icon}
            {action.label}
          </Button>
        ))}
      </div>
    </div>
  );
};

export interface TableCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  ariaLabel?: string;
}

export const TableCheckbox: React.FC<TableCheckboxProps> = ({
  checked,
  indeterminate,
  onChange,
  ariaLabel = 'Chọn hàng',
}) => {
  const checkboxRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = Boolean(indeterminate && !checked);
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={checkboxRef}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={ariaLabel}
      style={{
        width: '16px',
        height: '16px',
        cursor: 'pointer',
        accentColor: 'var(--og-color-primary-fill)',
      }}
    />
  );
};
