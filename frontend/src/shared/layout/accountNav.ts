import type { UserRole } from '../../features/auth/types';
import type { SideNavItem } from './SideShell';

const at = (path: string) => (current: string) => current === path || current.startsWith(`${path}/`);
const tab = (name: string | null) => (path: string, search: string) => path === '/profile' && new URLSearchParams(search).get('tab') === name;

/** Các mục của khu tài khoản, dùng cho menu bên trên máy tính và trang Tài khoản trên điện thoại. */
const ACCOUNT_ITEMS: (SideNavItem & { customerOnly?: boolean })[] = [
  { to: '/orders', label: 'Đơn mua', icon: 'package', isActive: at('/orders'), customerOnly: true },
  { to: '/vouchers', label: 'Voucher và xu', icon: 'tag', isActive: at('/vouchers'), customerOnly: true },
  { to: '/notifications', label: 'Thông báo', icon: 'bell', isActive: at('/notifications') },
  { to: '/profile', label: 'Hồ sơ', icon: 'user', isActive: tab(null) },
  { to: '/profile?tab=addresses', label: 'Sổ địa chỉ', icon: 'pin', isActive: tab('addresses'), customerOnly: true },
  { to: '/profile?tab=security', label: 'Bảo mật', icon: 'lock', isActive: tab('security') },
  { to: '/profile?tab=seller', label: 'Danh tính và ngân hàng', icon: 'shield', isActive: tab('seller'), customerOnly: true },
  { to: '/account/status', label: 'Điểm uy tín', icon: 'star', isActive: at('/account/status'), customerOnly: true },
  { to: '/system-complaints', label: 'Khiếu nại hệ thống', icon: 'flag', isActive: at('/system-complaints'), customerOnly: true },
];

export const isCustomer = (roles: UserRole[]) => roles.includes('BUYER') || roles.includes('SELLER');
/** KTV và Admin chỉ thấy những mục họ mở được. */
export const accountItems = (roles: UserRole[]): SideNavItem[] => ACCOUNT_ITEMS.filter((item) => !item.customerOnly || isCustomer(roles));
