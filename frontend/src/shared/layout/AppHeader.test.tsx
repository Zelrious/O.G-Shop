import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppHeader } from './AppHeader';
import * as authHook from '../../features/auth';
import { marketplaceApi } from '../../features/marketplace';

vi.mock('../../features/auth', () => ({ useAuth: vi.fn() }));

const logout = vi.fn();
const signIn = (over: Record<string, unknown> = {}) => vi.mocked(authHook.useAuth).mockReturnValue({
  user: { userId: 1, fullName: 'Huỳnh Văn A', email: 'huynh@example.com', roles: ['BUYER'], ...over },
  isAuthenticated: true,
  logout,
} as unknown as ReturnType<typeof authHook.useAuth>);

function Here() {
  const { pathname, search } = useLocation();
  return <output data-testid="here">{pathname + search}</output>;
}
const show = (path = '/') => render(<MemoryRouter initialEntries={[path]}><AppHeader /><Here /></MemoryRouter>);

describe('AppHeader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authHook.useAuth).mockReturnValue({ user: null, isAuthenticated: false, logout } as unknown as ReturnType<typeof authHook.useAuth>);
    vi.spyOn(marketplaceApi, 'getCategories').mockResolvedValue([
      { categoryId: 1, categoryName: 'Điện tử', slug: 'dien-tu', description: '', displayOrder: 1 },
    ]);
  });

  it('cho khách về trang chủ, đăng nhập và đăng ký', async () => {
    show();
    expect(screen.getByRole('link', { name: 'O.G Shop, về trang chủ' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Đăng ký' })).toHaveAttribute('href', '/register');
    expect(screen.queryByRole('button', { name: /^Tài khoản/ })).not.toBeInTheDocument();
    await waitFor(() => expect(marketplaceApi.getCategories).toHaveBeenCalled());
  });

  it('tìm món theo từ khóa và giữ từ khóa đang lọc trong ô tìm', () => {
    show('/marketplace?query=loa');
    const box = screen.getByRole('searchbox', { name: 'Tìm món đồ' });
    expect(box).toHaveValue('loa');
    fireEvent.change(box, { target: { value: '  máy ảnh ' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(screen.getByTestId('here')).toHaveTextContent(`/marketplace?query=${encodeURIComponent('máy ảnh')}`);
  });

  it('mở danh mục lấy từ máy chủ và đóng bằng phím Escape', async () => {
    show();
    const trigger = screen.getByRole('button', { name: 'Danh mục' });
    fireEvent.click(trigger);
    expect(await screen.findByRole('menuitem', { name: 'Điện tử' })).toHaveAttribute('href', '/marketplace?categoryId=1');
    expect(screen.getByRole('menuitem', { name: 'Tất cả món đồ' })).toHaveAttribute('href', '/marketplace');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('mở menu tài khoản và hỏi lại trước khi đăng xuất', async () => {
    signIn();
    show();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tài khoản: Huỳnh Văn A' }));
    const menu = within(screen.getByRole('menu'));
    expect(menu.getByText('huynh@example.com')).toBeInTheDocument();
    expect(menu.getByRole('menuitem', { name: 'Hồ sơ và địa chỉ' })).toHaveAttribute('href', '/profile');
    expect(menu.getByRole('menuitem', { name: 'Đơn mua' })).toHaveAttribute('href', '/orders');
    expect(menu.getByRole('menuitem', { name: 'Mở bán hàng' })).toHaveAttribute('href', '/seller-verification');
    fireEvent.click(menu.getByRole('menuitem', { name: 'Đăng xuất' }));
    expect(logout).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đăng xuất' }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it('đưa người bán vào kênh người bán', () => {
    signIn({ roles: ['BUYER', 'SELLER'] });
    show();
    fireEvent.click(screen.getByRole('button', { name: /^Tài khoản/ }));
    expect(screen.getByRole('menuitem', { name: 'Kênh người bán' })).toHaveAttribute('href', '/seller');
  });

  it('dùng chữ cái đầu của tên khi ảnh đại diện lỗi', () => {
    signIn({ fullName: 'Trần Thị B', avatarUrl: 'https://res.cloudinary.com/demo/image/upload/v1/avatar.jpg' });
    show();
    const avatar = screen.getByRole('img', { name: 'Trần Thị B' });
    fireEvent.error(avatar);
    expect(screen.queryByRole('img', { name: 'Trần Thị B' })).not.toBeInTheDocument();
    expect(screen.getByText('T')).toBeVisible();
  });
});
