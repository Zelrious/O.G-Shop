import { authApi } from '../auth/authApi';

// Admin Dashboard & Analytics Reporting API (UC78–UC81 — 100% real backend data)

export type ReportGranularity = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

export interface UserRoleSlice {
  groupCode: string;
  label: string;
  count: number;
  percentage: number;
}

export interface UserTimeSeriesPoint {
  periodLabel: string;
  newUsers: number;
  activeUsersAtPeriodEnd: number;
}

export interface UsersReportResponse {
  cutoffAt: string;
  timezone: string;
  fromDate: string;
  toDate: string;
  granularity: ReportGranularity;
  totalActiveUsers: number;
  newActiveUsersInPeriod: number;
  buyerOnlyCount: number;
  sellerOnlyCount: number;
  bothBuyerAndSellerCount: number;
  staffOrOtherCount: number;
  inactiveOrSuspendedCount: number;
  historyAvailableFrom: string | null;
  historyLimitationNote: string;
  roleBreakdown: UserRoleSlice[];
  series: UserTimeSeriesPoint[];
}

export interface RevenueSeriesPoint {
  periodLabel: string;
  initialFeeVnd: number;
  supplementaryFeeVnd: number;
  totalFeeVnd: number;
  receiptCount: number;
  gmvVnd: number;
  orderCount: number;
}

export interface RevenueReportResponse {
  cutoffAt: string;
  timezone: string;
  fromDate: string;
  toDate: string;
  granularity: ReportGranularity;
  totalFeeRevenueVnd: number;
  initialFeeRevenueVnd: number;
  supplementaryFeeRevenueVnd: number;
  receiptCount: number;
  totalGmvVnd: number;
  escrowBalanceVnd: number;
  paidOrderCount: number;
  revenueChangePercent: number;
  trendLabel: string;
  revenueDefinitionNote: string;
  series: RevenueSeriesPoint[];
}

export interface ItemDemandRow {
  productId: number;
  productTitle: string;
  categories: string;
  searchCount: number;
  interactionCount: number;
  purchaseCount: number;
}

export interface ItemDemandReportResponse {
  cutoffAt: string;
  timezone: string;
  fromDate: string;
  toDate: string;
  selectedCategories: string[];
  limit: number;
  dataTrackingSince: string | null;
  zeroCountRule: string;
  searchMetricDefinition: string;
  interactionMetricDefinition: string;
  purchaseMetricDefinition: string;
  mostSearched: ItemDemandRow[];
  leastSearched: ItemDemandRow[];
  mostInteracted: ItemDemandRow[];
  leastInteracted: ItemDemandRow[];
  mostPurchased: ItemDemandRow[];
  leastPurchased: ItemDemandRow[];
}

export interface CategoryReturnStat {
  category: string;
  totalOrders: number;
  returnCount: number;
  complaintCount: number;
  returnRate: string;
  primaryIssue: string;
}

export interface ReturnReportRow {
  caseId: number;
  caseType: string;
  outcomeBucket: string;
  finalState: string;
  orderId: number | null;
  category: string;
  closedAt: string;
  source?: string;
}

export interface ReturnsReportResponse {
  cutoffAt: string;
  timezone: string;
  fromDate: string;
  toDate: string;
  caseTypeFilter: 'ALL' | 'RETURN' | 'SYSTEM_ISSUE';
  totalResolvedCases: number;
  returnRefundedCount: number;
  returnExemptNoRefundCount: number;
  returnRejectedCount: number;
  returnWithdrawnCount: number;
  systemIssueConfirmedCount: number;
  systemIssueRejectedCount: number;
  openPendingCount?: number;
  categoryBreakdown: CategoryReturnStat[];
  resolvedCases: ReturnReportRow[];
  multiCategoryBreakdownNote?: string;
}

export interface ReportFilterParams {
  fromDate?: string;
  toDate?: string;
  timezone?: string;
  granularity?: ReportGranularity;
  cutoffAt?: string;
  categories?: string[];
  limit?: number;
  caseType?: 'ALL' | 'RETURN' | 'SYSTEM_ISSUE';
}

const triggerDownloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

function buildQuery(params: ReportFilterParams): string {
  const qs = new URLSearchParams();
  if (params.fromDate) qs.set('fromDate', params.fromDate);
  if (params.toDate) qs.set('toDate', params.toDate);
  if (params.timezone) qs.set('timezone', params.timezone);
  if (params.granularity) qs.set('granularity', params.granularity);
  if (params.cutoffAt) qs.set('cutoffAt', params.cutoffAt);
  if (params.caseType) qs.set('caseType', params.caseType);
  if (params.limit != null) qs.set('limit', String(params.limit));
  params.categories?.forEach((c) => qs.append('categories', c));
  const s = qs.toString();
  return s ? `?${s}` : '';
}

async function fetchJson<T>(path: string, fallbackErr: string): Promise<T> {
  const res = await authApi.authorizedFetch(path, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `${fallbackErr} (${res.status}).`);
  }
  return res.json() as Promise<T>;
}

async function downloadCsv(path: string, filename: string, fallbackErr: string): Promise<void> {
  const res = await authApi.authorizedFetch(path);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `${fallbackErr} (${res.status}).`);
  }
  const blob = await res.blob();
  triggerDownloadBlob(blob, filename);
}

export const adminDashboardApi = {
  getUsersReport(params: ReportFilterParams): Promise<UsersReportResponse> {
    return fetchJson<UsersReportResponse>(
      `/admin/dashboard/users-report${buildQuery(params)}`,
      'Chưa tổng hợp được báo cáo người dùng'
    );
  },

  getRevenueReport(params: ReportFilterParams): Promise<RevenueReportResponse> {
    return fetchJson<RevenueReportResponse>(
      `/admin/dashboard/revenue-report${buildQuery(params)}`,
      'Chưa tổng hợp được báo cáo doanh thu phí sàn'
    );
  },

  getItemDemandReport(params: ReportFilterParams): Promise<ItemDemandReportResponse> {
    return fetchJson<ItemDemandReportResponse>(
      `/admin/dashboard/item-demand-report${buildQuery(params)}`,
      'Chưa tổng hợp được thống kê mặt hàng tìm mua'
    );
  },

  getReturnsReport(params: ReportFilterParams): Promise<ReturnsReportResponse> {
    return fetchJson<ReturnsReportResponse>(
      `/admin/dashboard/returns-report${buildQuery(params)}`,
      'Chưa tổng hợp được báo cáo hoàn trả và khiếu nại'
    );
  },

  downloadUsersCsv(params: ReportFilterParams): Promise<void> {
    return downloadCsv(
      `/admin/dashboard/export/users${buildQuery(params)}`,
      'bao-cao-so-luong-nguoi-dung.csv',
      'Chưa xuất được tệp báo cáo người dùng'
    );
  },

  downloadRevenueCsv(params: ReportFilterParams): Promise<void> {
    return downloadCsv(
      `/admin/dashboard/export/revenue${buildQuery(params)}`,
      'bao-cao-doanh-thu-phi-san.csv',
      'Chưa xuất được tệp báo cáo doanh thu'
    );
  },

  downloadItemDemandCsv(params: ReportFilterParams): Promise<void> {
    return downloadCsv(
      `/admin/dashboard/export/searches${buildQuery(params)}`,
      'thong-ke-mat-hang-tim-mua-nhieu-it.csv',
      'Chưa xuất được tệp thống kê mặt hàng tìm mua'
    );
  },

  downloadCategoryReturnsCsv(
    categories?: string[],
    options?: {
      fromDate?: string;
      toDate?: string;
      timezone?: string;
      caseType?: 'ALL' | 'RETURN' | 'SYSTEM_ISSUE';
      cutoffAt?: string;
    }
  ): Promise<void> {
    return downloadCsv(
      `/admin/dashboard/export/returns${buildQuery({
        fromDate: options?.fromDate,
        toDate: options?.toDate,
        timezone: options?.timezone,
        caseType: options?.caseType,
        cutoffAt: options?.cutoffAt,
        categories,
      })}`,
      'thong-ke-hang-bi-tra-va-khieu-nai.csv',
      'Chưa xuất được tệp báo cáo hoàn trả'
    );
  },
};
