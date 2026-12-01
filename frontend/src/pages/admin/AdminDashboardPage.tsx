import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button } from '../../shared/components';
import {
  adminDashboardApi,
  ItemDemandReportResponse,
  ItemDemandRow,
  ReportGranularity,
  ReturnsReportResponse,
  RevenueReportResponse,
  UsersReportResponse,
} from '../../features/management/adminDashboardApi';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { BulkActionBar, TableCheckbox } from '../../shared/layout/ConsoleTableActions';

const formatDateInTz = (date: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);

const formatVnd = (value: number): string =>
  `${Math.round(value || 0).toLocaleString('vi-VN')} ₫`;

const ROLE_COLORS: Record<string, string> = {
  BUYER_ONLY: '#1d4ed8',
  SELLER_ONLY: '#059669',
  BOTH_BUYER_AND_SELLER: '#7c3aed',
  STAFF_OTHER: '#d97706',
};

export const AdminDashboardPage: React.FC = () => {
  const [timezone, setTimezone] = useState<string>('Asia/Ho_Chi_Minh');
  const [granularity, setGranularity] = useState<ReportGranularity>('MONTH');
  const [fromDate, setFromDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return formatDateInTz(d, 'Asia/Ho_Chi_Minh');
  });
  const [toDate, setToDate] = useState<string>(() => formatDateInTz(new Date(), 'Asia/Ho_Chi_Minh'));

  // UC78 Users state
  const [usersReport, setUsersReport] = useState<UsersReportResponse | null>(null);
  const [usersLoading, setUsersLoading] = useState<boolean>(true);
  const [usersError, setUsersError] = useState<string | null>(null);

  // UC79 Revenue state
  const [revenueReport, setRevenueReport] = useState<RevenueReportResponse | null>(null);
  const [revenueLoading, setRevenueLoading] = useState<boolean>(true);
  const [revenueError, setRevenueError] = useState<string | null>(null);

  // UC80 Item Demand state
  const [demandReport, setDemandReport] = useState<ItemDemandReportResponse | null>(null);
  const [demandLoading, setDemandLoading] = useState<boolean>(true);
  const [demandError, setDemandError] = useState<string | null>(null);
  const [activeDemandMetric, setActiveDemandMetric] = useState<'SEARCH' | 'INTERACTION' | 'PURCHASE'>('SEARCH');

  // UC81 Returns & Complaints state
  const [reportCaseType, setReportCaseType] = useState<'ALL' | 'RETURN' | 'SYSTEM_ISSUE'>('ALL');
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());
  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
  const [appliedCategories, setAppliedCategories] = useState<string[] | undefined>(undefined);
  const [returnsReport, setReturnsReport] = useState<ReturnsReportResponse | null>(null);
  const [returnsLoading, setReturnsLoading] = useState<boolean>(true);
  const [returnsError, setReturnsError] = useState<string | null>(null);

  const [csvExportError, setCsvExportError] = useState<string | null>(null);

  const usersSeq = useRef(0);
  const revenueSeq = useRef(0);
  const demandSeq = useRef(0);
  const returnsSeq = useRef(0);

  const loadUsersReport = useCallback(async () => {
    const seq = ++usersSeq.current;
    setUsersLoading(true);
    setUsersError(null);
    try {
      const res = await adminDashboardApi.getUsersReport({ fromDate, toDate, timezone, granularity });
      if (seq !== usersSeq.current) return;
      setUsersReport(res);
    } catch (err) {
      if (seq !== usersSeq.current) return;
      setUsersReport(null);
      setUsersError(err instanceof Error && err.message ? err.message : 'Chưa tổng hợp được báo cáo người dùng.');
    } finally {
      if (seq === usersSeq.current) setUsersLoading(false);
    }
  }, [fromDate, toDate, timezone, granularity]);

  const loadRevenueReport = useCallback(async () => {
    const seq = ++revenueSeq.current;
    setRevenueLoading(true);
    setRevenueError(null);
    try {
      const res = await adminDashboardApi.getRevenueReport({ fromDate, toDate, timezone, granularity });
      if (seq !== revenueSeq.current) return;
      setRevenueReport(res);
    } catch (err) {
      if (seq !== revenueSeq.current) return;
      setRevenueReport(null);
      setRevenueError(err instanceof Error && err.message ? err.message : 'Chưa tổng hợp được báo cáo doanh thu.');
    } finally {
      if (seq === revenueSeq.current) setRevenueLoading(false);
    }
  }, [fromDate, toDate, timezone, granularity]);

  const loadDemandReport = useCallback(async () => {
    const seq = ++demandSeq.current;
    setDemandLoading(true);
    setDemandError(null);
    try {
      const selectedList = selectedCategories.size > 0 ? Array.from(selectedCategories) : undefined;
      const res = await adminDashboardApi.getItemDemandReport({
        fromDate,
        toDate,
        timezone,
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
          setCategoryOptions((prev) => Array.from(new Set([...prev, ...demandCats])));
        }
      }
      setDemandReport(res);
    } catch (err) {
      if (seq !== demandSeq.current) return;
      setDemandReport(null);
      setDemandError(err instanceof Error && err.message ? err.message : 'Chưa tổng hợp được thống kê mặt hàng tìm mua.');
    } finally {
      if (seq === demandSeq.current) setDemandLoading(false);
    }
  }, [fromDate, toDate, timezone, selectedCategories]);

  const loadReturnsReport = useCallback(async () => {
    const seq = ++returnsSeq.current;
    setReturnsLoading(true);
    setReturnsError(null);
    try {
      const selectedList = selectedCategories.size > 0 ? Array.from(selectedCategories) : undefined;
      const res = await adminDashboardApi.getReturnsReport({
        fromDate,
        toDate,
        timezone,
        caseType: reportCaseType,
        categories: selectedList,
      });
      if (seq !== returnsSeq.current) return;
      if (!selectedList) {
        const retCats = res.categoryBreakdown.map((r) => r.category);
        setCategoryOptions((prev) => Array.from(new Set([...prev, ...retCats])));
      }
      setAppliedCategories(selectedList);
      setReturnsReport(res);
    } catch (err) {
      if (seq !== returnsSeq.current) return;
      setReturnsReport(null);
      setReturnsError(
        err instanceof Error && err.message
          ? err.message
          : 'Chưa tổng hợp được dữ liệu thống kê hoàn trả. Vui lòng thử lại.'
      );
    } finally {
      if (seq === returnsSeq.current) setReturnsLoading(false);
    }
  }, [fromDate, toDate, timezone, reportCaseType, selectedCategories]);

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

  // CSV Exports pinned to each report's exact snapshot (same filters, timezone, cutoffAt)
  const handleExportRevenue = async () => {
    if (!revenueReport || revenueLoading) return;
    setCsvExportError(null);
    try {
      await adminDashboardApi.downloadRevenueCsv({
        fromDate: revenueReport.fromDate,
        toDate: revenueReport.toDate,
        timezone: revenueReport.timezone,
        granularity: revenueReport.granularity,
        cutoffAt: revenueReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp báo cáo doanh thu. Vui lòng thử xuất lại.');
    }
  };

  const handleExportUsers = async () => {
    if (!usersReport || usersLoading) return;
    setCsvExportError(null);
    try {
      await adminDashboardApi.downloadUsersCsv({
        fromDate: usersReport.fromDate,
        toDate: usersReport.toDate,
        timezone: usersReport.timezone,
        granularity: usersReport.granularity,
        cutoffAt: usersReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp báo cáo người dùng. Vui lòng thử xuất lại.');
    }
  };

  const handleExportDemand = async () => {
    if (!demandReport || demandLoading) return;
    setCsvExportError(null);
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
      setCsvExportError('Chưa xuất được tệp thống kê tìm mua. Vui lòng thử xuất lại.');
    }
  };

  const handleExportReturns = async () => {
    if (!returnsReport || returnsLoading) return;
    setCsvExportError(null);
    try {
      await adminDashboardApi.downloadCategoryReturnsCsv(appliedCategories, {
        fromDate: returnsReport.fromDate,
        toDate: returnsReport.toDate,
        timezone: returnsReport.timezone,
        caseType: returnsReport.caseTypeFilter,
        cutoffAt: returnsReport.cutoffAt,
      });
    } catch {
      setCsvExportError('Chưa xuất được tệp. Vui lòng thử xuất lại báo cáo.');
    }
  };

  const isAllCategoriesSelected =
    categoryOptions.length > 0 && categoryOptions.every((name) => selectedCategories.has(name));
  const isSomeCategoriesSelected = selectedCategories.size > 0 && !isAllCategoriesSelected;

  const handleToggleAllCategories = () => {
    if (isAllCategoriesSelected) {
      setSelectedCategories(new Set());
    } else {
      setSelectedCategories(new Set(categoryOptions));
    }
  };

  const handleToggleCategory = (catName: string) => {
    const next = new Set(selectedCategories);
    if (next.has(catName)) next.delete(catName);
    else next.add(catName);
    setSelectedCategories(next);
  };

  const renderDemandTable = (rows: ItemDemandRow[], emptyText: string, testId: string) => (
    <div style={{ overflowX: 'auto' }} data-testid={testId}>
      {rows.length === 0 ? (
        <p style={{ margin: '12px 0', color: 'var(--og-color-text-muted)', fontSize: '0.88rem' }}>{emptyText}</p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--og-color-border)', textAlign: 'left', color: 'var(--og-color-text-muted)' }}>
              <th style={{ padding: '8px 6px' }}>Mã SP</th>
              <th style={{ padding: '8px 6px' }}>Mặt hàng</th>
              <th style={{ padding: '8px 6px' }}>Danh mục</th>
              <th style={{ padding: '8px 6px', textAlign: 'right' }}>Tìm kiếm</th>
              <th style={{ padding: '8px 6px', textAlign: 'right' }}>Tương tác</th>
              <th style={{ padding: '8px 6px', textAlign: 'right' }}>Mua</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId} style={{ borderBottom: '1px solid var(--og-color-border-subtle, #f1f5f9)' }}>
                <td style={{ padding: '8px 6px', fontWeight: 600 }}>#{r.productId}</td>
                <td style={{ padding: '8px 6px', fontWeight: 600 }}>{r.productTitle}</td>
                <td style={{ padding: '8px 6px', color: 'var(--og-color-text-secondary)' }}>{r.categories}</td>
                <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: activeDemandMetric === 'SEARCH' ? 700 : 400 }}>{r.searchCount}</td>
                <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: activeDemandMetric === 'INTERACTION' ? 700 : 400 }}>{r.interactionCount}</td>
                <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: activeDemandMetric === 'PURCHASE' ? 700 : 400 }}>{r.purchaseCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  // Simple SVG line chart renderer for real series
  const renderLineChart = (
    points: Array<{ label: string; value: number }>,
    ariaLabel: string,
    strokeColor: string,
    formatValue: (v: number) => string
  ) => {
    if (points.length === 0) return null;
    const W = 680;
    const H = 190;
    const PL = 56;
    const PR = 24;
    const PT = 20;
    const PB = 34;
    const uw = W - PL - PR;
    const uh = H - PT - PB;
    const maxVal = Math.max(...points.map((p) => p.value), 1);
    const coords = points.map((p, idx) => {
      const x = PL + (idx / Math.max(1, points.length - 1)) * uw;
      const y = PT + (1 - p.value / maxVal) * uh;
      return { x, y, ...p };
    });
    const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    return (
      <figure aria-label={ariaLabel} style={{ margin: '16px 0 8px', width: '100%' }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
          {[0, 0.5, 1].map((ratio, idx) => {
            const yVal = PT + (1 - ratio) * uh;
            return (
              <g key={idx}>
                <line x1={PL} y1={yVal} x2={W - PR} y2={yVal} stroke="var(--og-color-border)" strokeDasharray="3 3" />
                <text x={PL - 8} y={yVal + 3.5} textAnchor="end" fontSize="10" fill="var(--og-color-text-muted)">
                  {formatValue(Math.round(ratio * maxVal))}
                </text>
              </g>
            );
          })}
          <path d={pathD} fill="none" stroke={strokeColor} strokeWidth="2.5" />
          {coords.map((c, i) => (
            <g key={i}>
              <circle cx={c.x} cy={c.y} r="4" fill={strokeColor}>
                <title>{`${c.label}: ${formatValue(c.value)}`}</title>
              </circle>
              <text x={c.x} y={H - 10} textAnchor="middle" fontSize="10" fill="var(--og-color-text-muted)">
                {c.label}
              </text>
            </g>
          ))}
        </svg>
      </figure>
    );
  };

  const activeDemandMost =
    activeDemandMetric === 'SEARCH'
      ? demandReport?.mostSearched ?? []
      : activeDemandMetric === 'INTERACTION'
        ? demandReport?.mostInteracted ?? []
        : demandReport?.mostPurchased ?? [];

  const activeDemandLeast =
    activeDemandMetric === 'SEARCH'
      ? demandReport?.leastSearched ?? []
      : activeDemandMetric === 'INTERACTION'
        ? demandReport?.leastInteracted ?? []
        : demandReport?.leastPurchased ?? [];

  const categoryReturns = returnsReport?.categoryBreakdown ?? [];
  const maxCategoryCases = Math.max(...categoryReturns.map((c) => c.totalOrders), 1);

  return (
    <div className="og-admin-reports" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Header & Shared Filters */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Tổng quan doanh thu &amp; Báo cáo quản trị
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Số liệu thực tế từ hệ thống cho UC78 (Người dùng), UC79 (Doanh thu phí sàn), UC80 (Mặt hàng tìm mua) và UC81 (Hoàn trả &amp; khiếu nại).
          </p>
        </div>

        <div
          data-testid="admin-report-shared-filters"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'flex-end',
            padding: '12px 14px',
            borderRadius: 12,
            background: 'var(--og-color-surface)',
            border: '1px solid var(--og-color-border)',
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem' }}>
            <span>Từ ngày</span>
            <input
              type="date"
              aria-label="Từ ngày"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--og-color-border)' }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem' }}>
            <span>Đến ngày</span>
            <input
              type="date"
              aria-label="Đến ngày"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--og-color-border)' }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem' }}>
            <span>Kỳ tổng hợp</span>
            <select
              aria-label="Kỳ tổng hợp"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as ReportGranularity)}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--og-color-border)' }}
            >
              <option value="DAY">Theo ngày</option>
              <option value="WEEK">Theo tuần</option>
              <option value="MONTH">Theo tháng</option>
              <option value="YEAR">Theo năm</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem' }}>
            <span>Múi giờ</span>
            <select
              aria-label="Múi giờ"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--og-color-border)' }}
            >
              <option value="Asia/Ho_Chi_Minh">Asia/Ho_Chi_Minh (UTC+7)</option>
              <option value="UTC">UTC</option>
            </select>
          </label>
        </div>
      </div>

      {csvExportError && (
        <div role="alert" style={{ padding: '12px 16px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
          {csvExportError}
        </div>
      )}

      {/* ==================== UC79: DOANH THU PHÍ SÀN ==================== */}
      <section
        aria-labelledby="uc79-revenue-title"
        data-testid="uc79-revenue-section"
        style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 20 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--og-color-primary)', letterSpacing: '0.06em' }}>UC79 · DOANH THU PHÍ SÀN</span>
            <h2 id="uc79-revenue-title" style={{ margin: '2px 0 4px', fontSize: '1.25rem' }}>Báo cáo doanh thu phí đăng tin đã thu thành công</h2>
            {revenueReport && (
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--og-color-text-muted)' }}>
                Kỳ: {revenueReport.fromDate} → {revenueReport.toDate} ({revenueReport.timezone}) · Chốt lúc: {revenueReport.cutoffAt}
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleExportRevenue()} disabled={!revenueReport || revenueLoading}>
            <ConsoleIcons.Download size={16} />
            Kết xuất báo cáo doanh thu (CSV)
          </Button>
        </div>

        {revenueLoading && <p style={{ color: 'var(--og-color-text-muted)' }}>Đang tổng hợp doanh thu phí sàn...</p>}
        {revenueError && (
          <div role="alert" data-testid="uc79-error" style={{ padding: '10px 14px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
            {revenueError}
          </div>
        )}
        {!revenueLoading && !revenueError && revenueReport && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 12 }}>
              <div data-testid="uc79-total-fee" style={{ padding: 14, borderRadius: 10, background: 'rgba(22,163,74,0.08)', border: '1px solid #86efac' }}>
                <div style={{ fontSize: '0.8rem', color: '#15803d', fontWeight: 600 }}>Doanh thu phí sàn ({revenueReport.receiptCount} biên lai)</div>
                <strong style={{ fontSize: '1.35rem', color: '#15803d' }}>{formatVnd(revenueReport.totalFeeRevenueVnd)}</strong>
                <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', marginTop: 4 }}>
                  Ban đầu: {formatVnd(revenueReport.initialFeeRevenueVnd)} · Bổ sung: {formatVnd(revenueReport.supplementaryFeeRevenueVnd)}
                </div>
              </div>
              <div data-testid="uc79-total-gmv" style={{ padding: 14, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Tổng giá trị hàng hóa (GMV) — Không phải doanh thu sàn</div>
                <strong style={{ fontSize: '1.25rem' }}>{formatVnd(revenueReport.totalGmvVnd)}</strong>
                <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)', marginTop: 4 }}>{revenueReport.paidOrderCount} đơn đã thanh toán</div>
              </div>
              <div data-testid="uc79-escrow-balance" style={{ padding: 14, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Tiền đang giữ (Escrow) — Không phải doanh thu sàn</div>
                <strong style={{ fontSize: '1.25rem' }}>{formatVnd(revenueReport.escrowBalanceVnd)}</strong>
                <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)', marginTop: 4 }}>
                  Xu hướng phí: <Badge variant={revenueReport.revenueChangePercent < 0 ? 'danger' : 'success'}>{revenueReport.trendLabel}</Badge>
                </div>
              </div>
            </div>

            <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>{revenueReport.revenueDefinitionNote}</p>

            {revenueReport.totalFeeRevenueVnd === 0 && revenueReport.totalGmvVnd === 0 ? (
              <p data-testid="uc79-empty" style={{ color: 'var(--og-color-text-muted)', fontSize: '0.88rem' }}>
                Chưa có biên lai thu phí hoặc đơn thanh toán phát sinh trong kỳ đã chọn (0 ₫).
              </p>
            ) : (
              renderLineChart(
                revenueReport.series.map((s) => ({ label: s.periodLabel, value: s.totalFeeVnd })),
                'Biểu đồ doanh thu phí sàn theo kỳ',
                '#15803d',
                (v) => `${v.toLocaleString('vi-VN')}₫`
              )
            )}
          </>
        )}
      </section>

      {/* ==================== UC78: SỐ LƯỢNG NGƯỜI DÙNG ==================== */}
      <section
        aria-labelledby="uc78-users-title"
        data-testid="uc78-users-section"
        style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 20 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#1d4ed8', letterSpacing: '0.06em' }}>UC78 · SỐ LƯỢNG NGƯỜI DÙNG</span>
            <h2 id="uc78-users-title" style={{ margin: '2px 0 4px', fontSize: '1.25rem' }}>Tài khoản đang hoạt động theo thời gian &amp; cơ cấu vai trò</h2>
            {usersReport && (
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--og-color-text-muted)' }}>
                Kỳ: {usersReport.fromDate} → {usersReport.toDate} ({usersReport.timezone}) · Chốt lúc: {usersReport.cutoffAt}
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleExportUsers()} disabled={!usersReport || usersLoading}>
            <ConsoleIcons.Download size={16} />
            Kết xuất báo cáo người dùng (CSV)
          </Button>
        </div>

        {usersLoading && <p style={{ color: 'var(--og-color-text-muted)' }}>Đang tổng hợp số lượng người dùng...</p>}
        {usersError && (
          <div role="alert" data-testid="uc78-error" style={{ padding: '10px 14px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
            {usersError}
          </div>
        )}
        {!usersLoading && !usersError && usersReport && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 14 }}>
              <div data-testid="uc78-total-active" style={{ padding: 14, borderRadius: 10, background: 'rgba(29,78,216,0.06)', border: '1px solid #93c5fd' }}>
                <div style={{ fontSize: '0.8rem', color: '#1d4ed8', fontWeight: 600 }}>Tổng tài khoản hoạt động</div>
                <strong style={{ fontSize: '1.35rem', color: '#1d4ed8' }}>{usersReport.totalActiveUsers}</strong>
                <div style={{ fontSize: '0.76rem', color: 'var(--og-color-text-secondary)' }}>Kiêm Buyer &amp; Seller chỉ đếm 1 lần</div>
              </div>
              <div style={{ padding: 14, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Tài khoản hoạt động mới trong kỳ</div>
                <strong style={{ fontSize: '1.25rem' }}>{usersReport.newActiveUsersInPeriod}</strong>
              </div>
              <div style={{ padding: 14, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Không hoạt động / Đã khóa (loại khỏi tổng)</div>
                <strong style={{ fontSize: '1.25rem' }}>{usersReport.inactiveOrSuspendedCount}</strong>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, alignItems: 'center' }}>
              <div>
                {renderLineChart(
                  usersReport.series.map((s) => ({ label: s.periodLabel, value: s.activeUsersAtPeriodEnd })),
                  'Biểu đồ tài khoản đang hoạt động theo thời gian',
                  '#1d4ed8',
                  (v) => String(v)
                )}
              </div>
              <div style={{ padding: 14, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                <h3 style={{ margin: '0 0 10px', fontSize: '0.95rem' }}>Cơ cấu tài khoản hoạt động theo nhóm</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {usersReport.roleBreakdown.map((slice) => (
                    <div key={slice.groupCode} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.86rem' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ width: 10, height: 10, borderRadius: '50%', background: ROLE_COLORS[slice.groupCode] || '#64748b', display: 'inline-block' }} />
                        {slice.label}
                      </span>
                      <strong>
                        {slice.count} ({slice.percentage.toFixed(1)}%)
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <p data-testid="uc78-history-note" style={{ margin: '12px 0 0', fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>
              {usersReport.historyLimitationNote}
            </p>
          </>
        )}
      </section>

      {/* ==================== UC80: MẶT HÀNG TÌM MUA NHIỀU / ÍT NHẤT ==================== */}
      <section
        aria-labelledby="uc80-demand-title"
        data-testid="uc80-demand-section"
        style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 20 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#7c3aed', letterSpacing: '0.06em' }}>UC80 · MẶT HÀNG TÌM MUA NHIỀU / ÍT NHẤT</span>
            <h2 id="uc80-demand-title" style={{ margin: '2px 0 4px', fontSize: '1.25rem' }}>Xếp hạng tách riêng theo Tìm kiếm, Tương tác và Mua</h2>
            {demandReport && (
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--og-color-text-muted)' }}>
                Kỳ: {demandReport.fromDate} → {demandReport.toDate} ({demandReport.timezone}) · Chốt lúc: {demandReport.cutoffAt}
                {demandReport.dataTrackingSince ? ` · Dữ liệu sự kiện từ: ${demandReport.dataTrackingSince}` : ''}
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleExportDemand()} disabled={!demandReport || demandLoading}>
            <ConsoleIcons.Download size={16} />
            Kết xuất thống kê tìm mua (CSV)
          </Button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }} role="tablist" aria-label="Chọn chỉ số UC80">
          {([
            ['SEARCH', 'Lượt tìm kiếm'],
            ['INTERACTION', 'Lượt tương tác (Xem)'],
            ['PURCHASE', 'Lượt mua'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeDemandMetric === key}
              onClick={() => setActiveDemandMetric(key)}
              className={`og-button og-button--sm ${activeDemandMetric === key ? 'og-button--primary' : 'og-button--outline'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {demandLoading && <p style={{ color: 'var(--og-color-text-muted)' }}>Đang tổng hợp xếp hạng mặt hàng...</p>}
        {demandError && (
          <div role="alert" data-testid="uc80-error" style={{ padding: '10px 14px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
            {demandError}
          </div>
        )}
        {!demandLoading && !demandError && demandReport && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
              <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--og-color-border)' }}>
                <h3 style={{ margin: '0 0 8px', fontSize: '0.98rem', color: '#15803d' }}>Top nhiều nhất</h3>
                {renderDemandTable(activeDemandMost, 'Chưa có lượt phát sinh nào trong kỳ đã chọn.', 'uc80-most-table')}
              </div>
              <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--og-color-border)' }}>
                <h3 style={{ margin: '0 0 8px', fontSize: '0.98rem', color: '#b45309' }}>Top ít nhất (gồm sản phẩm 0 lượt)</h3>
                {renderDemandTable(activeDemandLeast, 'Không có sản phẩm đang hoạt động nào trong phạm vi lọc.', 'uc80-least-table')}
              </div>
            </div>
            <div style={{ marginTop: 12, fontSize: '0.8rem', color: 'var(--og-color-text-muted)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>{demandReport.searchMetricDefinition}</div>
              <div>{demandReport.interactionMetricDefinition}</div>
              <div>{demandReport.purchaseMetricDefinition}</div>
              <div>{demandReport.zeroCountRule}</div>
            </div>
          </>
        )}
      </section>

      {/* ==================== UC81: TRẢ HÀNG & KHIẾU NẠI ==================== */}
      <section
        aria-labelledby="uc81-returns-title"
        data-testid="uc81-returns-section"
        style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 20 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#dc2626', letterSpacing: '0.06em' }}>UC81 · TRẢ HÀNG &amp; KHIẾU NẠI</span>
            <h2 id="uc81-returns-title" style={{ margin: '2px 0 4px', fontSize: '1.25rem' }}>Thống kê hồ sơ trả hàng &amp; khiếu nại theo kết quả xử lý</h2>
            {returnsReport && (
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--og-color-text-muted)' }}>
                Kỳ: {returnsReport.fromDate} → {returnsReport.toDate} ({returnsReport.timezone}) · Chốt lúc: {returnsReport.cutoffAt}
              </p>
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              aria-label="Loại hồ sơ"
              value={reportCaseType}
              onChange={(e) => setReportCaseType(e.target.value as 'ALL' | 'RETURN' | 'SYSTEM_ISSUE')}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--og-color-border)' }}
            >
              <option value="ALL">Tất cả hồ sơ</option>
              <option value="RETURN">Chỉ hồ sơ Trả hàng</option>
              <option value="SYSTEM_ISSUE">Chỉ Khiếu nại hệ thống</option>
            </select>
            <Button variant="outline" size="sm" onClick={() => void handleExportReturns()} disabled={!returnsReport || returnsLoading}>
              <ConsoleIcons.Download size={16} />
              Kết xuất báo cáo khiếu nại (CSV)
            </Button>
          </div>
        </div>

        {categoryOptions.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-muted)', marginBottom: 6 }}>Lọc theo danh mục:</div>
            <div role="listbox" aria-label="Danh mục lọc" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {categoryOptions.map((cat) => {
                const active = selectedCategories.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => handleToggleCategory(cat)}
                    className={`og-button og-button--sm ${active ? 'og-button--primary' : 'og-button--outline'}`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {returnsLoading && <p style={{ color: 'var(--og-color-text-muted)' }}>Đang tổng hợp hồ sơ hoàn trả và khiếu nại...</p>}
        {returnsError && (
          <div role="alert" data-testid="uc81-error" style={{ padding: '10px 14px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
            {returnsError}
          </div>
        )}

        {!returnsLoading && !returnsError && returnsReport && (
          <>
            {returnsReport.totalResolvedCases === 0 ? (
              <div style={{ padding: 16, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                <p style={{ margin: '0 0 6px', fontWeight: 600 }}>Chưa có dữ liệu phát sinh trong kỳ đã chọn.</p>
                <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
                  Hồ sơ đang chờ cuối kỳ: {returnsReport.openPendingCount ?? 0}
                </p>
              </div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Hồ sơ đã chốt</div>
                    <strong data-testid="uc81-total-resolved" style={{ fontSize: '1.25rem' }}>{returnsReport.totalResolvedCases}</strong>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Hoàn tiền (UC83)</div>
                    <strong>{returnsReport.returnRefundedCount}</strong>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Miễn hoàn (KTV duyệt)</div>
                    <strong>{returnsReport.returnExemptNoRefundCount}</strong>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Bác / Rút yêu cầu</div>
                    <strong>{returnsReport.returnRejectedCount + returnsReport.returnWithdrawnCount}</strong>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)', border: '1px solid var(--og-color-border)' }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Khiếu nại hệ thống</div>
                    <strong>{returnsReport.systemIssueConfirmedCount + returnsReport.systemIssueRejectedCount}</strong>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: 'rgba(245,158,11,0.08)', border: '1px solid #fcd34d' }}>
                    <div style={{ fontSize: '0.78rem', color: '#92400e' }}>Hồ sơ đang mở cuối kỳ</div>
                    <strong data-testid="uc81-open-pending" style={{ color: '#92400e' }}>{returnsReport.openPendingCount ?? 0}</strong>
                  </div>
                </div>

                {returnsReport.multiCategoryBreakdownNote && (
                  <p data-testid="uc81-multicat-note" style={{ margin: '0 0 12px', fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>
                    {returnsReport.multiCategoryBreakdownNote}
                  </p>
                )}

                {categoryReturns.length > 0 && (
                  <>
                    <figure aria-label="Biểu đồ hồ sơ theo danh mục" style={{ margin: '0 0 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {categoryReturns.map((row) => (
                        <div key={row.category} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 60px', gap: 10, alignItems: 'center', fontSize: '0.85rem' }}>
                          <span>{row.category}</span>
                          <div
                            role="meter"
                            aria-label={row.category}
                            aria-valuemin={0}
                            aria-valuemax={maxCategoryCases}
                            aria-valuenow={row.totalOrders}
                            style={{ height: 10, borderRadius: 6, background: 'var(--og-color-border)', overflow: 'hidden' }}
                          >
                            <div style={{ width: `${Math.round((row.totalOrders / maxCategoryCases) * 100)}%`, height: '100%', background: '#dc2626' }} />
                          </div>
                          <strong style={{ textAlign: 'right' }}>{row.totalOrders}</strong>
                        </div>
                      ))}
                    </figure>

                    <BulkActionBar
                      selectedCount={selectedCategories.size}
                      onClearSelection={() => setSelectedCategories(new Set())}
                      actions={[
                        {
                          label: 'Xuất CSV danh mục đã chọn',
                          onClick: () => void handleExportReturns(),
                        },
                      ]}
                    />

                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--og-color-border)', textAlign: 'left', color: 'var(--og-color-text-muted)' }}>
                            <th style={{ padding: '8px 6px', width: 36 }}>
                              <TableCheckbox
                                checked={isAllCategoriesSelected}
                                indeterminate={isSomeCategoriesSelected}
                                onChange={handleToggleAllCategories}
                                ariaLabel="Chọn tất cả ngành hàng"
                              />
                            </th>
                            <th style={{ padding: '8px 6px' }}>Danh mục</th>
                            <th style={{ padding: '8px 6px', textAlign: 'right' }}>Tổng hồ sơ đóng</th>
                            <th style={{ padding: '8px 6px', textAlign: 'right' }}>Trả hàng</th>
                            <th style={{ padding: '8px 6px', textAlign: 'right' }}>Khiếu nại hệ thống</th>
                            <th style={{ padding: '8px 6px', textAlign: 'right' }}>Tỷ trọng trả hàng</th>
                          </tr>
                        </thead>
                        <tbody>
                          {categoryReturns.map((row) => (
                            <tr key={row.category} style={{ borderBottom: '1px solid var(--og-color-border-subtle, #f1f5f9)' }}>
                              <td style={{ padding: '8px 6px' }}>
                                <TableCheckbox
                                  checked={selectedCategories.has(row.category)}
                                  onChange={() => handleToggleCategory(row.category)}
                                  ariaLabel={`Chọn ngành hàng ${row.category}`}
                                />
                              </td>
                              <td style={{ padding: '8px 6px', fontWeight: 600 }}>{row.category}</td>
                              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{row.totalOrders}</td>
                              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{row.returnCount}</td>
                              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{row.complaintCount}</td>
                              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{row.returnRate}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
};
