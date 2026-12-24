import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('AdminDashboardPage (Streamlined Overview & UC78–UC81 Tabs)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-15T10:00:00Z'));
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

  afterEach(() => vi.useRealTimers());

  it.each([
    ['2026-12-04T16:59:59Z', '2026-12-04'],
    ['2026-12-04T17:00:00Z', '2026-12-05'],
    ['2026-12-04T23:59:59Z', '2026-12-05'],
    ['2026-12-05T00:00:00Z', '2026-12-05'],
  ])('uses the report timezone for Today at %s', async (instant, expectedDate) => {
    vi.setSystemTime(new Date(instant));
    render(<MemoryRouter><AdminDashboardPage /></MemoryRouter>);
    await waitFor(() => expect(adminDashboardApi.getRevenueReport).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Tùy chỉnh' }));
    fireEvent.click(screen.getByRole('button', { name: 'Từ ngày' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Từ ngày' })).getByRole('button', { name: 'Hôm nay' }));
    await waitFor(() => expect(adminDashboardApi.getRevenueReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ fromDate: expectedDate, toDate: expectedDate })
    ));
  });

  it('renders executive KPI strip, clean copy without UC/SQL jargon, role share bar, and switches demand metrics cleanly', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('uc79-total-fee')).toHaveTextContent('35,000 VNĐ');
    expect(screen.getByTestId('uc79-total-gmv')).toHaveTextContent('500,000 VNĐ');
    expect(screen.getByTestId('uc79-escrow-balance')).toHaveTextContent('300,000 VNĐ');
    expect(screen.getByTestId('uc78-total-active')).toHaveTextContent('4');
    expect(screen.getByTestId('uc81-total-resolved')).toHaveTextContent('3');
    expect(screen.getByTestId('uc81-open-pending')).toHaveTextContent('2 đang mở');

    // No legacy fake baseline numbers and no internal UC/SQL jargon in visible UI
    expect(screen.queryByText(/254\.750\.000|3\.890|iPhone 13/)).not.toBeInTheDocument();
    expect(screen.queryByText(/UC78|UC79|UC80|UC81|UC83|interaction_events|listing_fee_receipts/)).not.toBeInTheDocument();

    // Overview renders the user role share bar
    expect(
      screen.getByRole('img', { name: 'Cơ cấu tài khoản hoạt động theo vai trò' })
    ).toBeInTheDocument();

    // Navigate to Item Demand tab and verify separate metrics + Most/Least toggle
    fireEvent.click(screen.getByRole('tab', { name: 'Mặt hàng tìm mua' }));
    expect(screen.getByTestId('uc80-most-table')).toHaveTextContent('Máy ảnh Film');

    fireEvent.click(screen.getByRole('button', { name: 'Top ít nhất' }));
    expect(screen.getByTestId('uc80-least-table')).toHaveTextContent('Đèn bàn cổ');

    fireEvent.click(screen.getByRole('button', { name: 'Top nhiều nhất' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Lượt tương tác (Xem)' }));
    expect(screen.getByTestId('uc80-most-table')).toHaveTextContent('Tai nghe Hi-Fi');

    fireEvent.click(screen.getByRole('tab', { name: 'Lượt mua' }));
    expect(screen.getByTestId('uc80-most-table')).toHaveTextContent('Áo khoác da');
  });

  it('exports CSV for all 4 reports via the unified header menu using exact snapshot filters and cutoffAt', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );
    await screen.findByTestId('uc79-total-fee');

    const openExportMenu = () => fireEvent.click(screen.getByRole('button', { name: /Xuất CSV/i }));

    openExportMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Doanh thu phí sàn' }));

    openExportMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Số lượng người dùng' }));

    openExportMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mặt hàng tìm mua' }));

    openExportMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hoàn trả & khiếu nại' }));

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
    vi.mocked(adminDashboardApi.getRevenueReport).mockRejectedValueOnce(new Error('Lỗi kết nối CSDL doanh thu'));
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

    expect(await screen.findByTestId('uc79-error')).toHaveTextContent('Lỗi kết nối CSDL doanh thu');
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

    fireEvent.click(screen.getByRole('tab', { name: /Hoàn trả & Khiếu nại/i }));
    const exportBtn = screen.getByRole('button', { name: /Xuất CSV hoàn trả/i });
    fireEvent.click(exportBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Chưa xuất được tệp/i);
    expect(screen.getByTestId('uc81-total-resolved')).toHaveTextContent('3');

    fireEvent.click(exportBtn);
    await waitFor(() => expect(adminDashboardApi.downloadCategoryReturnsCsv).toHaveBeenCalledTimes(2));
    expect(vi.mocked(adminDashboardApi.downloadCategoryReturnsCsv).mock.calls[1][1]).toEqual(
      expect.objectContaining({ cutoffAt: '2026-11-15T10:00:00Z' })
    );
  });

  it('decouples returns category filters from item demand queries and validates inverted date ranges', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );
    await screen.findByTestId('uc81-total-resolved');

    const initialDemandCalls = vi.mocked(adminDashboardApi.getItemDemandReport).mock.calls.length;

    // Filtering returns by category must NOT trigger item demand reload
    fireEvent.click(screen.getByRole('tab', { name: /Hoàn trả & Khiếu nại/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Điện tử' }));

    await waitFor(() => {
      expect(adminDashboardApi.getReturnsReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ categories: ['Điện tử'] })
      );
    });
    expect(vi.mocked(adminDashboardApi.getItemDemandReport).mock.calls.length).toBe(initialDemandCalls);

    // Custom DateTimePicker range: selecting "Hôm nay" as start date updates filter and locks earlier dates in "Đến ngày"
    fireEvent.click(screen.getByRole('button', { name: 'Tùy chỉnh' }));
    const fromTrigger = screen.getByRole('button', { name: 'Từ ngày' });
    const toTrigger = screen.getByRole('button', { name: 'Đến ngày' });
    expect(fromTrigger).not.toBeDisabled();
    expect(toTrigger).not.toBeDisabled();

    fireEvent.click(fromTrigger);
    const fromDialog = screen.getByRole('dialog', { name: 'Từ ngày' });
    fireEvent.click(within(fromDialog).getByRole('button', { name: 'Hôm nay' }));

    await waitFor(() => {
      const lastCall = vi.mocked(adminDashboardApi.getRevenueReport).mock.calls.at(-1)?.[0];
      expect(lastCall?.fromDate).toBe(lastCall?.toDate);
    });

    // Opening "Đến ngày" enforces min = fromDate visually (previous month button disabled)
    fireEvent.click(toTrigger);
    const toDialog = screen.getByRole('dialog', { name: 'Đến ngày' });
    expect(within(toDialog).getByRole('button', { name: 'Tháng trước' })).toBeDisabled();
  });

  it('omits timezone selector, syncs default granularity with date presets, and thins dense weekly X-axis ticks', async () => {
    const denseWeeklySeries = Array.from({ length: 49 }, (_, idx) => {
      const weekNo = String(idx + 1).padStart(2, '0');
      const month = String((idx % 12) + 1).padStart(2, '0');
      const day = String(((idx * 7) % 28) + 1).padStart(2, '0');
      return {
        periodLabel: `2026-W${weekNo} (2026-${month}-${day})`,
        initialFeeVnd: 10000,
        supplementaryFeeVnd: 5000,
        totalFeeVnd: (idx + 1) * 1000,
        receiptCount: 1,
        gmvVnd: 100000,
        orderCount: 1,
      };
    });
    vi.mocked(adminDashboardApi.getRevenueReport).mockResolvedValue({
      ...mockRevenueReport,
      granularity: 'WEEK',
      series: denseWeeklySeries,
    });

    const { container } = render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );
    await screen.findByTestId('uc79-total-fee');

    // Timezone selector removed
    expect(screen.queryByRole('button', { name: 'Múi giờ' })).not.toBeInTheDocument();

    // Dense 49-week chart must format compact ticks and thin labels to prevent overlap
    const chartSvg = container.querySelector('.og-dash-chart__svg');
    expect(chartSvg).not.toBeNull();
    const xAxisLabels = Array.from(chartSvg!.querySelectorAll('text.og-dash-chart__axis-text')).filter(
      (node) => node.getAttribute('text-anchor') !== 'end' || node.textContent?.includes('/')
    );
    expect(xAxisLabels.length).toBeGreaterThanOrEqual(2);
    expect(xAxisLabels.length).toBeLessThanOrEqual(10);
    expect(xAxisLabels.every((node) => !(node.textContent ?? '').includes('2026-W'))).toBe(true);

    // Selecting "Năm nay" auto-switches granularity to MONTH
    fireEvent.click(screen.getByRole('button', { name: 'Năm nay' }));
    await waitFor(() => {
      expect(adminDashboardApi.getRevenueReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ granularity: 'MONTH', timezone: 'Asia/Ho_Chi_Minh' })
      );
    });
  });

  it('keeps previous KPI, tab badge, and table mounted during filter refetches to prevent layout shift', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );
    await screen.findByTestId('uc81-total-resolved');

    fireEvent.click(screen.getByRole('tab', { name: /Hoàn trả & Khiếu nại/i }));
    expect(screen.getByTestId('uc81-category-table')).toHaveTextContent('Điện tử');

    // Hold the next returns fetch pending to simulate network latency
    let resolveFiltered!: (value: ReturnsReportResponse) => void;
    const pendingPromise = new Promise<ReturnsReportResponse>((resolve) => {
      resolveFiltered = resolve;
    });
    vi.mocked(adminDashboardApi.getReturnsReport).mockReturnValueOnce(pendingPromise);

    fireEvent.click(screen.getByRole('option', { name: 'Điện tử' }));

    // Previous KPI value, tab badge pill, and table must remain mounted (no skeleton flash/collapse)
    expect(screen.getByTestId('uc81-total-resolved')).toHaveTextContent('3');
    expect(screen.getByRole('tab', { name: /Hoàn trả & Khiếu nại/i })).toHaveTextContent('2');
    expect(screen.getByTestId('uc81-category-table')).toHaveTextContent('Điện tử');

    resolveFiltered({
      ...mockReturnsReport,
      totalResolvedCases: 2,
      categoryBreakdown: [mockReturnsReport.categoryBreakdown[0]],
    });

    await waitFor(() => {
      expect(screen.getByTestId('uc81-total-resolved')).toHaveTextContent('2');
    });
  });
});
