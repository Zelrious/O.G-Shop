import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminLayoutShell } from './AdminLayoutShell';
import { KtvLayoutShell } from './KtvLayoutShell';

vi.mock('../../features/auth', () => ({ useAuth: () => ({ user: { roles: ['KTV'], fullName: 'UI test' }, logout: vi.fn() }) }));
vi.mock('../../features/notifications/NotificationBell', () => ({ NotificationBell: () => <button>Thông báo</button> }));
vi.mock('../../features/notifications/notificationApi', () => ({ notificationApi: { list: () => Promise.reject(new Error('offline')) } }));
vi.mock('./useKtvQueueCounts', () => ({ useKtvQueueCounts: () => ({ chatReports: 0, complaints: 0, kyc: 0, disputes: 0 }) }));

const renderAt = (path: string, Shell: typeof KtvLayoutShell) =>
  render(<MemoryRouter initialEntries={[path]}><Shell /></MemoryRouter>);

describe('Console navigation', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it.each([
    ['/ktv', KtvLayoutShell, 'Việc cần làm'],
    ['/ktv/moderation', KtvLayoutShell, 'Kiểm duyệt tin đăng'],
    ['/moderation', KtvLayoutShell, 'Kiểm duyệt tin đăng'],
    ['/ktv/escrow/orders/12', KtvLayoutShell, 'Dòng tiền Escrow'],
    ['/ktv/complaints/8', KtvLayoutShell, 'Khiếu nại hệ thống'],
    ['/admin/dashboard', AdminLayoutShell, 'Tổng quan'],
    ['/admin/vouchers', AdminLayoutShell, 'Voucher hệ thống'],
  ])('marks exactly one current page at %s', (path, Shell, label) => {
    const { container } = renderAt(path, Shell);
    const current = container.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent(label);
    expect(container.querySelector('.og-console-topbar__page')).toHaveTextContent(label);
  });

  it('names the notifications page, which has no menu entry', () => {
    const { container } = renderAt('/ktv/notifications', KtvLayoutShell);
    expect(container.querySelector('[aria-current="page"]')).toBeNull();
    expect(container.querySelector('.og-console-topbar__page')).toHaveTextContent('Thông báo');
  });

  it('remembers the pinned sidebar between visits', () => {
    const first = renderAt('/ktv', KtvLayoutShell);
    fireEvent.mouseEnter(first.container.querySelector('aside')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ghim thanh điều hướng' }));
    first.unmount();
    const second = renderAt('/admin', AdminLayoutShell);
    expect(second.container.querySelector('aside')).toHaveClass('og-admin-sidebar--expanded');
  });

  it('opens the menu from the top bar on narrow screens and closes it after navigation', () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      const { container } = renderAt('/ktv', KtvLayoutShell);
      const sidebar = container.querySelector('aside')!;
      expect(sidebar).toHaveClass('og-admin-sidebar--collapsed');
      fireEvent.click(screen.getByRole('button', { name: 'Mở menu điều hướng' }));
      expect(sidebar).toHaveClass('og-admin-sidebar--expanded');
      fireEvent.click(screen.getByRole('link', { name: 'Dòng tiền Escrow' }));
      expect(sidebar).toHaveClass('og-admin-sidebar--collapsed');
    } finally {
      window.innerWidth = width;
    }
  });
});
