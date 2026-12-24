import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { KtvLayoutShell } from './KtvLayoutShell';
import * as authHook from '../../features/auth';
import { chatModerationApi } from '../../features/chat-moderation/chatModerationApi';
import { disputeApi } from '../../features/disputes/disputeApi';
import { returnCaseApi, type ReturnCaseDetail } from '../../features/disputes/returnCaseApi';
import { ekycKtvApi } from '../../features/verification';

vi.mock('../../features/auth', () => ({
  useAuth: vi.fn(),
}));

const stubCase = (caseId: number, state: string): ReturnCaseDetail =>
  ({ caseId, state } as unknown as ReturnCaseDetail);

describe('KtvLayoutShell Component', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders KTV header, navigation links, and real API queue badges without mock store', async () => {
    vi.spyOn(chatModerationApi, 'getStats').mockResolvedValue({ pendingCount: 5 });
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue({
      items: [],
      page: 0,
      size: 1,
      totalElements: 3,
      totalPages: 3,
    });
    vi.spyOn(disputeApi, 'getDisputes').mockResolvedValue({
      items: [],
      page: 0,
      size: 1,
      total: 2,
    });
    vi.spyOn(returnCaseApi, 'getKtvWorkQueue').mockImplementation(async (scope, round) => {
      if (scope === 'AVAILABLE' && round === 1) return [stubCase(10, 'OPEN'), stubCase(11, 'OPEN')];
      if (scope === 'MY_CASES' && round === 1) return [stubCase(11, 'REVIEWING')];
      return [];
    });
    vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockResolvedValue([
      stubCase(21, 'OPEN'),
      stubCase(22, 'REVIEWING'),
      stubCase(23, 'CLOSED'),
    ]);

    (authHook.useAuth as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: {
        userId: 10,
        fullName: 'Nguyễn Văn KTV',
        email: 'ktv@ogshop.vn',
        roles: ['KTV'],
      },
      isAuthenticated: true,
      logout: vi.fn(),
    });

    render(
      <MemoryRouter>
        <KtvLayoutShell />
      </MemoryRouter>
    );

    // Verify Brand & user
    expect(screen.getByText('Kỹ thuật viên')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Văn KTV')).toBeInTheDocument();

    // Verify KTV Navigation Links (NO AD-XX codes)
    expect(screen.getByRole('link', { name: /Kiểm duyệt tin đăng/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Dòng tiền Escrow/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Quản lý người dùng/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tranh chấp & trả hàng/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Duyệt eKYC người bán/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Khiếu nại hệ thống/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tặng & Thu hồi Voucher/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Kiểm duyệt tin nhắn/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Thưởng KPI người bán/i })).toBeInTheDocument();

    // Verify real API counts (legacy 2 + unique UC83 2 = 4; eKYC 3; open complaints 2; chat reports 5)
    await waitFor(() => {
      expect(within(screen.getByRole('link', { name: /Tranh chấp & trả hàng/i })).getByText('4')).toBeInTheDocument();
      expect(within(screen.getByRole('link', { name: /Duyệt eKYC người bán/i })).getByText('3')).toBeInTheDocument();
      expect(within(screen.getByRole('link', { name: /Khiếu nại hệ thống/i })).getByText('2')).toBeInTheDocument();
      expect(within(screen.getByRole('link', { name: /Kiểm duyệt tin nhắn/i })).getByText('5')).toBeInTheDocument();
    });

    // Verify NO "Về sàn mua sắm" link exists
    expect(screen.queryByText(/Về sàn mua sắm/i)).toBeNull();

    // Verify Logout button exists
    expect(screen.getByRole('button', { name: /Đăng xuất hệ thống/i })).toBeInTheDocument();
  });

  it('keeps badges at zero instead of showing mock store counts when APIs fail', async () => {
    vi.spyOn(chatModerationApi, 'getStats').mockRejectedValue(new Error('offline'));
    vi.spyOn(ekycKtvApi, 'getQueue').mockRejectedValue(new Error('offline'));
    vi.spyOn(disputeApi, 'getDisputes').mockRejectedValue(new Error('offline'));
    vi.spyOn(returnCaseApi, 'getKtvWorkQueue').mockRejectedValue(new Error('offline'));
    vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockRejectedValue(new Error('offline'));

    (authHook.useAuth as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: {
        userId: 10,
        fullName: 'Nguyễn Văn KTV',
        email: 'ktv@ogshop.vn',
        roles: ['KTV'],
      },
      isAuthenticated: true,
      logout: vi.fn(),
    });

    const { container } = render(
      <MemoryRouter>
        <KtvLayoutShell />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(container.querySelectorAll('.og-admin-sidebar__badge').length).toBe(0);
    });
  });

  it('shows an Admin only the pages the server lets them read', () => {
    vi.spyOn(disputeApi, 'getDisputes').mockResolvedValue({ items: [], page: 0, size: 1, total: 0 });
    (authHook.useAuth as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: { userId: 1, fullName: 'Admin', email: 'admin@ogshop.vn', roles: ['ADMIN'] },
      isAuthenticated: true,
      logout: vi.fn(),
    });
    render(<MemoryRouter><KtvLayoutShell /></MemoryRouter>);
    const links = within(screen.getByRole('navigation')).getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(links).toEqual(['/ktv/moderation', '/ktv/disputes', '/ktv/seller-kpi']);
  });
});
