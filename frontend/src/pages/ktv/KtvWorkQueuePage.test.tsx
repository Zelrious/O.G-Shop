import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatModerationApi, type ReportSummary } from '../../features/chat-moderation/chatModerationApi';
import { disputeApi } from '../../features/disputes/disputeApi';
import type { DisputeSummary } from '../../features/disputes/types';
import { returnCaseApi } from '../../features/disputes/returnCaseApi';
import { listingApi, type ModerationProduct } from '../../features/listing';
import { ekycKtvApi } from '../../features/verification';
import { KtvWorkQueuePage } from './KtvWorkQueuePage';

const auth = vi.hoisted(() => ({ roles: ['KTV'] }));
vi.mock('../../features/auth', async (original) => ({
  ...(await original<typeof import('../../features/auth')>()),
  useAuth: () => ({ user: { roles: auth.roles } }),
}));

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const dispute = (disputeId: number, hours: number): DisputeSummary => ({
  disputeId, orderId: disputeId, orderCode: `ORD-${disputeId}`, productTitle: `Tranh chấp ${disputeId}`, disputeAmount: 1,
  reason: '', status: 'WAITING_KTV_REVIEW', createdAt: ago(hours), buyerName: 'Người mua', sellerName: 'Người bán',
});
const rows = async () => within(await screen.findByRole('table', { name: 'Hàng đợi ưu tiên' })).getAllByRole('row').slice(1);

describe('KtvWorkQueuePage', () => {
  beforeEach(() => {
    auth.roles = ['KTV'];
    vi.spyOn(listingApi, 'getPendingProducts').mockResolvedValue({ items: [], page: 0, size: 10, totalElements: 0, totalPages: 0, hasNext: false });
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue({ items: [], page: 0, size: 10, totalElements: 0, totalPages: 0 });
    vi.spyOn(chatModerationApi, 'getQueue').mockResolvedValue({ items: [], page: 0, size: 10, total: 0, pendingCount: 0 });
    vi.spyOn(disputeApi, 'getDisputes').mockResolvedValue({ items: [], page: 0, size: 10, total: 0 });
    vi.spyOn(returnCaseApi, 'getKtvWorkQueue').mockResolvedValue([]);
    vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockResolvedValue([]);
  });
  afterEach(() => vi.restoreAllMocks());

  it('puts work near its deadline first, then the longest waiting', async () => {
    vi.mocked(listingApi.getPendingProducts).mockResolvedValue({
      items: [{ productId: 7, title: 'Tin cũ', sellerId: 1, createdAt: ago(100), updatedAt: null } as ModerationProduct],
      page: 0, size: 10, totalElements: 24, totalPages: 3, hasNext: true,
    });
    vi.mocked(returnCaseApi.getKtvWorkQueue).mockImplementation(async (scope, round) =>
      scope === 'AVAILABLE' && round === 2 ? [{ caseId: 9, orderId: 3, state: 'OPEN', createdAt: ago(5), currentRound: { ktvDueAt: ago(-2) } }] : []);
    vi.mocked(returnCaseApi.getKtvSystemIssues).mockResolvedValue([
      { caseId: 11, orderId: 0, state: 'OPEN', createdAt: ago(30) },
      { caseId: 12, orderId: 0, state: 'CLOSED', createdAt: ago(300) },
    ]);
    render(<MemoryRouter><KtvWorkQueuePage /></MemoryRouter>);
    const list = await rows();
    expect(list).toHaveLength(3);
    expect(list[0]).toHaveTextContent('Hồ sơ trả hàng #9');
    expect(list[0]).toHaveTextContent(/Còn 1 giờ|Còn 2 giờ/);
    expect(list[1]).toHaveTextContent('Tin cũ');
    expect(list[2]).toHaveTextContent('Khiếu nại hệ thống #11');
    expect(screen.getByText('26 việc đang chờ.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Xử lý việc gấp nhất' })).toHaveAttribute('href', '/ktv/disputes?caseId=9&source=CASE&type=RETURN');
  });

  it('opens the longest waiting report even when the server lists it on a later page', async () => {
    const report = (reportId: number, hours: number) => ({
      reportId, conversationId: reportId, severityLevel: 'HIGH', offenderName: 'Người gửi', createdAt: ago(hours),
    }) as ReportSummary;
    // Cùng mức độ, mới nhất trước: báo cáo chờ lâu nhất đứng cuối, ngoài 10 dòng đầu và ngoài trang đầu.
    const server = Array.from({ length: 61 }, (_, index) => report(500 - index, index + 1));
    vi.mocked(chatModerationApi.getQueue).mockImplementation(async (_status, _severity, _type, page = 0, size = 15) => ({
      items: server.slice(page * size, (page + 1) * size), page, size, total: 61, pendingCount: 61,
    }));
    render(<MemoryRouter><KtvWorkQueuePage /></MemoryRouter>);
    const list = await rows();
    expect(list).toHaveLength(15);
    expect(list[0]).toHaveTextContent('hội thoại #440');
    expect(list[1]).toHaveTextContent('hội thoại #441');
    expect(screen.getByRole('link', { name: 'Xử lý việc gấp nhất' })).toHaveAttribute('href', '/ktv/chat-moderation?reportId=440');
  });

  it('picks the longest waiting dispute although the server lists the newest first', async () => {
    const server = Array.from({ length: 11 }, (_, index) => dispute(30 - index, index + 1));
    vi.mocked(disputeApi.getDisputes).mockImplementation(async ({ page = 0, size = 5 } = {}) => ({
      items: server.slice(page * size, (page + 1) * size), page, size, total: server.length,
    }));
    render(<MemoryRouter><KtvWorkQueuePage /></MemoryRouter>);
    expect((await rows())[0]).toHaveTextContent('Tranh chấp 20');
  });

  it('names the queues that failed instead of reporting an empty list', async () => {
    vi.mocked(ekycKtvApi.getQueue).mockRejectedValue(new Error('offline'));
    render(<MemoryRouter><KtvWorkQueuePage /></MemoryRouter>);
    expect(await screen.findByText(/Chưa tải được: hồ sơ eKYC chờ duyệt/)).toBeInTheDocument();
    expect(screen.queryByText('Không còn việc chờ')).toBeNull();
  });
});
