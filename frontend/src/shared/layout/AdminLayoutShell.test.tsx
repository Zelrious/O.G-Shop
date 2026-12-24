import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminLayoutShell } from './AdminLayoutShell';
import * as authHook from '../../features/auth';
import { notificationApi } from '../../features/notifications/notificationApi';

vi.mock('../../features/auth', () => ({
  useAuth: vi.fn(),
}));

describe('AdminLayoutShell Component', () => {
  it('renders Admin header, role badge, navigation links without emojis or AD codes, and logout button', () => {
    vi.spyOn(notificationApi, 'list').mockResolvedValue({
      items: [],
      page: 0,
      size: 1,
      totalElements: 0,
      unreadCount: 2,
    });
    (authHook.useAuth as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: {
        userId: 1,
        fullName: 'Admin Tổng Quản',
        email: 'admin@ogshop.vn',
        roles: ['ADMIN'],
      },
      isAuthenticated: true,
      logout: vi.fn(),
    });

    render(
      <MemoryRouter>
        <AdminLayoutShell />
      </MemoryRouter>
    );

    // Verify Brand & user
    expect(screen.getByText('Quản trị viên')).toBeInTheDocument();
    expect(screen.getByText('Admin Tổng Quản')).toBeInTheDocument();

    // Verify all Admin Navigation Links (NO AD-XX codes)
    expect(screen.getByRole('link', { name: /^Tổng quan$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tài khoản KTV/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Cảnh báo khẩn/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Nhật ký hoạt động/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Phí hệ thống/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Voucher hệ thống/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Thông báo diện rộng/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Hồ sơ leo thang SLA/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Thưởng KPI người bán/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Sự cố vận đơn GHN/i })).toHaveAttribute('href', '/admin/fulfillment-incidents');

    // Verify NO "Về sàn mua sắm" link exists
    expect(screen.queryByText(/Về sàn mua sắm/i)).toBeNull();

    // Verify Logout button exists
    expect(screen.getByRole('button', { name: /Đăng xuất hệ thống/i })).toBeInTheDocument();
  });
});
