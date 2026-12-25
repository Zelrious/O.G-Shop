import type { SideNavItem } from './SideShell';

const at = (path: string) => (current: string) => current === path || current.startsWith(`${path}/`);
const tab = (name: string | null) => (path: string, search: string) => path === '/profile' && new URLSearchParams(search).get('tab') === name;

/** Các mục của khu tài khoản, dùng cho menu bên trên máy tính và trang Tài khoản trên điện thoại. */
export const ACCOUNT_ITEMS: SideNavItem[] = [
  { to: '/orders', label: 'Đơn mua', icon: 'package', isActive: at('/orders') },
  { to: '/vouchers', label: 'Voucher và xu', icon: 'tag', isActive: at('/vouchers') },
  { to: '/notifications', label: 'Thông báo', icon: 'bell', isActive: at('/notifications') },
  { to: '/profile', label: 'Hồ sơ', icon: 'user', isActive: tab(null) },
  { to: '/profile?tab=addresses', label: 'Sổ địa chỉ', icon: 'pin', isActive: tab('addresses') },
  { to: '/profile?tab=security', label: 'Bảo mật', icon: 'lock', isActive: tab('security') },
  { to: '/profile?tab=seller', label: 'Danh tính và ngân hàng', icon: 'shield', isActive: tab('seller') },
  { to: '/account/status', label: 'Điểm uy tín', icon: 'star', isActive: at('/account/status') },
  { to: '/system-complaints', label: 'Khiếu nại hệ thống', icon: 'flag', isActive: at('/system-complaints') },
];
