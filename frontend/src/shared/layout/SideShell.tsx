import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Icon, type IconName } from '../components/Icon/Icon';
import './side-shell.css';
import '../../pages/storefront.css';

export interface SideNavItem { to: string; label: string; icon: IconName; isActive: (path: string, search: string) => boolean }

interface SideShellProps {
  label: string;
  name: string;
  note?: ReactNode;
  avatarUrl?: string | null;
  items: SideNavItem[];
  footer?: ReactNode;
  /** Trên di động: hiện menu thành thanh thẻ cuộn ngang (khu người bán) hoặc ẩn hẳn (khu tài khoản). */
  mobileTabs?: boolean;
  /** Trang mục lục trên di động; các trang con có nút quay về đó. */
  mobileHome?: string;
  children: ReactNode;
}

/** Khung hai cột của khu tài khoản và khu người bán: menu bên trái, nội dung bên phải. */
export function SideShell({ label, name, note, avatarUrl, items, footer, mobileTabs = false, mobileHome, children }: SideShellProps) {
  const { pathname, search } = useLocation();
  return (
    <div className="og-side">
      <aside className={`og-side__aside${mobileTabs ? ' og-side__aside--tabs' : ''}`}>
        <div className="og-side__who">
          {avatarUrl ? <img className="og-side__avatar" src={avatarUrl} alt="" /> : <span className="og-side__avatar" aria-hidden="true">{initials(name)}</span>}
          <div><strong>{name}</strong>{note && <small>{note}</small>}</div>
        </div>
        <nav className="og-side__nav" aria-label={label}>
          {items.map((item) => {
            const active = item.isActive(pathname, search);
            return (
              <Link key={item.to} to={item.to} aria-current={active ? 'page' : undefined} className="og-side__item">
                <Icon name={item.icon} size={18} />{item.label}
              </Link>
            );
          })}
        </nav>
        {footer && <div className="og-side__footer">{footer}</div>}
      </aside>
      <div className="og-side__main">
        {mobileHome && pathname !== mobileHome && <Link className="og-back og-side__home" to={mobileHome}><Icon name="back" size={18} />{label}</Link>}
        {children}
      </div>
    </div>
  );
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[words.length - 2][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 1)).toUpperCase();
}
