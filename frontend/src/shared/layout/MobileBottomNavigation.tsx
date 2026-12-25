import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../features/auth';
import { Icon } from '../components/Icon/Icon';
import { useSellPath } from './useSellPath';

function Tab({ to, end, children }: { to: string; end?: boolean; children: ReactNode }) {
  return <NavLink to={to} end={end} className={({ isActive }) => `og-tabbar__item${isActive ? ' og-tabbar__item--active' : ''}`}>{children}</NavLink>;
}

export function MobileBottomNavigation() {
  const { isAuthenticated } = useAuth();
  const sellTo = useSellPath();
  return (
    <nav className="og-tabbar" aria-label="Điều hướng chính di động">
      <Tab to="/" end><Icon name="home" size={22} />Trang chủ</Tab>
      <Tab to="/marketplace"><Icon name="search" size={22} />Mua sắm</Tab>
      <Tab to={sellTo}><span className="og-tabbar__sell"><Icon name="plus" size={22} /></span>Đăng bán</Tab>
      <Tab to="/orders"><Icon name="package" size={22} />Đơn mua</Tab>
      <Tab to={isAuthenticated ? '/account' : '/login'}><Icon name="user" size={22} />Tài khoản</Tab>
    </nav>
  );
}
