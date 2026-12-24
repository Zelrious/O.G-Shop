import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KtvEscrowPage } from './KtvEscrowPage';
import { KtvEscrowOrderDetailPage } from './KtvEscrowOrderDetailPage';
import {
  EscrowListResponse,
  EscrowOrderDetailResponse,
  KtvApiError,
  ktvEscrowApi,
} from '../../features/management/ktvEscrowApi';

vi.mock('../../features/management/ktvEscrowApi', async () => {
  const actual = await vi.importActual<typeof import('../../features/management/ktvEscrowApi')>(
    '../../features/management/ktvEscrowApi'
  );
  return {
    ...actual,
    ktvEscrowApi: {
      listEscrowOrders: vi.fn(),
      getEscrowOrderDetail: vi.fn(),
      cancelOrder: vi.fn(),
    },
  };
});

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="location-echo">{`${loc.pathname}${loc.search}`}</div>;
}

const mockListResponse: EscrowListResponse = {
  summary: {
    totalOrdersCount: 2,
    totalHeldAmountVnd: 300000,
    totalBlockedByCaseAmountVnd: 300000,
    totalPendingConfirmationAmountVnd: 0,
    totalFailedAmountVnd: 0,
    totalReleasedSimulatedAmountVnd: 250000,
    totalRefundedAmountVnd: 0,
  },
  items: [
    {
      orderId: 501,
      orderCode: 'ORD-501',
      checkoutGroupId: '11111111-2222-3333-4444-555555555555',
      groupOrderCount: 2,
      orderStatus: 'DELIVERED',
      escrowStatus: 'BLOCKED_BY_CASE',
      buyerId: 10,
      buyerName: 'Buyer A',
      sellerId: 20,
      sellerName: 'Seller B',
      primaryProductTitle: 'Máy ảnh cổ',
      itemCount: 1,
      goodsSubtotalVnd: 300000,
      buyerPaidGoodsVnd: 250000,
      shippingFeeVnd: 25000,
      buyerPaidShippingVnd: 25000,
      voucherSubsidyVnd: 30000,
      pointsSubsidyVnd: 20000,
      platformGoodsSubsidyVnd: 50000,
      platformShippingSubsidyVnd: 0,
      heldAmountVnd: 300000,
      pendingConfirmationAmountVnd: 0,
      failedOperationAmountVnd: 0,
      releasedSimulatedAmountVnd: 0,
      refundedAmountVnd: 0,
      paidConfirmedAt: '2026-11-28T03:00:00Z',
      validDeliveredAt: '2026-11-29T03:00:00Z',
      releaseDeadlineAt: '2026-12-02T03:00:00Z',
      earlyCompletedAt: null,
      completedAt: null,
      holdReasonCode: 'OPEN_RETURN_OR_DISPUTE_CASE',
      holdReasonLabel: 'Đang giữ tiền do có hồ sơ RETURN #77 (OPEN) đang mở',
      hasOpenBlockingCase: true,
      openCaseId: 77,
      openCaseType: 'RETURN',
      openCaseState: 'OPEN',
      hasReleaseDecision: false,
      releaseConfirmed: false,
      updatedAt: '2026-11-29T04:00:00Z',
    },
    {
      orderId: 502,
      orderCode: 'ORD-502',
      checkoutGroupId: '11111111-2222-3333-4444-555555555555',
      groupOrderCount: 2,
      orderStatus: 'COMPLETED',
      escrowStatus: 'RELEASED',
      buyerId: 10,
      buyerName: 'Buyer A',
      sellerId: 21,
      sellerName: 'Seller C',
      primaryProductTitle: 'Ống kính 50mm',
      itemCount: 1,
      goodsSubtotalVnd: 250000,
      buyerPaidGoodsVnd: 250000,
      shippingFeeVnd: 0,
      buyerPaidShippingVnd: 0,
      voucherSubsidyVnd: 0,
      pointsSubsidyVnd: 0,
      platformGoodsSubsidyVnd: 0,
      platformShippingSubsidyVnd: 0,
      heldAmountVnd: 0,
      pendingConfirmationAmountVnd: 0,
      failedOperationAmountVnd: 0,
      releasedSimulatedAmountVnd: 250000,
      refundedAmountVnd: 0,
      paidConfirmedAt: '2026-11-25T03:00:00Z',
      validDeliveredAt: '2026-11-26T03:00:00Z',
      releaseDeadlineAt: '2026-11-29T03:00:00Z',
      earlyCompletedAt: null,
      completedAt: '2026-11-29T03:05:00Z',
      holdReasonCode: 'CONFIRMED_SIMULATED_DISBURSEMENT',
      holdReasonLabel: 'Đã xác nhận giải ngân mô phỏng thành công cho Người bán',
      hasOpenBlockingCase: false,
      openCaseId: null,
      openCaseType: null,
      openCaseState: null,
      hasReleaseDecision: true,
      releaseConfirmed: true,
      updatedAt: '2026-11-29T03:05:00Z',
    },
  ],
  page: 0,
  size: 20,
  totalElements: 2,
  totalPages: 1,
  hasNext: false,
};

const mockDetailResponse: EscrowOrderDetailResponse = {
  order: mockListResponse.items[0],
  siblingOrderIds: [502],
  orderLines: [
    {
      productId: 100,
      productTitle: 'Máy ảnh cổ',
      quantity: 1,
      agreedPriceVnd: 300000,
      voucherAllocationVnd: 30000,
      pointsAllocationVnd: 20000,
      buyerLineTotalVnd: 250000,
      sellerLineProceedsVnd: 300000,
    },
  ],
  fundComponents: [
    {
      componentId: 'aaaaaaaa-0000-0000-0000-000000000001',
      componentType: 'GOODS_CASH',
      confirmedAmountVnd: 250000,
      reservedAmountVnd: 0,
      refundedAmountVnd: 0,
      releasedAmountVnd: 0,
      remainingHeldVnd: 250000,
      fundingReference: null,
      confirmedAt: '2026-11-28T03:00:00Z',
    },
    {
      componentId: 'aaaaaaaa-0000-0000-0000-000000000002',
      componentType: 'PLATFORM_GOODS_SUBSIDY',
      confirmedAmountVnd: 50000,
      reservedAmountVnd: 0,
      refundedAmountVnd: 0,
      releasedAmountVnd: 0,
      remainingHeldVnd: 50000,
      fundingReference: 'VOUCHER_POINTS',
      confirmedAt: '2026-11-28T03:00:00Z',
    },
  ],
  settlementOperations: [],
  activeHolds: [],
  relatedCases: [
    {
      caseId: 77,
      source: 'CASE',
      caseType: 'RETURN',
      state: 'OPEN',
      createdAt: '2026-11-29T04:00:00Z',
      closedAt: null,
      latestDecisionOutcome: null,
      summary: 'Sản phẩm trầy xước',
    },
  ],
  reconciliationNote: 'Màn hình chỉ phục vụ giám sát và tra cứu (UC71).',
};

describe('KtvEscrowPage (UC71 Real Data Monitor)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ktvEscrowApi.listEscrowOrders).mockResolvedValue(mockListResponse);
    vi.mocked(ktvEscrowApi.getEscrowOrderDetail).mockResolvedValue(mockDetailResponse);
  });

  it('renders real escrow summary, per-order breakdown, hold reasons, and detail ledger without mock actions', async () => {
    render(
      <MemoryRouter>
        <KtvEscrowPage />
      </MemoryRouter>
    );

    const table = await screen.findByRole('table', { name: 'Đơn hàng ký quỹ' });
    const row = within(table).getByRole('row', { name: /ORD-501/ });
    expect(within(table).getByRole('row', { name: /ORD-502/ })).toBeInTheDocument();
    expect(within(row).getByText('Có hồ sơ trả hàng #77 đang mở')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Mở hồ sơ #77' })).toHaveAttribute('href', '/ktv/disputes?caseId=77&source=CASE&type=RETURN');
    expect(within(row).getByRole('link', { name: 'Chi tiết đơn ORD-501' })).toHaveAttribute('href', '/ktv/escrow/orders/501');
    expect(screen.queryByText(/Giải ngân hàng loạt/i)).not.toBeInTheDocument();
  });

  it('keeps filters in the URL and returns to them from the order detail', async () => {
    render(
      <MemoryRouter initialEntries={['/ktv/escrow?q=ORD&status=HELD&page=2']}>
        <Routes>
          <Route path="/ktv/escrow" element={<><KtvEscrowPage /><LocationEcho /></>} />
          <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('link', { name: 'Chi tiết đơn ORD-501' }));
    expect(ktvEscrowApi.listEscrowOrders).toHaveBeenCalledWith({ query: 'ORD', status: 'HELD', page: 1, size: 20 });
    fireEvent.click(await screen.findByRole('link', { name: 'Quay lại Dòng tiền Escrow' }));
    expect(await screen.findByTestId('location-echo')).toHaveTextContent('/ktv/escrow?q=ORD&status=HELD&page=2');
  });

  it('renders empty state when search matches no escrow orders', async () => {
    vi.mocked(ktvEscrowApi.listEscrowOrders).mockResolvedValueOnce({
      summary: {
        totalOrdersCount: 0,
        totalHeldAmountVnd: 0,
        totalBlockedByCaseAmountVnd: 0,
        totalPendingConfirmationAmountVnd: 0,
        totalFailedAmountVnd: 0,
        totalReleasedSimulatedAmountVnd: 0,
        totalRefundedAmountVnd: 0,
      },
      items: [],
      page: 0,
      size: 20,
      totalElements: 0,
      totalPages: 0,
      hasNext: false,
    });

    render(
      <MemoryRouter>
        <KtvEscrowPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Không có đơn ký quỹ phù hợp')).toBeInTheDocument();
    });
  });

  it('renders explicit error alert when API fails (never masks as 0)', async () => {
    vi.mocked(ktvEscrowApi.listEscrowOrders).mockRejectedValueOnce(new Error('Lỗi kết nối DB ký quỹ'));

    render(
      <MemoryRouter>
        <KtvEscrowPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('ktv-escrow-error')).toHaveTextContent('Lỗi kết nối DB ký quỹ');
    });
  });

  it('links every related case of an order to its own screen and shows Vietnamese ledger labels', async () => {
    vi.mocked(ktvEscrowApi.getEscrowOrderDetail).mockResolvedValueOnce({
      ...mockDetailResponse,
      relatedCases: [
        {
          caseId: 9001,
          source: 'CASE',
          caseType: 'RETURN',
          state: 'OPEN',
          createdAt: '2026-11-30T10:00:00Z',
          closedAt: null,
          latestDecisionOutcome: null,
          summary: 'Lỗi màn hình',
        },
        {
          caseId: 9002,
          source: 'CASE',
          caseType: 'SYSTEM_ISSUE',
          state: 'OPEN',
          createdAt: '2026-11-30T11:00:00Z',
          closedAt: null,
          latestDecisionOutcome: null,
          summary: 'Khiếu nại lỗi hệ thống thanh toán',
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/ktv/escrow/orders/501']}>
        <Routes>
          <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
          <Route path="/ktv/disputes" element={<LocationEcho />} />
          <Route path="/ktv/complaints/:caseId" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByRole('link', { name: 'Mở hồ sơ #9001' })).toBeInTheDocument();
    expect(screen.getByText('Tiền hàng người mua trả')).toBeInTheDocument();
    expect(screen.getByText('Sàn tài trợ tiền hàng')).toBeInTheDocument();
    expect(screen.queryByText(/GOODS_CASH|order_fund_components|settlement_operations/)).toBeNull();
    expect(screen.getByRole('link', { name: 'ORD-502' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Mở hồ sơ #9002' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-echo')).toHaveTextContent('/ktv/complaints/9002');
    });
  });

  it('KtvEscrowOrderDetailPage loads KTV order detail and handles 404/403 cleanly', async () => {
    vi.mocked(ktvEscrowApi.getEscrowOrderDetail).mockResolvedValueOnce(mockDetailResponse);

    render(
      <MemoryRouter initialEntries={['/ktv/escrow/orders/501']}>
        <Routes>
          <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
          <Route path="/ktv/disputes" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Chi tiết đơn hàng ORD-501')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Mở hồ sơ #77' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('link', { name: 'Mở hồ sơ #77' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-echo')).toHaveTextContent('/ktv/disputes?caseId=77&source=CASE&type=RETURN');
    });

    vi.mocked(ktvEscrowApi.getEscrowOrderDetail).mockRejectedValueOnce(new KtvApiError('Not found', 404));
    render(
      <MemoryRouter initialEntries={['/ktv/escrow/orders/999999']}>
        <Routes>
          <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Không tìm thấy đơn hàng #999999');
    });
  });

  it('KTV cancels an order that is not yet with the carrier, with a required reason (TASK-0157)', async () => {
    const pending = { ...mockDetailResponse, order: { ...mockDetailResponse.order, orderStatus: 'SELLER_CONFIRMED' } };
    vi.mocked(ktvEscrowApi.getEscrowOrderDetail).mockResolvedValueOnce(pending).mockResolvedValue({
      ...pending,
      order: { ...pending.order, orderStatus: 'CANCELLED' },
    });
    vi.mocked(ktvEscrowApi.cancelOrder).mockResolvedValue({ orderId: 501, status: 'CANCELLED', message: 'Đơn hàng đã được hủy.' });

    render(
      <MemoryRouter initialEntries={['/ktv/escrow/orders/501']}>
        <Routes>
          <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByTestId('ktv-cancel-order'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy đơn' }));
    expect(await screen.findByText('Vui lòng nhập lý do hủy đơn.')).toBeInTheDocument();
    expect(ktvEscrowApi.cancelOrder).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText('Lý do hủy'), { target: { value: 'Tin đăng vi phạm chính sách' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy đơn' }));

    expect(await screen.findByText('Đơn hàng đã được hủy.')).toBeInTheDocument();
    expect(ktvEscrowApi.cancelOrder).toHaveBeenCalledWith(501, 'Tin đăng vi phạm chính sách');
    await waitFor(() => expect(screen.queryByTestId('ktv-cancel-order')).not.toBeInTheDocument());
  });

  it('KTV has no cancel action once the order is delivered (TASK-0157)', async () => {
    vi.mocked(ktvEscrowApi.getEscrowOrderDetail).mockResolvedValueOnce(mockDetailResponse);
    render(
      <MemoryRouter initialEntries={['/ktv/escrow/orders/501']}>
        <Routes>
          <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('Chi tiết đơn hàng ORD-501')).toBeInTheDocument();
    expect(screen.queryByTestId('ktv-cancel-order')).not.toBeInTheDocument();
  });
});

