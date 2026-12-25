import React from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth';
import { AccountAccessBanner } from '../../features/account-management/AccountAccessBanner';
import { Icon } from '../components/Icon/Icon';
import { AppFooter } from './AppFooter';
import { AppHeader } from './AppHeader';
import { MobileBottomNavigation } from './MobileBottomNavigation';
import { SideShell, type SideNavItem } from './SideShell';
import { useSellPath } from './useSellPath';
import { useUserTheme } from './useUserTheme';

const isReturns = (path: string, search: string) => path === '/seller/orders' && new URLSearchParams(search).get('tab') === 'DISPUTED';

const ITEMS: SideNavItem[] = [
  { to: '/seller', label: 'Tổng quan', icon: 'home', isActive: (path) => path === '/seller' || path === '/seller/dashboard' },
  { to: '/seller/products', label: 'Tin đăng', icon: 'tag', isActive: (path) => path.startsWith('/seller/products') || path.startsWith('/seller/listings') },
  { to: '/seller/orders', label: 'Đơn bán', icon: 'package', isActive: (path, search) => path.startsWith('/seller/orders') && !isReturns(path, search) },
  { to: '/seller/orders?tab=DISPUTED', label: 'Hàng trả', icon: 'refresh', isActive: isReturns },
  { to: '/seller/settings', label: 'Cửa hàng', icon: 'store', isActive: (path) => path === '/seller/settings' },
  { to: '/seller/verification', label: 'Xác minh', icon: 'shield', isActive: (path) => path === '/seller/verification' || path === '/seller/ekyc' },
  { to: '/seller/blocked', label: 'Danh sách chặn', icon: 'ban', isActive: (path) => path === '/seller/blocked' },
];

/** Trang soạn tin dùng cả bề ngang, không có menu bên. */
const isListingForm = (path: string) => /^\/seller\/(products|listings)\/(new|[^/]+\/edit)$/.test(path);

export const SellerLayoutShell: React.FC = () => {
  useUserTheme();
  const { user, isAuthenticated, isLoading } = useAuth();
  const { pathname } = useLocation();
  const sellTo = useSellPath();

  if (!isLoading && isAuthenticated && user) {
    if (user.roles.includes('ADMIN')) return <Navigate to="/admin" replace />;
    if (user.roles.includes('KTV')) return <Navigate to="/ktv" replace />;
  }

  return (
    <div className="og-app-shell-root">
      <AppHeader />
      <AccountAccessBanner />
      <main className="og-main-viewport">
        {isListingForm(pathname) ? <div className="og-store"><Outlet /></div> : (
          <SideShell
            label="Kênh người bán"
            name={user?.fullName ?? 'Cửa hàng của bạn'}
            avatarUrl={user?.avatarUrl}
            note={user && <Link to={`/sellers/${user.userId}`}>Xem trang cửa hàng</Link>}
            items={ITEMS}
            footer={<Link className="og-button og-button--primary" to={sellTo}><Icon name="plus" size={18} />Đăng bán</Link>}
            mobileTabs
          >
            <Outlet />
          </SideShell>
        )}
      </main>
      <AppFooter />
      <MobileBottomNavigation />
    </div>
  );
};
