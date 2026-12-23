import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../features/auth';
import { NotificationBell } from '../../features/notifications/NotificationBell';
import { ConfirmDialog } from '../components';
import { Icon } from '../components/Icon/Icon';
import { ConsoleIcons } from './ConsoleIcons';
import { ThemeSwitch } from './ThemeSwitch';
import { useConsoleHover } from './useConsoleHover';

export interface ConsoleNavItem {
  to: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  /** Số việc chờ; 0 hoặc bỏ trống thì không hiện. */
  count?: number;
  /** Chỉ khớp đúng đường dẫn, không khớp trang con. */
  exact?: boolean;
  /** Đường dẫn khác cũng mở trang này. */
  aliases?: string[];
}

export interface ConsoleNavGroup {
  label?: string;
  items: ConsoleNavItem[];
}

interface ConsoleShellProps {
  roleLabel: string;
  areaLabel: string;
  sidebarLabel: string;
  navGroups: ConsoleNavGroup[];
  logoutTitle: string;
  logoutMessage: string;
}

const PIN_KEY = 'og_console_sidebar_pinned';
const PIN_BY_DEFAULT_WIDTH = 1200;

function readPinned(): boolean {
  try {
    const stored = localStorage.getItem(PIN_KEY);
    if (stored !== null) return stored === '1';
  } catch {
    // Storage may be unavailable.
  }
  return window.innerWidth >= PIN_BY_DEFAULT_WIDTH;
}

const NARROW_WIDTH = 900;
const subscribeResize = (notify: () => void) => {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
};
const readNarrow = () => window.innerWidth <= NARROW_WIDTH;

function isActive(item: ConsoleNavItem, pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (path === item.to || item.aliases?.includes(path)) return true;
  return !item.exact && path.startsWith(`${item.to}/`);
}

export function ConsoleShell({
  roleLabel,
  areaLabel,
  sidebarLabel,
  navGroups,
  logoutTitle,
  logoutMessage,
}: ConsoleShellProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isHovered, onMouseEnter, onMouseLeave } = useConsoleHover();
  const [isFocused, setIsFocused] = useState(false);
  const [isPinned, setIsPinned] = useState(readPinned);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // Màn hẹp: thanh điều hướng mở đè lên nội dung, nên bỏ qua ghim và chỉ mở bằng nút menu.
  const isNarrow = useSyncExternalStore(subscribeResize, readNarrow);

  useEffect(() => {
    if (!isMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isMenuOpen]);

  const isExpanded = isNarrow ? isMenuOpen : isPinned || isHovered || isFocused;
  const displayName = user?.fullName || user?.email || roleLabel;
  const current = navGroups.flatMap((group) => group.items).find((item) => isActive(item, pathname));
  const pageLabel = current?.label ?? (pathname.endsWith('/notifications') ? 'Thông báo' : null);

  const togglePinned = () => {
    const next = !isPinned;
    setIsPinned(next);
    try {
      localStorage.setItem(PIN_KEY, next ? '1' : '0');
    } catch {
      // Storage may be unavailable.
    }
  };

  return (
    <div className="og-admin-shell">
      <aside
        className={`og-admin-sidebar ${isExpanded ? 'og-admin-sidebar--expanded' : 'og-admin-sidebar--collapsed'}`}
        aria-label={sidebarLabel}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onFocus={() => setIsFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setIsFocused(false);
        }}
      >
        <div className="og-admin-sidebar__brand">
          <span className="og-admin-sidebar__mark" aria-hidden="true">OG</span>
          <span className="og-admin-sidebar__brand-text">
            <strong>O.G Shop</strong>
            <small>{roleLabel}</small>
          </span>
          {isExpanded && !isNarrow && (
            <button
              type="button"
              className="og-admin-sidebar__icon-btn"
              onClick={togglePinned}
              aria-pressed={isPinned}
              aria-label={isPinned ? 'Bỏ ghim thanh điều hướng' : 'Ghim thanh điều hướng'}
              title={isPinned ? 'Bỏ ghim (tự thu gọn khi rê chuột ra)' : 'Ghim mở rộng cố định'}
            >
              <ConsoleIcons.Pin size={16} />
            </button>
          )}
        </div>

        <nav className="og-admin-sidebar__nav" aria-label={areaLabel}>
          {navGroups.map((group, index) => (
            <div className="og-admin-sidebar__group" key={group.label ?? index}>
              {group.label && <p className="og-admin-sidebar__group-label">{group.label}</p>}
              {group.items.map((item) => {
                const active = item === current;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    title={item.label}
                    onClick={() => setIsMenuOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={`og-admin-sidebar__item ${active ? 'og-admin-sidebar__item--active' : ''}`}
                  >
                    <item.icon size={18} />
                    <span className="og-admin-sidebar__label">{item.label}</span>
                    {Boolean(item.count) && (
                      <>
                        <span className="og-admin-sidebar__badge">{item.count}</span>
                        <span className="og-sr-only">việc chờ</span>
                      </>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="og-admin-sidebar__user" title={displayName}>
          <span className="og-admin-sidebar__avatar" aria-hidden="true">
            {user?.avatarUrl ? <img src={user.avatarUrl} alt="" /> : displayName.charAt(0).toUpperCase()}
          </span>
          {user && (
            <span className="og-admin-sidebar__user-text">
              <strong>{displayName}</strong>
              {user.fullName && user.email && <small>{user.email}</small>}
            </span>
          )}
          <button
            type="button"
            className="og-admin-sidebar__icon-btn og-admin-sidebar__logout-btn"
            onClick={() => setShowLogoutConfirm(true)}
            aria-label="Đăng xuất hệ thống"
            title="Đăng xuất hệ thống"
          >
            <ConsoleIcons.Logout size={18} />
          </button>
        </div>
      </aside>
      {isNarrow && isMenuOpen && (
        <div className="og-console-scrim" aria-hidden="true" onClick={() => setIsMenuOpen(false)} />
      )}

      <main className="og-admin-content">
        <div className="og-console-topbar">
          <div className="og-console-topbar__trail">
            {isNarrow && (
              <button
                type="button"
                className="og-admin-sidebar__icon-btn"
                aria-expanded={isMenuOpen}
                aria-label="Mở menu điều hướng"
                onClick={() => setIsMenuOpen(true)}
              >
                <Icon name="menu" size={18} />
              </button>
            )}
            <span className="og-console-topbar__area">{areaLabel}</span>
            {pageLabel && (
              <>
                <span className="og-console-topbar__area" aria-hidden="true"><ConsoleIcons.ChevronRight size={14} /></span>
                <span className="og-console-topbar__page">{pageLabel}</span>
              </>
            )}
          </div>
          <div className="og-console-utilities">
            <ThemeSwitch />
            <NotificationBell />
          </div>
        </div>
        <div className="og-console-page">
          <Outlet />
        </div>
      </main>

      <ConfirmDialog
        isOpen={showLogoutConfirm}
        title={logoutTitle}
        message={logoutMessage}
        confirmText="Đăng xuất"
        cancelText="Ở lại"
        variant="danger"
        onConfirm={async () => {
          setShowLogoutConfirm(false);
          await logout();
          navigate('/login');
        }}
        onCancel={() => setShowLogoutConfirm(false)}
      />
    </div>
  );
}
