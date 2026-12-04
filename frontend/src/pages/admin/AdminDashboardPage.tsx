import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Badge, Button, DateTimePicker, InfoTooltip, LoadingSkeleton, PageHeader } from '../../shared/components';
import {
  adminDashboardApi,
  ItemDemandReportResponse,
  ItemDemandRow,
  ReportGranularity,
  ReturnsReportResponse,
  RevenueReportResponse,
  UsersReportResponse,
} from '../../features/management/adminDashboardApi';
import { AreaLineChart, DonutChart, DonutSlice } from '../../features/management/components/DashboardCharts';
import { formatPeriodFullLabel } from '../../features/management/components/dashboardFormatters';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import './admin-dashboard.css';

type DashboardTab = 'overview' | 'revenue' | 'users' | 'demand' | 'returns';
type DatePreset = '7D' | '30D' | 'THIS_MONTH' | 'THIS_QUARTER' | 'THIS_YEAR' | 'CUSTOM';
type DemandMetric = 'SEARCH' | 'INTERACTION' | 'PURCHASE';
type DemandDirection = 'MOST' | 'LEAST';
type RevenueChartSeries = 'FEE' | 'GMV';
type UsersChartSeries = 'ACTIVE' | 'NEW';

const ROLE_SERIES_COLORS: Record<string, string> = {
  BUYER_ONLY: 'var(--og-dash-series-1)',
  SELLER_ONLY: 'var(--og-dash-series-2)',
  BOTH_BUYER_AND_SELLER: 'var(--og-dash-series-3)',
  STAFF_OTHER: 'var(--og-dash-series-4)',
};

const ROLE_SHORT_LABELS: Record<string, string> = {
  BUYER_ONLY: 'Chỉ Người mua',
  SELLER_ONLY: 'Chỉ Người bán',
  BOTH_BUYER_AND_SELLER: 'Kiêm Mua & Bán',
  STAFF_OTHER: 'Quản trị & KTV',
};

const REPORT_TIMEZONE = 'Asia/Ho_Chi_Minh';

const DATE_PRESETS: Array<{
  id: Exclude<DatePreset, 'CUSTOM'>;
  label: string;
  defaultGranularity: ReportGranularity;
}> = [
    { id: '7D', label: '7 ngày', defaultGranularity: 'DAY' },
    { id: '30D', label: '30 ngày', defaultGranularity: 'DAY' },
    { id: 'THIS_MONTH', label: 'Tháng này', defaultGranularity: 'DAY' },
    { id: 'THIS_QUARTER', label: 'Quý này', defaultGranularity: 'WEEK' },
    { id: 'THIS_YEAR', label: 'Năm nay', defaultGranularity: 'MONTH' },
  ];

const GRANULARITY_OPTIONS: Array<{ id: ReportGranularity; label: string }> = [
  { id: 'DAY', label: 'Ngày' },
  { id: 'WEEK', label: 'Tuần' },
  { id: 'MONTH', label: 'Tháng' },
  { id: 'YEAR', label: 'Năm' },
];

const formatDateInTz = (date: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);

const formatDisplayDate = (isoDate: string): string => {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const formatCutoffTimestamp = (isoInstant: string | undefined, timeZone: string): string => {
  if (!isoInstant) return '';
  const d = new Date(isoInstant);
  if (Number.isNaN(d.getTime())) return isoInstant;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
};

const formatVnd = (value: number): string =>
  `${Math.round(value || 0).toLocaleString('vi-VN')} ₫`;

const formatCompactVnd = (value: number): string => {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}tỷ`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}tr`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(0)}k`;
  return `${Math.round(value)}`;
};

const computePresetRange = (
  preset: Exclude<DatePreset, 'CUSTOM'>,
  timeZone: string
): { from: string; to: string } => {
  const now = new Date();
  const to = formatDateInTz(now, timeZone);
  const [yearStr, monthStr] = to.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  if (preset === '7D') {
    const start = new Date(now);
    start.setDate(start.getDate() - 7);
    return { from: formatDateInTz(start, timeZone), to };
  }
  if (preset === '30D') {
    const start = new Date(now);
    start.setDate(start.getDate() - 30);
    return { from: formatDateInTz(start, timeZone), to };
  }
  if (preset === 'THIS_MONTH') {
    return { from: `${yearStr}-${monthStr}-01`, to };
  }
  if (preset === 'THIS_QUARTER') {
    const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
    const mm = String(quarterStartMonth).padStart(2, '0');
    return { from: `${year}-${mm}-01`, to };
  }
  return { from: `${year}-01-01`, to };
};

/** Delays showing a subtle background-refresh indicator so fast (<140ms) filter updates never flicker. */
function useDelayedPending(isPending: boolean, delayMs = 140): boolean {
  const [delayed, setDelayed] = useState(false);

  useEffect(() => {
    if (!isPending) {
      const resetTimer = window.setTimeout(() => setDelayed(false), 0);
      return () => window.clearTimeout(resetTimer);
    }
    const timer = window.setTimeout(() => setDelayed(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [isPending, delayMs]);

  return isPending && delayed;
}

export const AdminDashboardPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [granularity, setGranularity] = useState<ReportGranularity>('DAY');
  const [datePreset, setDatePreset] = useState<DatePreset>('30D');
  const [showCustomDates, setShowCustomDates] = useState<boolean>(false);

  const [fromDate, setFromDate] = useState<string>(() => computePresetRange('30D', REPORT_TIMEZONE).from);
  const [toDate, setToDate] = useState<string>(() => computePresetRange('30D', REPORT_TIMEZONE).to);

  // Header export popover
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  // Sub-chart toggles
  const [revenueSeriesMode, setRevenueSeriesMode] = useState<RevenueChartSeries>('FEE');
  const [usersSeriesMode, setUsersSeriesMode] = useState<UsersChartSeries>('ACTIVE');
  const [activeDemandMetric, setActiveDemandMetric] = useState<DemandMetric>('SEARCH');
  const [demandDirection, setDemandDirection] = useState<DemandDirection>('MOST');

  // UC78 Users state
  const [usersReport, setUsersReport] = useState<UsersReportResponse | null>(null);
  const [usersLoading, setUsersLoading] = useState<boolean>(true);
  const [usersError, setUsersError] = useState<string | null>(null);

  // UC79 Revenue state
  const [revenueReport, setRevenueReport] = useState<RevenueReportResponse | null>(null);
  const [revenueLoading, setRevenueLoading] = useState<boolean>(true);
  const [revenueError, setRevenueError] = useState<string | null>(null);

  // UC80 Item Demand state (decoupled category filter)
  const [demandReport, setDemandReport] = useState<ItemDemandReportResponse | null>(null);
  const [demandLoading, setDemandLoading] = useState<boolean>(true);
  const [demandError, setDemandError] = useState<string | null>(null);
  const [demandCategoryOptions, setDemandCategoryOptions] = useState<string[]>([]);
  const [demandSelectedCategories, setDemandSelectedCategories] = useState<Set<string>>(new Set());

  // UC81 Returns & Complaints state (decoupled category filter)
  const [reportCaseType, setReportCaseType] = useState<'ALL' | 'RETURN' | 'SYSTEM_ISSUE'>('ALL');
  const [returnsCategoryOptions, setReturnsCategoryOptions] = useState<string[]>([]);
  const [returnsSelectedCategories, setReturnsSelectedCategories] = useState<Set<string>>(new Set());
  const [appliedReturnsCategories, setAppliedReturnsCategories] = useState<string[] | undefined>(undefined);
  const [returnsReport, setReturnsReport] = useState<ReturnsReportResponse | null>(null);
  const [returnsLoading, setReturnsLoading] = useState<boolean>(true);
  const [returnsError, setReturnsError] = useState<string | null>(null);

  const [csvExportError, setCsvExportError] = useState<string | null>(null);

  const usersSeq = useRef(0);
  const revenueSeq = useRef(0);
  const demandSeq = useRef(0);
  const returnsSeq = useRef(0);

  const isDateRangeInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  // Close export popover on outside click / Escape
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const loadUsersReport = useCallback(async () => {
    if (isDateRangeInvalid) return;
    const seq = ++usersSeq.current;
    setUsersLoading(true);
    setUsersError(null);
    try {
      const res = await adminDashboardApi.getUsersReport({
        fromDate,
        toDate,
        timezone: REPORT_TIMEZONE,
        granularity,
      });
      if (seq !== usersSeq.current) return;
      setUsersReport(res);
    } catch (err) {
      if (seq !== usersSeq.current) return;
      setUsersReport(null);
      setUsersError(err instanceof Error && err.message ? err.message : 'Chưa tổng hợp được báo cáo người dùng.');
    } finally {
      if (seq === usersSeq.current) setUsersLoading(false);
    }
  }, [fromDate, toDate, granularity, isDateRangeInvalid]);

  const loadRevenueReport = useCallback(async () => {
    if (isDateRangeInvalid) return;
    const seq = ++revenueSeq.current;
    setRevenueLoading(true);
    setRevenueError(null);
    try {
      const res = await adminDashboardApi.getRevenueReport({
        fromDate,
        toDate,
        timezone: REPORT_TIMEZONE,
        granularity,
      });
      if (seq !== revenueSeq.current) return;
      setRevenueReport(res);
    } catch (err) {
      if (seq !== revenueSeq.current) return;
      setRevenueReport(null);
      setRevenueError(err instanceof Error && err.message ? err.message : 'Chưa tổng hợp được báo cáo doanh thu.');
    } finally {
      if (seq === revenueSeq.current) setRevenueLoading(false);
    }
  }, [fromDate, toDate, granularity, isDateRangeInvalid]);

  const loadDemandReport = useCallback(async () => {
    if (isDateRangeInvalid) return;
    const seq = ++demandSeq.current;
    setDemandLoading(true);
    setDemandError(null);
    try {
      const selectedList = demandSelectedCategories.size > 0 ? Array.from(demandSelectedCategories) : undefined;
      const res = await adminDashboardApi.getItemDemandReport({
        fromDate,
        toDate,
        timezone: REPORT_TIMEZONE,
        categories: selectedList,
        limit: 5,
      });
      if (seq !== demandSeq.current) return;
      if (!selectedList) {
        const demandCats = new Set<string>();
        [
          ...res.mostSearched,
          ...res.leastSearched,
          ...res.mostInteracted,
          ...res.leastInteracted,
          ...res.mostPurchased,
          ...res.leastPurchased,
        ].forEach((row) => {
          row.categories
            .split(',')
            .map((c) => c.trim())
            .filter((c) => c.length > 0 && c !== 'Chưa phân loại')
            .forEach((c) => demandCats.add(c));
        });
        if (demandCats.size > 0) {
          setDemandCategoryOptions((prev) => Array.from(new Set([...prev, ...demandCats])));
        }
      }
      setDemandReport(res);
    } catch (err) {
      if (seq !== demandSeq.current) return;
      setDemandReport(null);
      setDemandError(err instanceof Error && err.message ? err.message : 'Chưa tổng hợp được thống kê mặt hàng.');
    } finally {
      if (seq === demandSeq.current) setDemandLoading(false);
    }
  }, [fromDate, toDate, demandSelectedCategories, isDateRangeInvalid]);

  const loadReturnsReport = useCallback(async () => {
    if (isDateRangeInvalid) return;
    const seq = ++returnsSeq.current;
    setReturnsLoading(true);
    setReturnsError(null);
    try {
      const selectedList = returnsSelectedCategories.size > 0 ? Array.from(returnsSelectedCategories) : undefined;
      const res = await adminDashboardApi.getReturnsReport({
        fromDate,
        toDate,
        timezone: REPORT_TIMEZONE,
        caseType: reportCaseType,
        categories: selectedList,
      });
      if (seq !== returnsSeq.current) return;
      if (!selectedList) {
        const retCats = res.categoryBreakdown.map((r) => r.category);
        setReturnsCategoryOptions((prev) => Array.from(new Set([...prev, ...retCats])));
      }
      setAppliedReturnsCategories(selectedList);
      setReturnsReport(res);
    } catch (err) {
      if (seq !== returnsSeq.current) return;
      setReturnsReport(null);
      setReturnsError(
        err instanceof Error && err.message
          ? err.message
          : 'Chưa tổng hợp được dữ liệu hoàn trả và khiếu nại. Vui lòng thử lại.'
      );
    } finally {
      if (seq === returnsSeq.current) setReturnsLoading(false);
    }
  }, [fromDate, toDate, reportCaseType, returnsSelectedCategories, isDateRangeInvalid]);

  useEffect(() => {
    void loadUsersReport();
  }, [loadUsersReport]);

  useEffect(() => {
    void loadRevenueReport();
  }, [loadRevenueReport]);

  useEffect(() => {
    void loadDemandReport();
  }, [loadDemandReport]);

  useEffect(() => {
    void loadReturnsReport();
  }, [loadReturnsReport]);

  const handleRefreshAll = () => {
    setCsvExportError(null);
    void loadRevenueReport();
    void loadUsersReport();
    void loadDemandReport();
    void loadReturnsReport();
  };

  const handleSelectPreset = (preset: Exclude<DatePreset, 'CUSTOM'>) => {
    const presetConfig = DATE_PRESETS.find((p) => p.id === preset);
    const range = computePresetRange(preset, REPORT_TIMEZONE);
    setDatePreset(preset);
    setShowCustomDates(false);
    setFromDate(range.from);
    setToDate(range.to);
    if (presetConfig) {
      setGranularity(presetConfig.defaultGranularity);
    }
  };

  const handleToggleCustomDates = () => {
    setShowCustomDates((prev) => !prev);
    setDatePreset('CUSTOM');
  };

  // CSV Exports pinned to each report's exact snapshot (same filters, timezone, cutoffAt)
  const handleExportRevenue = async () => {
    if (!revenueReport || revenueLoading) return;
    setCsvExportError(null);
    setExportMenuOpen(false);
    try {
      await adminDashboardApi.downloadRevenueCsv({
        fromDate: revenueReport.fromDate,
        toDate: revenueReport.toDate,
        timezone: revenueReport.timezone,
        granularity: revenueReport.granularity,
        cutoffAt: revenueReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp báo cáo doanh thu. Số liệu hiện tại vẫn được giữ để bạn thử lại.');
    }
  };

  const handleExportUsers = async () => {
    if (!usersReport || usersLoading) return;
    setCsvExportError(null);
    setExportMenuOpen(false);
    try {
      await adminDashboardApi.downloadUsersCsv({
        fromDate: usersReport.fromDate,
        toDate: usersReport.toDate,
        timezone: usersReport.timezone,
        granularity: usersReport.granularity,
        cutoffAt: usersReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp báo cáo người dùng. Số liệu hiện tại vẫn được giữ để bạn thử lại.');
    }
  };

  const handleExportDemand = async () => {
    if (!demandReport || demandLoading) return;
    setCsvExportError(null);
    setExportMenuOpen(false);
    try {
      await adminDashboardApi.downloadItemDemandCsv({
        fromDate: demandReport.fromDate,
        toDate: demandReport.toDate,
        timezone: demandReport.timezone,
        categories: demandReport.selectedCategories.length > 0 ? demandReport.selectedCategories : undefined,
        limit: demandReport.limit,
        cutoffAt: demandReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp thống kê mặt hàng. Số liệu hiện tại vẫn được giữ để bạn thử lại.');
    }
  };

  const handleExportReturns = async () => {
    if (!returnsReport || returnsLoading) return;
    setCsvExportError(null);
    setExportMenuOpen(false);
    try {
      await adminDashboardApi.downloadCategoryReturnsCsv(appliedReturnsCategories, {
        fromDate: returnsReport.fromDate,
        toDate: returnsReport.toDate,
        timezone: returnsReport.timezone,
        caseType: returnsReport.caseTypeFilter,
        cutoffAt: returnsReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp báo cáo hoàn trả. Số liệu hiện tại vẫn được giữ để bạn thử lại.');
    }
  };

  const toggleDemandCategory = (cat: string) => {
    setDemandSelectedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const toggleReturnsCategory = (cat: string) => {
    setReturnsSelectedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  // Derived data & non-flickering loading states (stale-while-revalidate)
  const anyLoading = revenueLoading || usersLoading || demandLoading || returnsLoading;
  const isRevenueInitial = revenueLoading && !revenueReport && !revenueError;
  const isUsersInitial = usersLoading && !usersReport && !usersError;
  const isDemandInitial = demandLoading && !demandReport && !demandError;
  const isReturnsInitial = returnsLoading && !returnsReport && !returnsError;

  const showAnyProgress = useDelayedPending(anyLoading);
  const showRevenueRefresh = useDelayedPending(revenueLoading && Boolean(revenueReport));
  const showUsersRefresh = useDelayedPending(usersLoading && Boolean(usersReport));
  const showDemandRefresh = useDelayedPending(demandLoading && Boolean(demandReport));
  const showReturnsRefresh = useDelayedPending(returnsLoading && Boolean(returnsReport));

  const handleSelectTab = (nextTab: DashboardTab) => {
    startTransition(() => {
      setActiveTab(nextTab);
    });
  };

  const activeCutoff =
    revenueReport?.cutoffAt || usersReport?.cutoffAt || demandReport?.cutoffAt || returnsReport?.cutoffAt;

  const revenueChartPoints = useMemo(() => {
    if (!revenueReport) return [];
    return revenueReport.series.map((s) =>
      revenueSeriesMode === 'FEE'
        ? {
          label: s.periodLabel,
          value: s.totalFeeVnd,
          secondaryText: `${s.receiptCount} biên lai · Ban đầu ${formatVnd(s.initialFeeVnd)}`,
        }
        : {
          label: s.periodLabel,
          value: s.gmvVnd,
          secondaryText: `${s.orderCount} đơn đã thanh toán`,
        }
    );
  }, [revenueReport, revenueSeriesMode]);

  const usersChartPoints = useMemo(() => {
    if (!usersReport) return [];
    return usersReport.series.map((s) =>
      usersSeriesMode === 'ACTIVE'
        ? {
          label: s.periodLabel,
          value: s.activeUsersAtPeriodEnd,
          secondaryText: `Mới trong kỳ: +${s.newUsers}`,
        }
        : {
          label: s.periodLabel,
          value: s.newUsers,
          secondaryText: `Tổng cuối kỳ: ${s.activeUsersAtPeriodEnd}`,
        }
    );
  }, [usersReport, usersSeriesMode]);

  const roleDonutSlices: DonutSlice[] = useMemo(() => {
    if (!usersReport) return [];
    return usersReport.roleBreakdown.map((slice) => ({
      id: slice.groupCode,
      label: ROLE_SHORT_LABELS[slice.groupCode] || slice.label,
      value: slice.count,
      percentage: slice.percentage,
      color: ROLE_SERIES_COLORS[slice.groupCode] || 'var(--og-dash-series-4)',
    }));
  }, [usersReport]);

  const activeDemandMost: ItemDemandRow[] =
    activeDemandMetric === 'SEARCH'
      ? demandReport?.mostSearched ?? []
      : activeDemandMetric === 'INTERACTION'
        ? demandReport?.mostInteracted ?? []
        : demandReport?.mostPurchased ?? [];

  const activeDemandLeast: ItemDemandRow[] =
    activeDemandMetric === 'SEARCH'
      ? demandReport?.leastSearched ?? []
      : activeDemandMetric === 'INTERACTION'
        ? demandReport?.leastInteracted ?? []
        : demandReport?.leastPurchased ?? [];

  const activeDemandRows = demandDirection === 'MOST' ? activeDemandMost : activeDemandLeast;

  const getDemandMetricVal = (row: ItemDemandRow): number =>
    activeDemandMetric === 'SEARCH'
      ? row.searchCount
      : activeDemandMetric === 'INTERACTION'
        ? row.interactionCount
        : row.purchaseCount;

  const maxDemandMostVal = Math.max(...activeDemandMost.map(getDemandMetricVal), 1);
  const maxDemandTableVal = Math.max(...activeDemandRows.map(getDemandMetricVal), 1);

  const categoryReturns = useMemo(() => {
    const raw = returnsReport?.categoryBreakdown ?? [];
    return [...raw].sort((a, b) => b.totalOrders - a.totalOrders);
  }, [returnsReport]);
  const maxCategoryCases = Math.max(...categoryReturns.map((c) => c.totalOrders), 1);
  const openPendingCount = returnsReport?.openPendingCount ?? 0;

  const rejectedOrWithdrawnCount =
    (returnsReport?.returnRejectedCount ?? 0) + (returnsReport?.returnWithdrawnCount ?? 0);
  const systemIssueTotalCount =
    (returnsReport?.systemIssueConfirmedCount ?? 0) + (returnsReport?.systemIssueRejectedCount ?? 0);

  const usersTooltipCopy = usersReport?.historyAvailableFrom
    ? `Tổng tài khoản đang hoạt động tính đến thời điểm chốt. Tài khoản vừa mua vừa bán chỉ được đếm 1 lần; tài khoản đã khóa hoặc ngừng hoạt động không tính vào tổng. Lịch sử biến động trạng thái được ghi nhận từ ${formatCutoffTimestamp(usersReport.historyAvailableFrom, REPORT_TIMEZONE)}.`
    : 'Tổng tài khoản đang hoạt động tính đến thời điểm chốt. Tài khoản vừa mua vừa bán chỉ được đếm 1 lần; tài khoản đã khóa hoặc ngừng hoạt động không tính vào tổng.';

  const demandTooltipCopy = demandReport?.dataTrackingSince
    ? `Tách riêng 3 chỉ số độc lập: Lượt tìm kiếm, Lượt tương tác (xem chi tiết) và Lượt mua (đơn đã thanh toán). Nhóm ít nhất gồm cả sản phẩm đang bán có 0 lượt; sản phẩm thuộc nhiều danh mục chỉ đếm 1 lần. Dữ liệu sự kiện ghi nhận từ ${formatCutoffTimestamp(demandReport.dataTrackingSince, REPORT_TIMEZONE)}.`
    : 'Tách riêng 3 chỉ số độc lập: Lượt tìm kiếm, Lượt tương tác (xem chi tiết) và Lượt mua (đơn đã thanh toán). Nhóm ít nhất gồm cả sản phẩm đang bán có 0 lượt; sản phẩm thuộc nhiều danh mục chỉ đếm 1 lần.';

  const initialFeeShare =
    revenueReport && revenueReport.totalFeeRevenueVnd > 0
      ? Math.round((revenueReport.initialFeeRevenueVnd / revenueReport.totalFeeRevenueVnd) * 100)
      : 0;
  const supplementaryFeeShare =
    revenueReport && revenueReport.totalFeeRevenueVnd > 0 ? 100 - initialFeeShare : 0;

  return (
    <div className="og-dash">
      {/* Page Header */}
      <PageHeader
        title="Tổng quan doanh thu"
        description="Theo dõi doanh thu phí sàn, tăng trưởng người dùng, nhu cầu mặt hàng và tình hình hoàn trả."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshAll}
              disabled={anyLoading || isDateRangeInvalid}
            >
              <ConsoleIcons.Refresh size={15} />
              <span>Làm mới</span>
            </Button>

            <div className="og-dash-menu-wrap" ref={exportMenuRef}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
              >
                <ConsoleIcons.Download size={15} />
                <span>Xuất CSV</span>
              </Button>
              {exportMenuOpen && (
                <div className="og-dash-menu" role="menu" aria-label="Chọn báo cáo xuất CSV">
                  <div className="og-dash-menu__title">Kết xuất theo bộ lọc hiện tại</div>
                  <button
                    type="button"
                    role="menuitem"
                    className="og-dash-menu__item"
                    disabled={!revenueReport || revenueLoading}
                    onClick={() => void handleExportRevenue()}
                  >
                    <span>Doanh thu phí sàn</span>
                    <ConsoleIcons.Download size={14} />
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="og-dash-menu__item"
                    disabled={!usersReport || usersLoading}
                    onClick={() => void handleExportUsers()}
                  >
                    <span>Số lượng người dùng</span>
                    <ConsoleIcons.Download size={14} />
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="og-dash-menu__item"
                    disabled={!demandReport || demandLoading}
                    onClick={() => void handleExportDemand()}
                  >
                    <span>Mặt hàng tìm mua</span>
                    <ConsoleIcons.Download size={14} />
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="og-dash-menu__item"
                    disabled={!returnsReport || returnsLoading}
                    onClick={() => void handleExportReturns()}
                  >
                    <span>Hoàn trả &amp; khiếu nại</span>
                    <ConsoleIcons.Download size={14} />
                  </button>
                </div>
              )}
            </div>
          </>
        }
      />

      {/* Unified Filter & Snapshot Meta Toolbar */}
      <section className="og-dash-toolbar" data-testid="admin-report-shared-filters" aria-label="Bộ lọc thời gian báo cáo">
        <div className={`og-dash-progress-track ${showAnyProgress ? 'is-active' : ''}`} aria-hidden="true">
          <div className="og-dash-progress-bar" />
        </div>
        <div className="og-dash-toolbar__row">
          <div className="og-dash-toolbar__group">
            <span className="og-dash-toolbar__label">Khoảng thời gian</span>
            <div className="og-dash-segmented" role="group" aria-label="Chọn nhanh khoảng thời gian">
              {DATE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`og-dash-segmented__btn ${datePreset === preset.id ? 'is-active' : ''}`}
                  aria-pressed={datePreset === preset.id}
                  onClick={() => handleSelectPreset(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                className={`og-dash-segmented__btn ${datePreset === 'CUSTOM' || showCustomDates ? 'is-active' : ''}`}
                aria-pressed={datePreset === 'CUSTOM' || showCustomDates}
                onClick={handleToggleCustomDates}
              >
                Tùy chỉnh
              </button>
            </div>
          </div>

          <div className="og-dash-toolbar__group">
            <span className="og-dash-toolbar__label">Chia biểu đồ theo</span>
            <div className="og-dash-segmented" role="group" aria-label="Kỳ tổng hợp">
              {GRANULARITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`og-dash-segmented__btn ${granularity === opt.id ? 'is-active' : ''}`}
                  aria-pressed={granularity === opt.id}
                  onClick={() => setGranularity(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={`og-dash-dates-collapse ${showCustomDates ? 'is-open' : ''}`} aria-hidden={!showCustomDates}>
          <div className="og-dash-dates-collapse__inner">
            <div className="og-dash-dates">
              <div className="og-dash-date-field">
                <DateTimePicker
                  id="dash-from-date"
                  timeZone={REPORT_TIMEZONE}
                  label="Từ ngày"
                  mode="date"
                  size="sm"
                  value={fromDate}
                  max={toDate || undefined}
                  disabled={!showCustomDates}
                  onChange={(next) => {
                    setDatePreset('CUSTOM');
                    setFromDate(next);
                  }}
                />
              </div>
              <div className="og-dash-date-field">
                <DateTimePicker
                  id="dash-to-date"
                  timeZone={REPORT_TIMEZONE}
                  label="Đến ngày"
                  mode="date"
                  size="sm"
                  value={toDate}
                  min={fromDate || undefined}
                  disabled={!showCustomDates}
                  onChange={(next) => {
                    setDatePreset('CUSTOM');
                    setToDate(next);
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="og-dash-meta">
          <span>
            Kỳ báo cáo: <strong>{formatDisplayDate(fromDate)} – {formatDisplayDate(toDate)}</strong>
          </span>
          {activeCutoff && (
            <span data-testid="admin-report-snapshot-meta">
              Chốt số liệu lúc {formatCutoffTimestamp(activeCutoff, REPORT_TIMEZONE)}
            </span>
          )}
        </div>
      </section>

      {isDateRangeInvalid && (
        <Alert type="warning">
          Khoảng thời gian chưa hợp lệ: ngày bắt đầu không được lớn hơn ngày kết thúc. Vui lòng chọn lại.
        </Alert>
      )}

      {csvExportError && <Alert type="danger">{csvExportError}</Alert>}

      {/* Tier 1 — Executive KPI Strip (read-only summary metrics; tab bar below drives navigation) */}
      <section className="og-dash-kpi-grid" aria-label="Chỉ số tổng quan">
        {/* KPI 1: Platform Listing Fee Revenue */}
        <article className="og-dash-kpi og-dash-kpi--primary">
          <div className="og-dash-kpi__head">
            <span className="og-dash-kpi__label">
              Doanh thu phí sàn
              <InfoTooltip
                ariaLabel="Định nghĩa doanh thu phí sàn"
                content="Chỉ tính phí đăng tin ban đầu và phí bổ sung đã thu thành công trong kỳ. Không tính phí chờ/lỗi, GMV đơn hàng hay tiền đang giữ ký quỹ."
              />
            </span>
          </div>
          {isRevenueInitial ? (
            <div className="og-dash-kpi__body">
              <LoadingSkeleton type="text" height={28} width="70%" />
              <LoadingSkeleton type="text" height={16} width="52%" />
            </div>
          ) : revenueError ? (
            <div className="og-dash-kpi__error" data-testid="uc79-kpi-error">Không tải được dữ liệu</div>
          ) : revenueReport ? (
            <div className={`og-dash-kpi__body ${showRevenueRefresh ? 'is-refreshing' : ''}`}>
              <div className="og-dash-kpi__value" data-testid="uc79-total-fee">
                {formatVnd(revenueReport.totalFeeRevenueVnd)}
              </div>
              <div className="og-dash-kpi__sub">
                <Badge variant={revenueReport.revenueChangePercent < 0 ? 'danger' : 'success'}>
                  {revenueReport.trendLabel}
                </Badge>
                <span>{revenueReport.receiptCount} biên lai</span>
              </div>
            </div>
          ) : null}
        </article>

        {/* KPI 2: GMV & Escrow */}
        <article className="og-dash-kpi">
          <div className="og-dash-kpi__head">
            <span className="og-dash-kpi__label">
              Giá trị giao dịch (GMV)
              <InfoTooltip
                ariaLabel="Định nghĩa GMV và ký quỹ"
                content="Tổng giá trị hàng hóa trên các đơn đã thanh toán và số tiền đang giữ tại Escrow. Đây là dòng tiền giao dịch, không phải doanh thu phí sàn."
              />
            </span>
          </div>
          {isRevenueInitial ? (
            <div className="og-dash-kpi__body">
              <LoadingSkeleton type="text" height={28} width="68%" />
              <LoadingSkeleton type="text" height={16} width="60%" />
            </div>
          ) : revenueError ? (
            <div className="og-dash-kpi__error">Không tải được dữ liệu</div>
          ) : revenueReport ? (
            <div className={`og-dash-kpi__body ${showRevenueRefresh ? 'is-refreshing' : ''}`}>
              <div className="og-dash-kpi__value" data-testid="uc79-total-gmv">
                {formatVnd(revenueReport.totalGmvVnd)}
              </div>
              <div className="og-dash-kpi__sub">
                <span data-testid="uc79-escrow-balance">Escrow: {formatVnd(revenueReport.escrowBalanceVnd)}</span>
                <span>· {revenueReport.paidOrderCount} đơn</span>
              </div>
            </div>
          ) : null}
        </article>

        {/* KPI 3: Active Users */}
        <article className="og-dash-kpi">
          <div className="og-dash-kpi__head">
            <span className="og-dash-kpi__label">
              Tài khoản hoạt động
              <InfoTooltip ariaLabel="Định nghĩa tài khoản hoạt động" content={usersTooltipCopy} />
            </span>
          </div>
          {isUsersInitial ? (
            <div className="og-dash-kpi__body">
              <LoadingSkeleton type="text" height={28} width="50%" />
              <LoadingSkeleton type="text" height={16} width="65%" />
            </div>
          ) : usersError ? (
            <div className="og-dash-kpi__error" data-testid="uc78-kpi-error">Không tải được dữ liệu</div>
          ) : usersReport ? (
            <div className={`og-dash-kpi__body ${showUsersRefresh ? 'is-refreshing' : ''}`}>
              <div className="og-dash-kpi__value" data-testid="uc78-total-active">
                {usersReport.totalActiveUsers.toLocaleString('vi-VN')}
              </div>
              <div className="og-dash-kpi__sub">
                <span>+{usersReport.newActiveUsersInPeriod.toLocaleString('vi-VN')} mới trong kỳ</span>
                <span>· {usersReport.inactiveOrSuspendedCount} khóa/ngừng</span>
              </div>
            </div>
          ) : null}
        </article>

        {/* KPI 4: Returns & Complaints */}
        <article className="og-dash-kpi">
          <div className="og-dash-kpi__head">
            <span className="og-dash-kpi__label">
              Hoàn trả &amp; khiếu nại
              <InfoTooltip
                ariaLabel="Định nghĩa hồ sơ hoàn trả"
                content="Số hồ sơ trả hàng và khiếu nại hệ thống đã xử lý xong trong kỳ. Hồ sơ đang mở cuối kỳ được theo dõi riêng để hỗ trợ điều phối SLA."
              />
            </span>
          </div>
          {isReturnsInitial ? (
            <div className="og-dash-kpi__body">
              <LoadingSkeleton type="text" height={28} width="55%" />
              <LoadingSkeleton type="text" height={16} width="58%" />
            </div>
          ) : returnsError ? (
            <div className="og-dash-kpi__error" data-testid="uc81-kpi-error">Không tải được dữ liệu</div>
          ) : returnsReport ? (
            <div className={`og-dash-kpi__body ${showReturnsRefresh ? 'is-refreshing' : ''}`}>
              <div className="og-dash-kpi__value" data-testid="uc81-total-resolved">
                {returnsReport.totalResolvedCases.toLocaleString('vi-VN')}
              </div>
              <div className="og-dash-kpi__sub">
                <span>đã chốt</span>
                <span>·</span>
                <Badge variant={openPendingCount > 0 ? 'warning' : 'neutral'} data-testid="uc81-open-pending">
                  {openPendingCount} đang mở
                </Badge>
              </div>
            </div>
          ) : null}
        </article>
      </section>

      {/* Tier 2 — Workspace Tabs */}
      <div className="og-dash-tabs" role="tablist" aria-label="Phân nhóm báo cáo quản trị">
        {(
          [
            ['overview', 'Tổng quan'],
            ['revenue', 'Doanh thu'],
            ['users', 'Người dùng'],
            ['demand', 'Mặt hàng'],
            ['returns', 'Hoàn trả & Khiếu nại'],
          ] as Array<[DashboardTab, string]>
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            role="tab"
            className="og-dash-tab"
            aria-selected={activeTab === tabId}
            onClick={() => handleSelectTab(tabId)}
          >
            <span>{label}</span>
            {tabId === 'returns' && openPendingCount > 0 && (
              <span className="og-dash-tab__pill">{openPendingCount}</span>
            )}
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: OVERVIEW ==================== */}
      {activeTab === 'overview' && (
        <div className="og-dash-tabpanel" key="tab-overview">
          <div className="og-dash-grid-main">
            {/* Revenue Trend Preview */}
            <section className="og-dash-panel" aria-labelledby="overview-revenue-heading">
              <div className={`og-dash-progress-track ${showRevenueRefresh ? 'is-active' : ''}`} aria-hidden="true">
                <div className="og-dash-progress-bar" />
              </div>
              <div className="og-dash-panel__head">
                <div className="og-dash-panel__title-wrap">
                  <h2 id="overview-revenue-heading" className="og-dash-panel__title">
                    Xu hướng doanh thu
                  </h2>
                </div>
                <div className="og-dash-panel__actions">
                  <div className="og-dash-segmented" role="group" aria-label="Chỉ số biểu đồ doanh thu">
                    <button
                      type="button"
                      className={`og-dash-segmented__btn ${revenueSeriesMode === 'FEE' ? 'is-active' : ''}`}
                      onClick={() => setRevenueSeriesMode('FEE')}
                    >
                      Phí sàn
                    </button>
                    <button
                      type="button"
                      className={`og-dash-segmented__btn ${revenueSeriesMode === 'GMV' ? 'is-active' : ''}`}
                      onClick={() => setRevenueSeriesMode('GMV')}
                    >
                      GMV
                    </button>
                  </div>
                  <button type="button" className="og-dash-link-btn" onClick={() => handleSelectTab('revenue')}>
                    Chi tiết
                    <ConsoleIcons.ChevronRight size={14} />
                  </button>
                </div>
              </div>

              <div className={`og-dash-panel__body ${showRevenueRefresh ? 'is-refreshing' : ''}`}>
                {isRevenueInitial ? (
                  <LoadingSkeleton type="rect" height={210} />
                ) : revenueError ? (
                  <Alert type="danger" data-testid="uc79-error">
                    {revenueError}{' '}
                    <button type="button" className="og-dash-link-btn" onClick={() => void loadRevenueReport()}>
                      Thử lại
                    </button>
                  </Alert>
                ) : revenueReport && revenueReport.totalFeeRevenueVnd === 0 && revenueReport.totalGmvVnd === 0 ? (
                  <div className="og-dash-empty" data-testid="uc79-empty">
                    <strong>Chưa phát sinh doanh thu trong kỳ đã chọn</strong>
                    <p>Chưa có biên lai thu phí đăng tin hoặc đơn thanh toán trong khoảng thời gian này.</p>
                  </div>
                ) : (
                  <AreaLineChart
                    points={revenueChartPoints}
                    ariaLabel={revenueSeriesMode === 'FEE' ? 'Biểu đồ doanh thu phí sàn theo kỳ' : 'Biểu đồ GMV theo kỳ'}
                    strokeColor={
                      revenueSeriesMode === 'FEE'
                        ? 'var(--og-dash-chart-primary)'
                        : 'var(--og-dash-chart-secondary)'
                    }
                    formatValue={formatVnd}
                    formatAxisValue={formatCompactVnd}
                  />
                )}
              </div>
            </section>

            {/* User Role Structure Donut */}
            <section className="og-dash-panel" aria-labelledby="overview-users-heading">
              <div className={`og-dash-progress-track ${showUsersRefresh ? 'is-active' : ''}`} aria-hidden="true">
                <div className="og-dash-progress-bar" />
              </div>
              <div className="og-dash-panel__head">
                <div className="og-dash-panel__title-wrap">
                  <h2 id="overview-users-heading" className="og-dash-panel__title">
                    Cơ cấu tài khoản
                  </h2>
                </div>
                <button type="button" className="og-dash-link-btn" onClick={() => handleSelectTab('users')}>
                  Chi tiết
                  <ConsoleIcons.ChevronRight size={14} />
                </button>
              </div>

              <div className={`og-dash-panel__body ${showUsersRefresh ? 'is-refreshing' : ''}`}>
                {isUsersInitial ? (
                  <LoadingSkeleton type="rect" height={210} />
                ) : usersError ? (
                  <Alert type="danger" data-testid="uc78-error">
                    {usersError}{' '}
                    <button type="button" className="og-dash-link-btn" onClick={() => void loadUsersReport()}>
                      Thử lại
                    </button>
                  </Alert>
                ) : usersReport ? (
                  <DonutChart
                    slices={roleDonutSlices}
                    totalLabel="Hoạt động"
                    totalValue={usersReport.totalActiveUsers}
                    ariaLabel="Biểu đồ tròn cơ cấu tài khoản hoạt động theo nhóm vai trò"
                  />
                ) : null}
              </div>
            </section>
          </div>

          <div className="og-dash-grid-two">
            {/* Top Demand Preview (BarList) */}
            <section className="og-dash-panel" aria-labelledby="overview-demand-heading">
              <div className={`og-dash-progress-track ${showDemandRefresh ? 'is-active' : ''}`} aria-hidden="true">
                <div className="og-dash-progress-bar" />
              </div>
              <div className="og-dash-panel__head">
                <div className="og-dash-panel__title-wrap">
                  <h2 id="overview-demand-heading" className="og-dash-panel__title">
                    Mặt hàng nổi bật
                  </h2>
                </div>
                <div className="og-dash-panel__actions">
                  <div className="og-dash-segmented" role="group" aria-label="Chọn chỉ số mặt hàng nổi bật">
                    {(
                      [
                        ['SEARCH', 'Tìm kiếm'],
                        ['INTERACTION', 'Xem'],
                        ['PURCHASE', 'Mua'],
                      ] as Array<[DemandMetric, string]>
                    ).map(([metric, label]) => (
                      <button
                        key={metric}
                        type="button"
                        className={`og-dash-segmented__btn ${activeDemandMetric === metric ? 'is-active' : ''}`}
                        onClick={() => setActiveDemandMetric(metric)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="og-dash-link-btn" onClick={() => handleSelectTab('demand')}>
                    Bảng đầy đủ
                    <ConsoleIcons.ChevronRight size={14} />
                  </button>
                </div>
              </div>

              <div className={`og-dash-panel__body ${showDemandRefresh ? 'is-refreshing' : ''}`}>
                {isDemandInitial ? (
                  <LoadingSkeleton type="text" count={5} height={36} />
                ) : demandError ? (
                  <Alert type="danger" data-testid="uc80-error">
                    {demandError}
                  </Alert>
                ) : activeDemandMost.length === 0 ? (
                  <div className="og-dash-empty">
                    <strong>Chưa có lượt phát sinh trong kỳ</strong>
                    <p>Mở tab Mặt hàng để xem danh sách ít quan tâm hoặc thay đổi bộ lọc thời gian.</p>
                  </div>
                ) : (
                  <div className="og-dash-barlist" data-testid="overview-demand-list">
                    {activeDemandMost.slice(0, 5).map((row) => {
                      const count = getDemandMetricVal(row);
                      const pct = Math.round((count / maxDemandMostVal) * 100);
                      return (
                        <div key={row.productId} className="og-dash-barlist__row">
                          <div className="og-dash-barlist__fill" style={{ width: `${pct}%` }} />
                          <div className="og-dash-barlist__text">
                            <span className="og-dash-barlist__name">{row.productTitle}</span>
                            <span className="og-dash-barlist__sub">{row.categories}</span>
                          </div>
                          <span className="og-dash-barlist__metric">{count.toLocaleString('vi-VN')}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Returns Hotspots Preview (BarList) */}
            <section className="og-dash-panel" aria-labelledby="overview-returns-heading">
              <div className={`og-dash-progress-track ${showReturnsRefresh ? 'is-active' : ''}`} aria-hidden="true">
                <div className="og-dash-progress-bar" />
              </div>
              <div className="og-dash-panel__head">
                <div className="og-dash-panel__title-wrap">
                  <h2 id="overview-returns-heading" className="og-dash-panel__title">
                    Hoàn trả theo danh mục
                  </h2>
                </div>
                <button type="button" className="og-dash-link-btn" onClick={() => handleSelectTab('returns')}>
                  Chi tiết
                  <ConsoleIcons.ChevronRight size={14} />
                </button>
              </div>

              <div className={`og-dash-panel__body ${showReturnsRefresh ? 'is-refreshing' : ''}`}>
                {isReturnsInitial ? (
                  <LoadingSkeleton type="text" count={5} height={36} />
                ) : returnsError ? (
                  <Alert type="danger" data-testid="uc81-error">
                    {returnsError}
                  </Alert>
                ) : returnsReport && returnsReport.totalResolvedCases === 0 ? (
                  <div className="og-dash-empty" data-testid="uc81-empty">
                    <strong>Chưa có dữ liệu phát sinh trong kỳ đã chọn</strong>
                    <p>Hồ sơ đang chờ cuối kỳ: {openPendingCount}</p>
                  </div>
                ) : (
                  <div className="og-dash-barlist" data-testid="overview-returns-list">
                    {categoryReturns.slice(0, 5).map((row) => {
                      const pct = Math.round((row.totalOrders / maxCategoryCases) * 100);
                      return (
                        <div key={row.category} className="og-dash-barlist__row">
                          <div className="og-dash-barlist__fill og-dash-barlist__fill--danger" style={{ width: `${pct}%` }} />
                          <div className="og-dash-barlist__text">
                            <span className="og-dash-barlist__name">{row.category}</span>
                            <span className="og-dash-barlist__sub">
                              Trả hàng: {row.returnCount} · Khiếu nại HT: {row.complaintCount}
                            </span>
                          </div>
                          <span className="og-dash-barlist__metric">
                            {row.totalOrders} ({row.returnRate})
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: REVENUE DETAIL (UC79) ==================== */}
      {activeTab === 'revenue' && (
        <div className="og-dash-tabpanel" key="tab-revenue">
        <section className="og-dash-panel" data-testid="uc79-revenue-section" aria-labelledby="tab-revenue-heading">
          <div className={`og-dash-progress-track ${showRevenueRefresh ? 'is-active' : ''}`} aria-hidden="true">
            <div className="og-dash-progress-bar" />
          </div>
          <div className="og-dash-panel__head">
            <div className="og-dash-panel__title-wrap">
              <h2 id="tab-revenue-heading" className="og-dash-panel__title">
                Chi tiết doanh thu phí sàn
              </h2>
              <InfoTooltip
                ariaLabel="Giải thích cơ cấu doanh thu"
                content="Doanh thu sàn chỉ gồm phí đăng tin ban đầu và phí bổ sung đã xác nhận thu thành công. Các đơn giảm giá, hủy hoặc hoàn tiền đơn hàng không làm hoàn phí đăng tin."
              />
            </div>
            <div className="og-dash-panel__actions">
              <div className="og-dash-segmented" role="group" aria-label="Chuyển đổi chuỗi biểu đồ doanh thu">
                <button
                  type="button"
                  className={`og-dash-segmented__btn ${revenueSeriesMode === 'FEE' ? 'is-active' : ''}`}
                  onClick={() => setRevenueSeriesMode('FEE')}
                >
                  Phí sàn
                </button>
                <button
                  type="button"
                  className={`og-dash-segmented__btn ${revenueSeriesMode === 'GMV' ? 'is-active' : ''}`}
                  onClick={() => setRevenueSeriesMode('GMV')}
                >
                  GMV
                </button>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExportRevenue()}
                disabled={!revenueReport || revenueLoading}
              >
                <ConsoleIcons.Download size={15} />
                <span>Xuất CSV doanh thu</span>
              </Button>
            </div>
          </div>

          <div className={`og-dash-panel__body ${showRevenueRefresh ? 'is-refreshing' : ''}`}>
          {isRevenueInitial ? (
            <LoadingSkeleton type="rect" height={240} />
          ) : revenueError ? (
            <Alert type="danger" data-testid="uc79-error">
              {revenueError}{' '}
              <button type="button" className="og-dash-link-btn" onClick={() => void loadRevenueReport()}>
                Thử lại
              </button>
            </Alert>
          ) : revenueReport ? (
            <>
              <div className="og-dash-stat-strip">
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Phí đăng ban đầu</span>
                  <strong className="og-dash-stat__val">{formatVnd(revenueReport.initialFeeRevenueVnd)}</strong>
                  <span className="og-dash-stat__meta">{initialFeeShare}% tổng doanh thu phí</span>
                </div>
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Phí bổ sung</span>
                  <strong className="og-dash-stat__val">{formatVnd(revenueReport.supplementaryFeeRevenueVnd)}</strong>
                  <span className="og-dash-stat__meta">{supplementaryFeeShare}% tổng doanh thu phí</span>
                </div>
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Biên lai đã thu</span>
                  <strong className="og-dash-stat__val">{revenueReport.receiptCount.toLocaleString('vi-VN')}</strong>
                  <span className="og-dash-stat__meta">{revenueReport.paidOrderCount} đơn thanh toán trong kỳ</span>
                </div>
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Tiền đang giữ (Escrow)</span>
                  <strong className="og-dash-stat__val">{formatVnd(revenueReport.escrowBalanceVnd)}</strong>
                  <span className="og-dash-stat__meta">Không tính vào doanh thu sàn</span>
                </div>
              </div>

              {revenueReport.totalFeeRevenueVnd === 0 && revenueReport.totalGmvVnd === 0 ? (
                <div className="og-dash-empty" data-testid="uc79-empty">
                  <strong>Chưa có biên lai thu phí hoặc đơn thanh toán trong kỳ</strong>
                  <p>Thử mở rộng khoảng thời gian để xem lịch sử doanh thu.</p>
                </div>
              ) : (
                <>
                  <AreaLineChart
                    points={revenueChartPoints}
                    ariaLabel={
                      revenueSeriesMode === 'FEE' ? 'Biểu đồ doanh thu phí sàn theo kỳ' : 'Biểu đồ GMV theo kỳ'
                    }
                    strokeColor={
                      revenueSeriesMode === 'FEE'
                        ? 'var(--og-dash-chart-primary)'
                        : 'var(--og-dash-chart-secondary)'
                    }
                    formatValue={formatVnd}
                    formatAxisValue={formatCompactVnd}
                    height={240}
                  />

                  <div className="og-dash-table-wrap">
                    <table className="og-dash-table">
                      <thead>
                        <tr>
                          <th>Kỳ</th>
                          <th className="is-num">Phí ban đầu</th>
                          <th className="is-num">Phí bổ sung</th>
                          <th className="is-num">Tổng phí sàn</th>
                          <th className="is-num">Biên lai</th>
                          <th className="is-num">GMV (tham khảo)</th>
                          <th className="is-num">Đơn hàng</th>
                        </tr>
                      </thead>
                      <tbody>
                        {revenueReport.series.map((row) => (
                          <tr key={row.periodLabel}>
                            <td><strong>{formatPeriodFullLabel(row.periodLabel)}</strong></td>
                            <td className="is-num">{formatVnd(row.initialFeeVnd)}</td>
                            <td className="is-num">{formatVnd(row.supplementaryFeeVnd)}</td>
                            <td className="is-num is-highlight">{formatVnd(row.totalFeeVnd)}</td>
                            <td className="is-num">{row.receiptCount}</td>
                            <td className="is-num">{formatVnd(row.gmvVnd)}</td>
                            <td className="is-num">{row.orderCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          ) : null}
          </div>
        </section>
        </div>
      )}

      {/* ==================== TAB 3: USERS DETAIL (UC78) ==================== */}
      {activeTab === 'users' && (
        <div className="og-dash-tabpanel" key="tab-users">
        <section className="og-dash-panel" data-testid="uc78-users-section" aria-labelledby="tab-users-heading">
          <div className={`og-dash-progress-track ${showUsersRefresh ? 'is-active' : ''}`} aria-hidden="true">
            <div className="og-dash-progress-bar" />
          </div>
          <div className="og-dash-panel__head">
            <div className="og-dash-panel__title-wrap">
              <h2 id="tab-users-heading" className="og-dash-panel__title">
                Tăng trưởng &amp; cơ cấu tài khoản hoạt động
              </h2>
              <InfoTooltip ariaLabel="Giải thích thống kê người dùng" content={usersTooltipCopy} />
            </div>
            <div className="og-dash-panel__actions">
              <div className="og-dash-segmented" role="group" aria-label="Chuyển đổi chuỗi biểu đồ người dùng">
                <button
                  type="button"
                  className={`og-dash-segmented__btn ${usersSeriesMode === 'ACTIVE' ? 'is-active' : ''}`}
                  onClick={() => setUsersSeriesMode('ACTIVE')}
                >
                  Tổng hoạt động
                </button>
                <button
                  type="button"
                  className={`og-dash-segmented__btn ${usersSeriesMode === 'NEW' ? 'is-active' : ''}`}
                  onClick={() => setUsersSeriesMode('NEW')}
                >
                  Mới trong kỳ
                </button>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExportUsers()}
                disabled={!usersReport || usersLoading}
              >
                <ConsoleIcons.Download size={15} />
                <span>Xuất CSV người dùng</span>
              </Button>
            </div>
          </div>

          <div className={`og-dash-panel__body ${showUsersRefresh ? 'is-refreshing' : ''}`}>
          {isUsersInitial ? (
            <LoadingSkeleton type="rect" height={240} />
          ) : usersError ? (
            <Alert type="danger" data-testid="uc78-error">
              {usersError}{' '}
              <button type="button" className="og-dash-link-btn" onClick={() => void loadUsersReport()}>
                Thử lại
              </button>
            </Alert>
          ) : usersReport ? (
            <>
              <div className="og-dash-stat-strip">
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Tổng tài khoản hoạt động</span>
                  <strong className="og-dash-stat__val">{usersReport.totalActiveUsers.toLocaleString('vi-VN')}</strong>
                  <span className="og-dash-stat__meta">Kiêm Mua &amp; Bán chỉ đếm 1 lần</span>
                </div>
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Hoạt động mới trong kỳ</span>
                  <strong className="og-dash-stat__val">+{usersReport.newActiveUsersInPeriod.toLocaleString('vi-VN')}</strong>
                </div>
                <div className="og-dash-stat">
                  <span className="og-dash-stat__label">Đã khóa / Ngừng hoạt động</span>
                  <strong className="og-dash-stat__val">{usersReport.inactiveOrSuspendedCount.toLocaleString('vi-VN')}</strong>
                  <span className="og-dash-stat__meta">Loại khỏi tổng hoạt động</span>
                </div>
              </div>

              <div className="og-dash-grid-main">
                <div>
                  <AreaLineChart
                    points={usersChartPoints}
                    ariaLabel="Biểu đồ tài khoản đang hoạt động theo thời gian"
                    strokeColor="var(--og-dash-chart-primary)"
                    formatValue={(v) => `${Math.round(v).toLocaleString('vi-VN')} tài khoản`}
                    height={230}
                  />
                </div>
                <DonutChart
                  slices={roleDonutSlices}
                  totalLabel="Hoạt động"
                  totalValue={usersReport.totalActiveUsers}
                  ariaLabel="Biểu đồ tròn cơ cấu tài khoản hoạt động theo nhóm vai trò"
                />
              </div>

              <div className="og-dash-table-wrap">
                <table className="og-dash-table">
                  <thead>
                    <tr>
                      <th>Kỳ</th>
                      <th className="is-num">Tài khoản mới</th>
                      <th className="is-num">Tổng hoạt động cuối kỳ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usersReport.series.map((row) => (
                      <tr key={row.periodLabel}>
                        <td><strong>{formatPeriodFullLabel(row.periodLabel)}</strong></td>
                        <td className="is-num">+{row.newUsers.toLocaleString('vi-VN')}</td>
                        <td className="is-num is-highlight">{row.activeUsersAtPeriodEnd.toLocaleString('vi-VN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
          </div>
        </section>
        </div>
      )}

      {/* ==================== TAB 4: ITEM DEMAND DETAIL (UC80) ==================== */}
      {activeTab === 'demand' && (
        <div className="og-dash-tabpanel" key="tab-demand">
        <section className="og-dash-panel" data-testid="uc80-demand-section" aria-labelledby="tab-demand-heading">
          <div className={`og-dash-progress-track ${showDemandRefresh ? 'is-active' : ''}`} aria-hidden="true">
            <div className="og-dash-progress-bar" />
          </div>
          <div className="og-dash-panel__head">
            <div className="og-dash-panel__title-wrap">
              <h2 id="tab-demand-heading" className="og-dash-panel__title">
                Xếp hạng nhu cầu mặt hàng
              </h2>
              <InfoTooltip ariaLabel="Giải thích chỉ số xếp hạng mặt hàng" content={demandTooltipCopy} />
            </div>
            <div className="og-dash-panel__actions">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExportDemand()}
                disabled={!demandReport || demandLoading}
              >
                <ConsoleIcons.Download size={15} />
                <span>Xuất CSV mặt hàng</span>
              </Button>
            </div>
          </div>

          <div className="og-dash-toolbar__row">
            <div className="og-dash-segmented" role="tablist" aria-label="Chọn chỉ số xếp hạng mặt hàng">
              {(
                [
                  ['SEARCH', 'Lượt tìm kiếm'],
                  ['INTERACTION', 'Lượt tương tác (Xem)'],
                  ['PURCHASE', 'Lượt mua'],
                ] as Array<[DemandMetric, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={activeDemandMetric === key}
                  className={`og-dash-segmented__btn ${activeDemandMetric === key ? 'is-active' : ''}`}
                  onClick={() => setActiveDemandMetric(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="og-dash-segmented" role="group" aria-label="Chiều xếp hạng">
              <button
                type="button"
                className={`og-dash-segmented__btn ${demandDirection === 'MOST' ? 'is-active' : ''}`}
                aria-pressed={demandDirection === 'MOST'}
                onClick={() => setDemandDirection('MOST')}
              >
                Top nhiều nhất
              </button>
              <button
                type="button"
                className={`og-dash-segmented__btn ${demandDirection === 'LEAST' ? 'is-active' : ''}`}
                aria-pressed={demandDirection === 'LEAST'}
                onClick={() => setDemandDirection('LEAST')}
              >
                Top ít nhất
              </button>
            </div>
          </div>

          {demandCategoryOptions.length > 0 && (
            <div className="og-dash-chips-row" role="listbox" aria-label="Lọc danh mục mặt hàng">
              <span className="og-dash-chips-label">Danh mục:</span>
              {demandCategoryOptions.map((cat) => {
                const selected = demandSelectedCategories.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className="og-dash-chip"
                    onClick={() => toggleDemandCategory(cat)}
                  >
                    {cat}
                  </button>
                );
              })}
              {demandSelectedCategories.size > 0 && (
                <button
                  type="button"
                  className="og-dash-link-btn"
                  onClick={() => setDemandSelectedCategories(new Set())}
                >
                  Xóa lọc
                </button>
              )}
            </div>
          )}

          <div className={`og-dash-panel__body ${showDemandRefresh ? 'is-refreshing' : ''}`}>
          {isDemandInitial ? (
            <LoadingSkeleton type="text" count={5} height={40} />
          ) : demandError ? (
            <Alert type="danger" data-testid="uc80-error">
              {demandError}{' '}
              <button type="button" className="og-dash-link-btn" onClick={() => void loadDemandReport()}>
                Thử lại
              </button>
            </Alert>
          ) : activeDemandRows.length === 0 ? (
            <div
              className="og-dash-empty"
              data-testid={demandDirection === 'MOST' ? 'uc80-most-table' : 'uc80-least-table'}
            >
              <strong>
                {demandDirection === 'MOST'
                  ? 'Chưa có lượt phát sinh trong kỳ đã chọn'
                  : 'Không có sản phẩm đang hoạt động nào trong phạm vi lọc'}
              </strong>
              <p>Thử đổi khoảng thời gian hoặc bỏ bộ lọc danh mục.</p>
            </div>
          ) : (
            <div
              className="og-dash-table-wrap"
              data-testid={demandDirection === 'MOST' ? 'uc80-most-table' : 'uc80-least-table'}
            >
              <table className="og-dash-table">
                <thead>
                  <tr>
                    <th style={{ width: 42 }}>#</th>
                    <th>Mặt hàng</th>
                    <th className="is-num">Tìm kiếm</th>
                    <th className="is-num">Tương tác</th>
                    <th className="is-num">Lượt mua</th>
                  </tr>
                </thead>
                <tbody>
                  {activeDemandRows.map((row, index) => {
                    const activeVal = getDemandMetricVal(row);
                    const pct = Math.round((activeVal / maxDemandTableVal) * 100);
                    return (
                      <tr key={row.productId}>
                        <td className="is-num" style={{ textAlign: 'left', color: 'var(--og-color-text-muted)' }}>
                          {index + 1}
                        </td>
                        <td>
                          <div className="og-dash-item-title">{row.productTitle}</div>
                          <div className="og-dash-item-sub">
                            #{row.productId} · {row.categories}
                          </div>
                        </td>
                        <td className={`is-num ${activeDemandMetric === 'SEARCH' ? 'is-highlight' : ''}`}>
                          {activeDemandMetric === 'SEARCH' ? (
                            <div className="og-dash-inline-meter">
                              <div className="og-dash-inline-meter__track">
                                <div className="og-dash-inline-meter__fill" style={{ width: `${pct}%` }} />
                              </div>
                              <span>{row.searchCount.toLocaleString('vi-VN')}</span>
                            </div>
                          ) : (
                            row.searchCount.toLocaleString('vi-VN')
                          )}
                        </td>
                        <td className={`is-num ${activeDemandMetric === 'INTERACTION' ? 'is-highlight' : ''}`}>
                          {activeDemandMetric === 'INTERACTION' ? (
                            <div className="og-dash-inline-meter">
                              <div className="og-dash-inline-meter__track">
                                <div className="og-dash-inline-meter__fill" style={{ width: `${pct}%` }} />
                              </div>
                              <span>{row.interactionCount.toLocaleString('vi-VN')}</span>
                            </div>
                          ) : (
                            row.interactionCount.toLocaleString('vi-VN')
                          )}
                        </td>
                        <td className={`is-num ${activeDemandMetric === 'PURCHASE' ? 'is-highlight' : ''}`}>
                          {activeDemandMetric === 'PURCHASE' ? (
                            <div className="og-dash-inline-meter">
                              <div className="og-dash-inline-meter__track">
                                <div className="og-dash-inline-meter__fill" style={{ width: `${pct}%` }} />
                              </div>
                              <span>{row.purchaseCount.toLocaleString('vi-VN')}</span>
                            </div>
                          ) : (
                            row.purchaseCount.toLocaleString('vi-VN')
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </section>
        </div>
      )}

      {/* ==================== TAB 5: RETURNS & COMPLAINTS DETAIL (UC81) ==================== */}
      {activeTab === 'returns' && (
        <div className="og-dash-tabpanel" key="tab-returns">
        <section className="og-dash-panel" data-testid="uc81-returns-section" aria-labelledby="tab-returns-heading">
          <div className={`og-dash-progress-track ${showReturnsRefresh ? 'is-active' : ''}`} aria-hidden="true">
            <div className="og-dash-progress-bar" />
          </div>
          <div className="og-dash-panel__head">
            <div className="og-dash-panel__title-wrap">
              <h2 id="tab-returns-heading" className="og-dash-panel__title">
                Hoàn trả &amp; khiếu nại theo kết quả xử lý
              </h2>
              <InfoTooltip
                ariaLabel="Giải thích thống kê hoàn trả"
                content="Đếm hồ sơ đã xử lý xong trong kỳ (yêu cầu nhiều lượt xét vẫn tính 1 hồ sơ; đơn nhiều danh mục chỉ cộng 1 lần vào tổng). Hồ sơ đang chờ cuối kỳ hiển thị tách biệt."
              />
            </div>
            <div className="og-dash-panel__actions">
              <div className="og-dash-segmented" role="group" aria-label="Loại hồ sơ">
                {(
                  [
                    ['ALL', 'Tất cả'],
                    ['RETURN', 'Trả hàng'],
                    ['SYSTEM_ISSUE', 'Khiếu nại hệ thống'],
                  ] as Array<['ALL' | 'RETURN' | 'SYSTEM_ISSUE', string]>
                ).map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    className={`og-dash-segmented__btn ${reportCaseType === type ? 'is-active' : ''}`}
                    aria-pressed={reportCaseType === type}
                    onClick={() => setReportCaseType(type)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExportReturns()}
                disabled={!returnsReport || returnsLoading}
              >
                <ConsoleIcons.Download size={15} />
                <span>
                  {appliedReturnsCategories && appliedReturnsCategories.length > 0
                    ? `Xuất CSV (${appliedReturnsCategories.length} danh mục)`
                    : 'Xuất CSV hoàn trả'}
                </span>
              </Button>
            </div>
          </div>

          {returnsCategoryOptions.length > 0 && (
            <div className="og-dash-chips-row" role="listbox" aria-label="Lọc danh mục hoàn trả">
              <span className="og-dash-chips-label">Danh mục:</span>
              {returnsCategoryOptions.map((cat) => {
                const selected = returnsSelectedCategories.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className="og-dash-chip"
                    onClick={() => toggleReturnsCategory(cat)}
                  >
                    {cat}
                  </button>
                );
              })}
              {returnsSelectedCategories.size > 0 && (
                <button
                  type="button"
                  className="og-dash-link-btn"
                  onClick={() => setReturnsSelectedCategories(new Set())}
                >
                  Xóa lọc
                </button>
              )}
            </div>
          )}

          <div className={`og-dash-panel__body ${showReturnsRefresh ? 'is-refreshing' : ''}`}>
          {isReturnsInitial ? (
            <LoadingSkeleton type="rect" height={220} />
          ) : returnsError ? (
            <Alert type="danger" data-testid="uc81-error">
              {returnsError}{' '}
              <button type="button" className="og-dash-link-btn" onClick={() => void loadReturnsReport()}>
                Thử lại
              </button>
            </Alert>
          ) : returnsReport ? (
            returnsReport.totalResolvedCases === 0 ? (
              <div className="og-dash-empty" data-testid="uc81-empty">
                <strong>Chưa có dữ liệu phát sinh trong kỳ đã chọn</strong>
                <p>Hồ sơ đang chờ cuối kỳ: {openPendingCount}</p>
              </div>
            ) : (
              <>
                {/* Stacked Outcome Proportion Bar */}
                <div className="og-dash-stackbar" aria-label="Tỷ lệ phân loại hồ sơ đã xử lý">
                  {returnsReport.returnRefundedCount > 0 && (
                    <div
                      className="og-dash-stackbar__seg"
                      style={{
                        flexGrow: returnsReport.returnRefundedCount,
                        background: 'var(--og-color-danger)',
                      }}
                      title={`Hoàn tiền: ${returnsReport.returnRefundedCount}`}
                    />
                  )}
                  {returnsReport.returnExemptNoRefundCount > 0 && (
                    <div
                      className="og-dash-stackbar__seg"
                      style={{
                        flexGrow: returnsReport.returnExemptNoRefundCount,
                        background: 'var(--og-dash-series-2)',
                      }}
                      title={`Miễn hoàn: ${returnsReport.returnExemptNoRefundCount}`}
                    />
                  )}
                  {rejectedOrWithdrawnCount > 0 && (
                    <div
                      className="og-dash-stackbar__seg"
                      style={{
                        flexGrow: rejectedOrWithdrawnCount,
                        background: 'var(--og-dash-series-4)',
                      }}
                      title={`Bác / Rút yêu cầu: ${rejectedOrWithdrawnCount}`}
                    />
                  )}
                  {systemIssueTotalCount > 0 && (
                    <div
                      className="og-dash-stackbar__seg"
                      style={{
                        flexGrow: systemIssueTotalCount,
                        background: 'var(--og-dash-series-3)',
                      }}
                      title={`Khiếu nại hệ thống: ${systemIssueTotalCount}`}
                    />
                  )}
                </div>

                {/* Compact Outcome Summary Strip */}
                <div className="og-dash-stat-strip">
                  <div className="og-dash-stat">
                    <span className="og-dash-stat__label">Hoàn tiền</span>
                    <strong className="og-dash-stat__val">{returnsReport.returnRefundedCount}</strong>
                  </div>
                  <div className="og-dash-stat">
                    <span className="og-dash-stat__label">Miễn hoàn (KTV duyệt)</span>
                    <strong className="og-dash-stat__val">{returnsReport.returnExemptNoRefundCount}</strong>
                  </div>
                  <div className="og-dash-stat">
                    <span className="og-dash-stat__label">Bác / Rút yêu cầu</span>
                    <strong className="og-dash-stat__val">{rejectedOrWithdrawnCount}</strong>
                  </div>
                  <div className="og-dash-stat">
                    <span className="og-dash-stat__label">Khiếu nại hệ thống</span>
                    <strong className="og-dash-stat__val">{systemIssueTotalCount}</strong>
                  </div>
                  <div className={`og-dash-stat ${openPendingCount > 0 ? 'og-dash-stat--warning' : ''}`}>
                    <span className="og-dash-stat__label">Đang mở cuối kỳ</span>
                    <strong className="og-dash-stat__val">{openPendingCount}</strong>
                    {openPendingCount > 0 && (
                      <Link to="/admin/escalated-cases" className="og-dash-link-btn" style={{ padding: 0 }}>
                        Mở hàng chờ SLA →
                      </Link>
                    )}
                  </div>
                </div>

                {/* Hybrid Category Table (Table + Inline Proportion Bar) */}
                {categoryReturns.length > 0 && (
                  <div className="og-dash-table-wrap">
                    <table className="og-dash-table" data-testid="uc81-category-table">
                      <thead>
                        <tr>
                          <th>Danh mục</th>
                          <th className="is-num">Tổng hồ sơ đóng</th>
                          <th className="is-num">Trả hàng</th>
                          <th className="is-num">Khiếu nại hệ thống</th>
                          <th className="is-num">Tỷ trọng trả hàng</th>
                        </tr>
                      </thead>
                      <tbody>
                        {categoryReturns.map((row) => {
                          const pct = Math.round((row.totalOrders / maxCategoryCases) * 100);
                          return (
                            <tr key={row.category}>
                              <td><strong>{row.category}</strong></td>
                              <td className="is-num">
                                <div className="og-dash-inline-meter">
                                  <div
                                    className="og-dash-inline-meter__track"
                                    role="meter"
                                    aria-label={row.category}
                                    aria-valuemin={0}
                                    aria-valuemax={maxCategoryCases}
                                    aria-valuenow={row.totalOrders}
                                  >
                                    <div
                                      className="og-dash-inline-meter__fill og-dash-inline-meter__fill--danger"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                  <strong>{row.totalOrders}</strong>
                                </div>
                              </td>
                              <td className="is-num">{row.returnCount}</td>
                              <td className="is-num">{row.complaintCount}</td>
                              <td className="is-num">{row.returnRate}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )
          ) : null}
          </div>
        </section>
        </div>
      )}
    </div>
  );
};
