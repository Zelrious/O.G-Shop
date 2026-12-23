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
  const [isOpen, setIsOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isOpen && containerRef.current) {
      if (direction === 'up') {
        setOpenUpward(true);
      } else if (direction === 'down') {
        setOpenUpward(false);
      } else {
        const rect = containerRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        setOpenUpward(spaceBelow < 220 && rect.top > 200);
      }
    }
    setIsOpen((prev) => !prev);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="true"
        aria-expanded={isOpen}
        onClick={handleToggle}
        style={{
          width: '32px',
          height: '32px',
          borderRadius: '6px',
          border: '1px solid var(--og-color-border-strong)',
          background: isOpen ? 'var(--og-color-surface-subtle)' : 'var(--og-color-surface)',
          color: 'var(--og-color-text-secondary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          transition: 'all 0.15s ease',
          padding: 0,
        }}
        onMouseEnter={(e) => {
          if (!isOpen) e.currentTarget.style.background = 'var(--og-color-surface-hover)';
        }}
        onMouseLeave={(e) => {
          if (!isOpen) e.currentTarget.style.background = 'var(--og-color-surface)';
        }}
      >
        <ConsoleIcons.MoreVertical size={16} />
      </button>

      {isOpen && (
        <div
          role="menu"
          style={{
            position: 'absolute',
            ...(openUpward
              ? { bottom: 'calc(100% + 4px)' }
              : { top: 'calc(100% + 4px)' }),
            [align === 'right' ? 'right' : 'left']: 0,
            zIndex: 100,
            minWidth: '180px',
            background: 'var(--og-color-surface)',
            border: '1px solid var(--og-color-border)',
            borderRadius: '8px',
            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
            padding: '6px',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((item, idx) => (
            <button
              key={idx}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setIsOpen(false);
                item.onClick();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-start',
                width: '100%',
                padding: '8px 12px',
                borderRadius: '6px',
                border: item.variant === 'danger' ? '1px solid var(--og-color-danger-border, rgba(239, 68, 68, 0.25))' : '1px solid transparent',
                background: item.variant === 'danger' ? 'var(--og-color-danger-subtle, rgba(239, 68, 68, 0.05))' : 'transparent',
                color: item.variant === 'danger' ? 'var(--og-color-danger, #ef4444)' : 'var(--og-color-text-primary, #1f2937)',
                fontSize: '13px',
                fontWeight: 500,
                cursor: item.disabled ? 'not-allowed' : 'pointer',
                opacity: item.disabled ? 0.5 : 1,
                textAlign: 'left',
                gap: '10px',
                transition: 'all 0.15s ease',
                boxSizing: 'border-box',
              }}
              onMouseEnter={(e) => {
                if (!item.disabled) {
                  e.currentTarget.style.background =
                    item.variant === 'danger'
                      ? 'var(--og-color-danger-subtle-hover, rgba(239, 68, 68, 0.12))'
                      : 'var(--og-color-surface-hover, rgba(0, 0, 0, 0.05))';
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background =
                  item.variant === 'danger'
                    ? 'var(--og-color-danger-subtle, rgba(239, 68, 68, 0.05))'
                    : 'transparent';
              }}
            >
              {item.icon && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    width: '18px',
                    color: item.variant === 'danger' ? 'var(--og-color-danger, #ef4444)' : 'var(--og-color-text-secondary, #6b7280)',
                  }}
                >
                  {item.icon}
                </span>
              )}
              <span style={{ textAlign: 'left', flex: 1, whiteSpace: 'nowrap' }}>{item.label}</span>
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
