import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminDashboardPage } from './AdminDashboardPage';
import {
  adminDashboardApi,
  ItemDemandReportResponse,
  ReturnsReportResponse,
  RevenueReportResponse,
  UsersReportResponse,
} from '../../features/management/adminDashboardApi';

vi.mock('../../features/management/adminDashboardApi', () => ({
  adminDashboardApi: {
    getUsersReport: vi.fn(),
    getRevenueReport: vi.fn(),
    getItemDemandReport: vi.fn(),
    getReturnsReport: vi.fn(),
    downloadUsersCsv: vi.fn(),
    downloadRevenueCsv: vi.fn(),
    downloadItemDemandCsv: vi.fn(),
    downloadCategoryReturnsCsv: vi.fn(),
  },
}));

const mockUsersReport: UsersReportResponse = {
  cutoffAt: '2026-11-15T10:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  fromDate: '2026-10-16',
  toDate: '2026-11-15',
  granularity: 'MONTH',
  totalActiveUsers: 4,
  newActiveUsersInPeriod: 3,
  buyerOnlyCount: 1,
  sellerOnlyCount: 1,
  bothBuyerAndSellerCount: 1,
  staffOrOtherCount: 1,
  inactiveOrSuspendedCount: 2,
  historyAvailableFrom: '2026-10-01T00:00:00Z',
  historyLimitationNote: 'Lịch sử chuyển trạng thái tài khoản có từ V20.',
  roleBreakdown: [
    { groupCode: 'BUYER_ONLY', label: 'Chỉ Người mua (Buyer)', count: 1, percentage: 25.0 },
    { groupCode: 'SELLER_ONLY', label: 'Chỉ Người bán (Seller)', count: 1, percentage: 25.0 },
    { groupCode: 'BOTH_BUYER_AND_SELLER', label: 'Kiêm Buyer & Seller (đếm 1 lần)', count: 1, percentage: 25.0 },
    { groupCode: 'STAFF_OTHER', label: 'Quản trị / KTV / Khác', count: 1, percentage: 25.0 },
  ],
  series: [
    { periodLabel: '2026-10', newUsers: 1, activeUsersAtPeriodEnd: 1 },
    { periodLabel: '2026-11', newUsers: 3, activeUsersAtPeriodEnd: 4 },
  ],
};

const mockRevenueReport: RevenueReportResponse = {
  cutoffAt: '2026-11-15T10:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  fromDate: '2026-10-16',
  toDate: '2026-11-15',
  granularity: 'MONTH',
  totalFeeRevenueVnd: 35000,
  initialFeeRevenueVnd: 20000,
  supplementaryFeeRevenueVnd: 15000,
  receiptCount: 2,
  totalGmvVnd: 500000,
  escrowBalanceVnd: 300000,
  paidOrderCount: 2,
  revenueChangePercent: 100.0,
  trendLabel: 'Tăng mới',
  revenueDefinitionNote: 'Doanh thu sàn chỉ gồm phí đăng ban đầu và phí bổ sung đã thu thành công.',
  series: [
    { periodLabel: '2026-10', initialFeeVnd: 0, supplementaryFeeVnd: 0, totalFeeVnd: 0, receiptCount: 0, gmvVnd: 0, orderCount: 0 },
    { periodLabel: '2026-11', initialFeeVnd: 20000, supplementaryFeeVnd: 15000, totalFeeVnd: 35000, receiptCount: 2, gmvVnd: 500000, orderCount: 2 },
  ],
};

const mockDemandReport: ItemDemandReportResponse = {
  cutoffAt: '2026-11-15T10:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  fromDate: '2026-10-16',
  toDate: '2026-11-15',
  selectedCategories: [],
  limit: 5,
  dataTrackingSince: '2026-11-01T00:00:00Z',
  zeroCountRule: 'Nhóm Ít nhất bao gồm sản phẩm 0 lượt.',
  searchMetricDefinition: 'Lượt tìm kiếm: SEARCH events.',
  interactionMetricDefinition: 'Lượt tương tác: VIEW events.',
  purchaseMetricDefinition: 'Lượt mua: đơn đã thanh toán.',
  mostSearched: [{ productId: 10, productTitle: 'Máy ảnh Film', categories: 'Máy ảnh, Vintage', searchCount: 9, interactionCount: 2, purchaseCount: 1 }],
  leastSearched: [{ productId: 12, productTitle: 'Đèn bàn cổ', categories: 'Nội thất', searchCount: 0, interactionCount: 0, purchaseCount: 0 }],
  mostInteracted: [{ productId: 11, productTitle: 'Tai nghe Hi-Fi', categories: 'Âm thanh', searchCount: 1, interactionCount: 7, purchaseCount: 0 }],
  leastInteracted: [{ productId: 12, productTitle: 'Đèn bàn cổ', categories: 'Nội thất', searchCount: 0, interactionCount: 0, purchaseCount: 0 }],
  mostPurchased: [{ productId: 13, productTitle: 'Áo khoác da', categories: 'Thời trang', searchCount: 2, interactionCount: 3, purchaseCount: 4 }],
  leastPurchased: [{ productId: 12, productTitle: 'Đèn bàn cổ', categories: 'Nội thất', searchCount: 0, interactionCount: 0, purchaseCount: 0 }],
};

const mockReturnsReport: ReturnsReportResponse = {
  cutoffAt: '2026-11-15T10:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  fromDate: '2026-10-16',
  toDate: '2026-11-15',
  caseTypeFilter: 'ALL',
  totalResolvedCases: 3,
  returnRefundedCount: 1,
  returnExemptNoRefundCount: 1,
  returnRejectedCount: 0,
  returnWithdrawnCount: 0,
  systemIssueConfirmedCount: 1,
  systemIssueRejectedCount: 0,
  openPendingCount: 2,
  categoryBreakdown: [
    { category: 'Điện tử', totalOrders: 2, returnCount: 2, complaintCount: 0, returnRate: '100.0%', primaryIssue: 'Tổng hợp' },
    { category: 'Phụ kiện', totalOrders: 1, returnCount: 1, complaintCount: 0, returnRate: '100.0%', primaryIssue: 'Tổng hợp' },
  ],
  resolvedCases: [],
  multiCategoryBreakdownNote: 'Một hồ sơ của đơn hàng gồm nhiều danh mục chỉ được cộng một lần duy nhất trong tổng số hồ sơ.',
};

describe('AdminDashboardPage (UC78–UC81 Real Data)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(adminDashboardApi.getUsersReport).mockResolvedValue(mockUsersReport);
    vi.mocked(adminDashboardApi.getRevenueReport).mockResolvedValue(mockRevenueReport);
    vi.mocked(adminDashboardApi.getItemDemandReport).mockResolvedValue(mockDemandReport);
    vi.mocked(adminDashboardApi.getReturnsReport).mockResolvedValue(mockReturnsReport);
    vi.mocked(adminDashboardApi.downloadUsersCsv).mockResolvedValue(undefined);
    vi.mocked(adminDashboardApi.downloadRevenueCsv).mockResolvedValue(undefined);
    vi.mocked(adminDashboardApi.downloadItemDemandCsv).mockResolvedValue(undefined);
    vi.mocked(adminDashboardApi.downloadCategoryReturnsCsv).mockResolvedValue(undefined);
  });

  it('renders real UC78-UC81 metrics without any fake baseline numbers and switches UC80 metric tabs', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('uc79-total-fee')).toHaveTextContent('35.000 ₫');
    expect(screen.getByTestId('uc79-total-gmv')).toHaveTextContent('500.000 ₫');
    expect(screen.getByTestId('uc79-escrow-balance')).toHaveTextContent('300.000 ₫');
    expect(screen.getByTestId('uc78-total-active')).toHaveTextContent('4');
    expect(screen.getByTestId('uc81-total-resolved')).toHaveTextContent('3');
    expect(screen.getByTestId('uc81-open-pending')).toHaveTextContent('2');

    // No legacy fake baseline numbers anywhere
    expect(screen.queryByText(/254\.750\.000|3\.890|iPhone 13/)).not.toBeInTheDocument();

    // UC80 separate rankings per metric
    expect(screen.getByTestId('uc80-most-table')).toHaveTextContent('Máy ảnh Film');
    expect(screen.getByTestId('uc80-least-table')).toHaveTextContent('Đèn bàn cổ');

    fireEvent.click(screen.getByRole('tab', { name: 'Lượt tương tác (Xem)' }));
    expect(screen.getByTestId('uc80-most-table')).toHaveTextContent('Tai nghe Hi-Fi');

    fireEvent.click(screen.getByRole('tab', { name: 'Lượt mua' }));
    expect(screen.getByTestId('uc80-most-table')).toHaveTextContent('Áo khoác da');
  });

  it('exports CSV for all 4 UCs using the exact snapshot filters and cutoffAt', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );
    await screen.findByTestId('uc79-total-fee');

    fireEvent.click(screen.getByRole('button', { name: /Kết xuất báo cáo doanh thu \(CSV\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Kết xuất báo cáo người dùng \(CSV\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Kết xuất thống kê tìm mua \(CSV\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Kết xuất báo cáo khiếu nại \(CSV\)/i }));

    await waitFor(() => {
      expect(adminDashboardApi.downloadRevenueCsv).toHaveBeenCalledWith(
        expect.objectContaining({ fromDate: '2026-10-16', toDate: '2026-11-15', timezone: 'Asia/Ho_Chi_Minh', cutoffAt: '2026-11-15T10:00:00Z' })
      );
      expect(adminDashboardApi.downloadUsersCsv).toHaveBeenCalledWith(
        expect.objectContaining({ fromDate: '2026-10-16', toDate: '2026-11-15', timezone: 'Asia/Ho_Chi_Minh', cutoffAt: '2026-11-15T10:00:00Z' })
      );
      expect(adminDashboardApi.downloadItemDemandCsv).toHaveBeenCalledWith(
        expect.objectContaining({ fromDate: '2026-10-16', toDate: '2026-11-15', timezone: 'Asia/Ho_Chi_Minh', cutoffAt: '2026-11-15T10:00:00Z' })
      );
      expect(adminDashboardApi.downloadCategoryReturnsCsv).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ fromDate: '2026-10-16', toDate: '2026-11-15', timezone: 'Asia/Ho_Chi_Minh', cutoffAt: '2026-11-15T10:00:00Z' })
      );
    });
  });

  it('shows empty state for valid 0-record period and explicit load error on API failure without faking 0', async () => {
    vi.mocked(adminDashboardApi.getRevenueReport).mockRejectedValueOnce(new Error('Lỗi kết nối CSDL UC79'));
    vi.mocked(adminDashboardApi.getReturnsReport).mockResolvedValueOnce({
      ...mockReturnsReport,
      totalResolvedCases: 0,
      openPendingCount: 2,
      categoryBreakdown: [],
    });

    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('uc79-error')).toHaveTextContent('Lỗi kết nối CSDL UC79');
    expect(screen.queryByTestId('uc79-total-fee')).not.toBeInTheDocument();
    expect(await screen.findByText(/Chưa có dữ liệu phát sinh/i)).toBeInTheDocument();
    expect(screen.getByText(/Hồ sơ đang chờ cuối kỳ: 2/i)).toBeInTheDocument();
  });

  it('keeps UC81 snapshot visible on CSV failure and retries with the same cutoffAt', async () => {
    vi.mocked(adminDashboardApi.downloadCategoryReturnsCsv)
      .mockRejectedValueOnce(new Error('export failed'))
      .mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );
    await screen.findByTestId('uc81-total-resolved');

    const exportBtn = screen.getByRole('button', { name: /Kết xuất báo cáo khiếu nại \(CSV\)/i });
    fireEvent.click(exportBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Chưa xuất được tệp/i);
    expect(screen.getByTestId('uc81-total-resolved')).toHaveTextContent('3');

    fireEvent.click(exportBtn);
    await waitFor(() => expect(adminDashboardApi.downloadCategoryReturnsCsv).toHaveBeenCalledTimes(2));
    expect(vi.mocked(adminDashboardApi.downloadCategoryReturnsCsv).mock.calls[1][1]).toEqual(
      expect.objectContaining({ cutoffAt: '2026-11-15T10:00:00Z' })
    );
  });
});
