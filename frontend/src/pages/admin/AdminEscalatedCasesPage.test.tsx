import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminEscalatedCasesPage } from './AdminEscalatedCasesPage';
import { returnCaseApi, type ReturnCaseDetail } from '../../features/disputes/returnCaseApi';
import { voucherApi, type Campaign } from '../../features/vouchers/voucherApi';

vi.mock('../../features/disputes/returnCaseApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../features/disputes/returnCaseApi')>();
  return {
    ...actual,
    returnCaseApi: {
      ...actual.returnCaseApi,
      getAdminEscalatedCases: vi.fn(),
      getAdminSystemIssues: vi.fn(),
      getAdminAssignees: vi.fn(),
      adminDecideRound2: vi.fn(),
      grantAdminCompensation: vi.fn(),
    },
  };
});

const closedIssue: ReturnCaseDetail = { caseId: 77, orderId: 505, state: 'CLOSED', createdBy: 3102, fullDescription: 'Thanh toán bị treo.', events: [] };

describe('AdminEscalatedCasesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Đúng tên trường backend trả về (AdminEscalatedCaseSummaryResponse).
    vi.mocked(returnCaseApi.getAdminEscalatedCases).mockResolvedValue({
      content: [{ caseId: 901, orderId: 505, orderCode: 'ORD-505', caseState: 'POST_RETURN', assignedKtvId: 4, completeSubmissionAt: '2026-11-22T00:00:00Z', escalatedAt: '2026-11-24T00:05:00Z', slaOverdueHours: 6.5 }],
      page: 0, size: 20, totalElements: 1, totalPages: 1,
    });
    vi.mocked(returnCaseApi.getAdminSystemIssues).mockResolvedValue([]);
    vi.mocked(returnCaseApi.getAdminAssignees).mockResolvedValue([]);
  });

  it('shows how late the case is and issues the final decision after confirmation', async () => {
    vi.mocked(returnCaseApi.adminDecideRound2).mockResolvedValue({ caseId: 901, orderId: 505, state: 'CLOSED' });
    render(<AdminEscalatedCasesPage />);

    expect(await screen.findByText('Quá hạn 6,5 giờ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Hoàn 100% tiền hàng cho người mua' }));
    fireEvent.change(screen.getByLabelText(/Căn cứ quyết định/), { target: { value: 'Hàng trả về đầy đủ phụ kiện, duyệt hoàn tiền 100%.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ban hành quyết định' }));
    expect(returnCaseApi.adminDecideRound2).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận ban hành' }));

    await waitFor(() => {
      expect(returnCaseApi.adminDecideRound2).toHaveBeenCalledWith(901, {
        outcome: 'FULL_GOODS_REFUND',
        reason: 'Hàng trả về đầy đủ phụ kiện, duyệt hoàn tiền 100%.',
      });
    });
  });

  it('compensates the person who filed the issue, using a voucher from the list', async () => {
    vi.mocked(returnCaseApi.getAdminSystemIssues).mockResolvedValue([closedIssue]);
    vi.spyOn(voucherApi, 'campaigns').mockResolvedValue([
      { id: 9, code: 'XINLOI50', active: true, endTime: '2099-01-01T00:00:00Z', discountType: 'FIXED_AMOUNT', discountValue: 50000, voucherType: 'ORDER_DISCOUNT', maxDiscountAmount: null } as Campaign,
    ]);
    vi.mocked(returnCaseApi.grantAdminCompensation).mockResolvedValue({ eventId: 'e', caseId: 77, compensationType: 'VOUCHER', recipientId: 3102, message: 'Đã cấp voucher.' });
    render(<AdminEscalatedCasesPage />);

    fireEvent.click(await screen.findByRole('button', { name: /Khiếu nại hệ thống/ }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Voucher/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('combobox', { name: /Voucher/ }));
    fireEvent.click(await screen.findByRole('option', { name: /XINLOI50/ }));
    fireEvent.change(screen.getByLabelText(/Lý do bồi thường/), { target: { value: 'Lỗi thanh toán do hệ thống.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cấp voucher' }));

    await waitFor(() => {
      expect(returnCaseApi.grantAdminCompensation).toHaveBeenCalledWith(77, {
        compensationType: 'VOUCHER', recipientId: 3102, voucherId: 9, reason: 'Lỗi thanh toán do hệ thống.',
      });
    });
  });

  it('does not offer a second compensation for the same issue', async () => {
    vi.mocked(returnCaseApi.getAdminSystemIssues).mockResolvedValue([
      { ...closedIssue, events: [{ eventId: 'c', eventType: 'COMPENSATION', reason: 'Bù', metadata: '{"compensationType": "VOUCHER"}', occurredAt: '2026-12-01T00:00:00Z' }] },
    ]);
    render(<AdminEscalatedCasesPage />);

    fireEvent.click(await screen.findByRole('button', { name: /Khiếu nại hệ thống/ }));
    expect(await screen.findByText('Sự việc này đã được bồi thường.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cấp voucher' })).not.toBeInTheDocument();
  });
});
