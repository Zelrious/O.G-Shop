import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  InfoTooltip,
  LoadingSkeleton,
  PageHeader,
  Select,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  sellerKpiApi,
  SellerKpiEvaluationQueueItem,
  SellerKpiEvaluationResult,
  SellerKpiGrantResult,
} from '../../features/management/sellerKpiApi';
import './seller-kpi.css';

function formatCoins(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return `${Math.round(safe).toLocaleString('vi-VN')} Xu`;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '---';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

/** Defaults to the latest closed calendar month (official persistence requires a closed month). */
function defaultClosedCycleMonth(): string {
  const now = new Date();
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const y = prevMonth.getFullYear();
  const m = String(prevMonth.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function createClawbackCommandKey(grantId: string): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}`;
  return `KPI-CLAWBACK:${grantId}:${suffix}`;
}

const STATUS_BADGE_MAP: Record<
  string,
  { label: string; variant: 'warning' | 'success' | 'neutral' | 'danger' }
> = {
  PENDING_APPROVAL: { label: 'Chờ phê duyệt', variant: 'warning' },
  APPROVED_GRANTED: { label: 'Đã cấp xu', variant: 'success' },
  INELIGIBLE: { label: 'Chưa đạt', variant: 'neutral' },
  NEEDS_RECONCILIATION: { label: 'Cần đối soát', variant: 'danger' },
};

const GRANT_STATUS_LABELS: Record<string, string> = {
  GRANTED: 'Đã cấp xu',
  PARTIALLY_CLAWED_BACK: 'Đã thu hồi một phần',
  CLAWED_BACK: 'Đã thu hồi toàn bộ',
};

export const SellerKpiRewardsPage: React.FC = () => {
  // Filter state
  const [cycleMonthFilter, setCycleMonthFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sellerIdFilter, setSellerIdFilter] = useState('');

  // Queue state (keep previous rows mounted while refreshing)
  const [evaluations, setEvaluations] = useState<SellerKpiEvaluationQueueItem[]>([]);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  // Evaluate form state
  const [evalSellerId, setEvalSellerId] = useState('');
  const [evalCycleMonth, setEvalCycleMonth] = useState(defaultClosedCycleMonth());
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalResult, setEvalResult] = useState<SellerKpiEvaluationResult | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  // Approve modal state
  const [approveTarget, setApproveTarget] = useState<SellerKpiEvaluationQueueItem | null>(null);
  const [approvalNote, setApprovalNote] = useState('');
  const [isApproving, setIsApproving] = useState(false);

  // Grants & Clawback modal state
  const [grantsSellerId, setGrantsSellerId] = useState<number | null>(null);
  const [sellerGrants, setSellerGrants] = useState<SellerKpiGrantResult[]>([]);
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const [clawbackGrant, setClawbackGrant] = useState<SellerKpiGrantResult | null>(null);
  const [clawbackAmount, setClawbackAmount] = useState('');
  const [clawbackReason, setClawbackReason] = useState('');
  const [clawbackCommandKey, setClawbackCommandKey] = useState('');
  const [isClawingBack, setIsClawingBack] = useState(false);
  const [clawbackError, setClawbackError] = useState<string | null>(null);

  const loadEvaluations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const parsedSellerId = sellerIdFilter.trim() ? Number(sellerIdFilter.trim()) : undefined;
      const rows = await sellerKpiApi.listEvaluations({
        cycleMonth: cycleMonthFilter.trim() || undefined,
        status: statusFilter,
        sellerId: Number.isFinite(parsedSellerId) ? parsedSellerId : undefined,
      });
      setEvaluations(rows);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách xét thưởng KPI người bán.');
    } finally {
      setHasLoadedOnce(true);
      setLoading(false);
    }
  }, [cycleMonthFilter, statusFilter, sellerIdFilter]);

  useEffect(() => {
    void loadEvaluations();
  }, [loadEvaluations]);

  useEffect(() => {
    if (grantsSellerId === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isClawingBack) {
        setGrantsSellerId(null);
        setClawbackGrant(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [grantsSellerId, isClawingBack]);

  const handleEvaluate = async (dryRun: boolean) => {
    const parsedId = Number(evalSellerId.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      setEvalError('Vui lòng nhập ID người bán (số nguyên dương) hợp lệ.');
      return;
    }
    if (evalCycleMonth.trim() && !/^\d{4}-\d{2}$/.test(evalCycleMonth.trim())) {
      setEvalError('Chu kỳ tháng phải đúng định dạng YYYY-MM (ví dụ: 2026-11).');
      return;
    }
    setIsEvaluating(true);
    setEvalError(null);
    setFeedback(null);
    try {
      const result = await sellerKpiApi.evaluate({
        sellerId: parsedId,
        cycleMonth: evalCycleMonth.trim() || undefined,
        dryRun,
      });
      setEvalResult(result);
      if (!dryRun) {
        setFeedback({
          type: 'success',
          message: `Đã lưu kết quả đánh giá KPI cho Seller #${result.sellerId} (Chu kỳ ${result.cycleMonth}) — Trạng thái: ${STATUS_BADGE_MAP[result.status]?.label ?? result.status}.`,
        });
        await loadEvaluations();
      }
    } catch (err: unknown) {
      setEvalError(err instanceof Error ? err.message : 'Đánh giá KPI người bán thất bại.');
    } finally {
      setIsEvaluating(false);
    }
  };

  const handleApproveGrant = async () => {
    if (!approveTarget || isApproving) return;
    setIsApproving(true);
    setFeedback(null);
    try {
      const granted = await sellerKpiApi.approveAndGrant(approveTarget.evaluationId, approvalNote);
      setFeedback({
        type: 'success',
        message: `Đã phê duyệt và cấp ${formatCoins(granted.grantedAmount)} cho Seller #${granted.sellerId} (Chu kỳ ${granted.cycleMonth}).`,
      });
      setApproveTarget(null);
      setApprovalNote('');
      await loadEvaluations();
    } catch (err: unknown) {
      setFeedback({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Phê duyệt và cấp xu thưởng thất bại.',
      });
      setApproveTarget(null);
    } finally {
      setIsApproving(false);
    }
  };

  const openSellerGrantsModal = async (sellerId: number) => {
    setGrantsSellerId(sellerId);
    setSellerGrants([]);
    setGrantsError(null);
    setClawbackGrant(null);
    setClawbackError(null);
    setGrantsLoading(true);
    try {
      const list = await sellerKpiApi.getSellerGrants(sellerId);
      setSellerGrants(list);
    } catch (err: unknown) {
      setGrantsError(err instanceof Error ? err.message : 'Không thể tải lịch sử cấp thưởng của người bán.');
    } finally {
      setGrantsLoading(false);
    }
  };

  const openClawbackForm = (grant: SellerKpiGrantResult) => {
    const remaining = Math.max(0, grant.grantedAmount - grant.clawedBackAmount);
    setClawbackGrant(grant);
    setClawbackAmount(String(remaining));
    setClawbackReason('');
    setClawbackError(null);
    setClawbackCommandKey(createClawbackCommandKey(grant.grantId));
  };

  const handleSubmitClawback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clawbackGrant || isClawingBack) return;
    if (!clawbackReason.trim() || clawbackReason.trim().length < 5) {
      setClawbackError('Vui lòng nhập lý do thu hồi (tối thiểu 5 ký tự).');
      return;
    }
    const parsedAmount = clawbackAmount.trim() ? Number(clawbackAmount.trim()) : null;
    if (parsedAmount !== null && (!Number.isInteger(parsedAmount) || parsedAmount <= 0)) {
      setClawbackError('Số xu thu hồi phải là số nguyên dương.');
      return;
    }

    setIsClawingBack(true);
    setClawbackError(null);
    try {
      const res = await sellerKpiApi.clawbackGrant(clawbackGrant.grantId, {
        amount: parsedAmount,
        reason: clawbackReason.trim(),
        commandKey: clawbackCommandKey,
      });
      setFeedback({
        type: 'success',
        message: `Đã thu hồi ${formatCoins(res.recoveredAmount)} từ Seller #${res.sellerId} (Chưa thu hồi: ${formatCoins(res.unrecoveredAmount)}, trạng thái: ${res.grantStatusAfter}).`,
      });
      setClawbackGrant(null);
      if (grantsSellerId !== null) {
        const refreshed = await sellerKpiApi.getSellerGrants(grantsSellerId);
        setSellerGrants(refreshed);
      }
      await loadEvaluations();
    } catch (err: unknown) {
      setClawbackError(err instanceof Error ? err.message : 'Thu hồi xu thưởng thất bại.');
    } finally {
      setIsClawingBack(false);
    }
  };

  const renderEvaluationBadge = (status: string) => {
    const cfg = STATUS_BADGE_MAP[status] ?? { label: status, variant: 'neutral' as const };
    return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
  };

  const pendingCount = evaluations.filter((e) => e.status === 'PENDING_APPROVAL').length;
  const grantedCount = evaluations.filter((e) => e.status === 'APPROVED_GRANTED').length;
  const ineligibleCount = evaluations.filter((e) => e.status === 'INELIGIBLE').length;
  const reconciliationCount = evaluations.filter((e) => e.status === 'NEEDS_RECONCILIATION').length;
  const hasActiveFilters = Boolean(cycleMonthFilter.trim() || sellerIdFilter.trim() || statusFilter !== 'ALL');

  return (
    <div className="og-kpi-page">
      {/* Header */}
      <PageHeader
        title="Thưởng KPI Người bán"
        description="Kiểm tra 5 chỉ tiêu KPI hàng tháng, phê duyệt cấp xu thưởng và thu hồi khi phát hiện sai phạm."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadEvaluations()} disabled={loading}>
            <ConsoleIcons.Refresh size={15} />
            <span>{loading && !hasLoadedOnce ? 'Đang tải...' : 'Làm mới hàng đợi'}</span>
          </Button>
        }
      />

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* Summary Strip */}
      <section className="og-kpi-summary" aria-label="Tổng quan hàng đợi KPI">
        <article className="og-kpi-stat-card">
          <span className="og-kpi-stat-card__label">Chờ phê duyệt cấp xu</span>
          <strong className="og-kpi-stat-card__value og-kpi-stat-card__value--warning">
            {pendingCount}
          </strong>
          <span className="og-kpi-stat-card__sub">Đủ 5 chỉ tiêu, chờ duyệt</span>
        </article>
        <article className="og-kpi-stat-card">
          <span className="og-kpi-stat-card__label">Đã phê duyệt &amp; cấp xu</span>
          <strong className="og-kpi-stat-card__value og-kpi-stat-card__value--success">
            {grantedCount}
          </strong>
          <span className="og-kpi-stat-card__sub">Đã ghi có vào ví Xu</span>
        </article>
        <article className="og-kpi-stat-card">
          <span className="og-kpi-stat-card__label">Không đạt chỉ tiêu</span>
          <strong className="og-kpi-stat-card__value">{ineligibleCount}</strong>
          <span className="og-kpi-stat-card__sub">
            {reconciliationCount > 0 ? `${reconciliationCount} hồ sơ cần đối soát` : 'Trong danh sách đang lọc'}
          </span>
        </article>
      </section>

      {/* Manual Evaluation Tool */}
      <section className="og-kpi-panel" aria-labelledby="kpi-eval-title">
        <div className="og-kpi-panel__head">
          <h2 id="kpi-eval-title" className="og-kpi-panel__title">
            <span>Đánh giá KPI theo Người bán</span>
            <InfoTooltip
              ariaLabel="Hướng dẫn chạy đánh giá KPI"
              content="Chạy thử (Dry-run) xem kết quả ngay cả tháng đang diễn ra mà không ghi dữ liệu. Đánh giá & Lưu hàng đợi chỉ áp dụng cho chu kỳ tháng đã kết thúc (mặc định là tháng liền trước)."
            />
          </h2>
        </div>

        <div className="og-kpi-rules-strip" aria-label="5 tiêu chí xét thưởng KPI">
          <span>5 tiêu chí:</span>
          <span className="og-kpi-rules-strip__tag">Thâm niên ≥ 6 tháng</span>
          <span className="og-kpi-rules-strip__tag">Tin duyệt ≥ 5</span>
          <span className="og-kpi-rules-strip__tag">Đơn 2 tháng ≥ 1</span>
          <span className="og-kpi-rules-strip__tag">Tỷ lệ hoàn ≤ 20% (≥ 3 đơn giao)</span>
          <span className="og-kpi-rules-strip__tag">Vi phạm xác thực ≤ 5</span>
          <span className="og-kpi-rules-strip__tag">Thưởng tối đa 10.000 Xu/tháng</span>
        </div>

        {evalError && <Alert type="danger">{evalError}</Alert>}

        <div className="og-kpi-form-row">
          <div className="og-kpi-field og-kpi-field--grow">
            <label htmlFor="kpi-eval-seller-id" className="og-kpi-field__label">
              ID Người bán *
            </label>
            <input
              id="kpi-eval-seller-id"
              className="og-kpi-input"
              type="number"
              min={1}
              value={evalSellerId}
              onChange={(e) => setEvalSellerId(e.target.value)}
              placeholder="VD: 102"
            />
          </div>

          <div className="og-kpi-field og-kpi-field--grow">
            <label htmlFor="kpi-eval-cycle-month" className="og-kpi-field__label">
              Chu kỳ tháng (YYYY-MM)
            </label>
            <input
              id="kpi-eval-cycle-month"
              className="og-kpi-input"
              type="text"
              value={evalCycleMonth}
              onChange={(e) => setEvalCycleMonth(e.target.value)}
              placeholder="VD: 2026-11"
            />
          </div>

          <div className="og-kpi-actions">
            <Button
              variant="outline"
              size="sm"
              isLoading={isEvaluating}
              onClick={() => void handleEvaluate(true)}
            >
              Chạy thử (Dry-run)
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={isEvaluating}
              onClick={() => void handleEvaluate(false)}
            >
              Đánh giá &amp; Lưu hàng đợi
            </Button>
          </div>
        </div>

        {evalResult && (
          <div className="og-kpi-eval-result">
            <div className="og-kpi-eval-result__head">
              <span className="og-kpi-eval-result__title">
                Kết quả {evalResult.dryRun ? 'Chạy thử' : 'Đã lưu'}: Seller #{evalResult.sellerId} · Chu kỳ{' '}
                {evalResult.cycleMonth}
              </span>
              <span className="og-kpi-eval-result__reward">
                {renderEvaluationBadge(evalResult.status)}
                <span className="og-kpi-eval-result__coins">
                  Thưởng dự kiến: {formatCoins(evalResult.rewardCoins)}
                </span>
              </span>
            </div>

            <div className="og-kpi-metrics-grid">
              {evalResult.metrics.map((m) => (
                <div
                  key={m.metricCode}
                  className={`og-kpi-metric-item ${
                    m.passed ? 'og-kpi-metric-item--passed' : 'og-kpi-metric-item--failed'
                  }`}
                >
                  <div className="og-kpi-metric-item__title">
                    <span
                      className={
                        m.passed ? 'og-kpi-metric-item__icon--pass' : 'og-kpi-metric-item__icon--fail'
                      }
                      aria-hidden="true"
                    >
                      {m.passed ? '✓' : '✕'}
                    </span>
                    <span>{m.description}</span>
                  </div>
                  <div className="og-kpi-metric-item__detail">
                    Thực tế: <strong>{String(m.actualValue ?? '---')}</strong> · Chuẩn: {m.requiredRule}
                  </div>
                  {m.reason && <div className="og-kpi-metric-item__reason">{m.reason}</div>}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Aligned Queue Filter Bar */}
      <section className="og-kpi-filter-bar" aria-label="Bộ lọc hàng đợi KPI">
        <div className="og-kpi-filter-bar__fields">
          <div className="og-kpi-field og-kpi-field--cycle">
            <label htmlFor="kpi-filter-cycle" className="og-kpi-field__label">
              Chu kỳ tháng
            </label>
            <input
              id="kpi-filter-cycle"
              className="og-kpi-input"
              aria-label="Lọc theo chu kỳ tháng"
              placeholder="VD: 2026-11"
              value={cycleMonthFilter}
              onChange={(e) => setCycleMonthFilter(e.target.value)}
            />
          </div>

          <div className="og-kpi-field og-kpi-field--seller">
            <label htmlFor="kpi-filter-seller" className="og-kpi-field__label">
              ID Người bán
            </label>
            <input
              id="kpi-filter-seller"
              className="og-kpi-input"
              aria-label="Lọc theo ID người bán"
              type="number"
              min={1}
              placeholder="VD: 102"
              value={sellerIdFilter}
              onChange={(e) => setSellerIdFilter(e.target.value)}
            />
          </div>

          <div className="og-kpi-field og-kpi-field--status">
            <span className="og-kpi-field__label">Trạng thái</span>
            <Select
              hideLabel
              label="Trạng thái đánh giá"
              value={statusFilter}
              onChange={(val) => setStatusFilter(val)}
              options={[
                { value: 'ALL', label: 'Tất cả trạng thái' },
                { value: 'PENDING_APPROVAL', label: 'Chờ phê duyệt' },
                { value: 'APPROVED_GRANTED', label: 'Đã cấp xu' },
                { value: 'INELIGIBLE', label: 'Chưa đạt chỉ tiêu' },
                { value: 'NEEDS_RECONCILIATION', label: 'Cần đối soát' },
              ]}
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              className="og-kpi-clear-btn"
              onClick={() => {
                setCycleMonthFilter('');
                setSellerIdFilter('');
                setStatusFilter('ALL');
              }}
            >
              Xóa lọc
            </button>
          )}
        </div>
      </section>

      {/* Evaluations Queue Table */}
      <section className="og-kpi-table-card" aria-label="Danh sách đánh giá KPI">
        <div className={`og-kpi-table-wrap ${loading && hasLoadedOnce ? 'is-refreshing' : ''}`}>
          <table className="og-kpi-table">
            <thead>
              <tr>
                <th>Seller / Chu kỳ</th>
                <th>Thâm niên</th>
                <th className="is-num">Tin duyệt</th>
                <th className="is-num">Đơn hoàn tất (2T)</th>
                <th className="is-num">Tỷ lệ hoàn</th>
                <th className="is-num">Vi phạm (2T)</th>
                <th className="is-num">Thưởng dự kiến</th>
                <th>Trạng thái</th>
                <th className="is-num">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading && !hasLoadedOnce ? (
                <tr>
                  <td colSpan={9} style={{ padding: '18px' }}>
                    <LoadingSkeleton type="text" count={3} height={36} />
                  </td>
                </tr>
              ) : evaluations.length === 0 ? (
                <tr>
                  <td colSpan={9} className="og-kpi-table__empty">
                    Chưa có bản ghi đánh giá KPI nào khớp bộ lọc. Hãy nhập ID Người bán ở khung trên để chạy thử hoặc đánh giá một chu kỳ đã kết thúc.
                  </td>
                </tr>
              ) : (
                evaluations.map((row) => (
                  <tr key={row.evaluationId}>
                    <td>
                      <div className="og-kpi-table__seller">Seller #{row.sellerId}</div>
                      <div className="og-kpi-table__meta">
                        Chu kỳ {row.cycleMonth} · {row.policyVersion}
                      </div>
                    </td>
                    <td>
                      <Badge variant={row.tenureMet ? 'success' : 'neutral'}>
                        {row.tenureMet ? 'Đạt (≥ 6T)' : 'Chưa đạt'}
                      </Badge>
                    </td>
                    <td className="is-num">{row.approvedListingsCount}</td>
                    <td className="is-num">{row.completedOrders2m}</td>
                    <td className="is-num">
                      {row.returnRatePercent !== null && row.returnRatePercent !== undefined
                        ? `${Number(row.returnRatePercent).toFixed(2)}%`
                        : '0.00%'}
                    </td>
                    <td className="is-num">{row.verifiedReports2m}</td>
                    <td className="is-num og-kpi-table__reward">{formatCoins(row.rewardCoins)}</td>
                    <td>{renderEvaluationBadge(row.status)}</td>
                    <td className="is-num">
                      <div className="og-kpi-table__actions">
                        {row.status === 'PENDING_APPROVAL' && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              setApproveTarget(row);
                              setApprovalNote('');
                            }}
                          >
                            Phê duyệt &amp; Cấp xu
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void openSellerGrantsModal(row.sellerId)}
                        >
                          Lịch sử / Thu hồi
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Confirm Approve & Grant Dialog */}
      <ConfirmDialog
        isOpen={Boolean(approveTarget)}
        title="Phê duyệt & Cấp xu thưởng KPI Seller"
        message={
          approveTarget ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <p style={{ margin: 0 }}>
                Xác nhận cấp <strong>{formatCoins(approveTarget.rewardCoins)}</strong> vào ví Xu tích lũy cho{' '}
                <strong>Seller #{approveTarget.sellerId}</strong> (Chu kỳ {approveTarget.cycleMonth})?
              </p>
              <div className="og-kpi-field">
                <label htmlFor="kpi-approval-note" className="og-kpi-field__label">
                  Ghi chú phê duyệt (không bắt buộc)
                </label>
                <input
                  id="kpi-approval-note"
                  className="og-kpi-input"
                  value={approvalNote}
                  onChange={(e) => setApprovalNote(e.target.value)}
                  placeholder="VD: Đã kiểm tra đủ 5 chỉ tiêu KPI tháng"
                />
              </div>
            </div>
          ) : (
            ''
          )
        }
        confirmText="Phê duyệt & Cấp xu"
        cancelText="Hủy bỏ"
        variant="primary"
        isLoading={isApproving}
        onConfirm={() => void handleApproveGrant()}
        onCancel={() => {
          if (!isApproving) {
            setApproveTarget(null);
            setApprovalNote('');
          }
        }}
      />

      {/* Seller Grant History & Clawback Modal */}
      {grantsSellerId !== null && (
        <div
          className="og-kpi-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Lịch sử thưởng KPI Seller #${grantsSellerId}`}
        >
          <div className="og-kpi-modal">
            <div className="og-kpi-modal__head">
              <h2 className="og-kpi-modal__title">
                Lịch sử cấp thưởng &amp; Thu hồi — Seller #{grantsSellerId}
              </h2>
              <button
                type="button"
                className="og-kpi-modal__close"
                aria-label="Đóng lịch sử thưởng KPI"
                onClick={() => {
                  setGrantsSellerId(null);
                  setClawbackGrant(null);
                }}
              >
                ✕
              </button>
            </div>

            {grantsLoading ? (
              <LoadingSkeleton type="text" count={2} height={48} />
            ) : grantsError ? (
              <Alert type="danger">{grantsError}</Alert>
            ) : sellerGrants.length === 0 ? (
              <div className="og-kpi-eval-result">
                Người bán này chưa có lần cấp thưởng KPI nào.
              </div>
            ) : (
              <div className="og-kpi-grant-list">
                {sellerGrants.map((g) => {
                  const canClawback = g.status !== 'CLAWED_BACK' && g.grantedAmount > g.clawedBackAmount;
                  return (
                    <div key={g.grantId} className="og-kpi-grant-row">
                      <div>
                        <div className="og-kpi-grant-row__title">
                          Chu kỳ {g.cycleMonth} · Cấp {formatCoins(g.grantedAmount)} (
                          {GRANT_STATUS_LABELS[g.status] ?? g.status})
                        </div>
                        <div className="og-kpi-grant-row__meta">
                          Đã thu hồi: {formatCoins(g.clawedBackAmount)} · Cấp lúc:{' '}
                          {formatDateTime(g.grantedAt)}
                        </div>
                        {g.approvalNote && (
                          <div className="og-kpi-grant-row__note">Ghi chú: {g.approvalNote}</div>
                        )}
                      </div>
                      {canClawback && (
                        <Button variant="danger" size="sm" onClick={() => openClawbackForm(g)}>
                          Thu hồi xu (Clawback)
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Clawback inline form */}
            {clawbackGrant && (
              <form className="og-kpi-clawback-form" onSubmit={handleSubmitClawback}>
                <div className="og-kpi-clawback-form__title">
                  Thu hồi khoản thưởng chu kỳ {clawbackGrant.cycleMonth}
                </div>
                {clawbackError && <Alert type="danger">{clawbackError}</Alert>}
                <div className="og-kpi-field">
                  <label htmlFor="clawback-amount" className="og-kpi-field__label">
                    Số xu thu hồi (để trống = thu hồi phần còn lại)
                  </label>
                  <input
                    id="clawback-amount"
                    className="og-kpi-input"
                    type="number"
                    min={1}
                    value={clawbackAmount}
                    onChange={(e) => setClawbackAmount(e.target.value)}
                    disabled={isClawingBack}
                  />
                </div>
                <div className="og-kpi-field">
                  <label htmlFor="clawback-reason" className="og-kpi-field__label">
                    Lý do thu hồi *
                  </label>
                  <input
                    id="clawback-reason"
                    className="og-kpi-input"
                    value={clawbackReason}
                    onChange={(e) => setClawbackReason(e.target.value)}
                    required
                    disabled={isClawingBack}
                    placeholder="VD: Phát hiện đơn hàng hoàn trả / gian lận sau khi chốt chu kỳ"
                  />
                </div>
                <div className="og-kpi-modal__footer" style={{ marginTop: 0 }}>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    disabled={isClawingBack}
                    onClick={() => setClawbackGrant(null)}
                  >
                    Hủy
                  </Button>
                  <Button variant="danger" size="sm" type="submit" isLoading={isClawingBack}>
                    Xác nhận thu hồi
                  </Button>
                </div>
              </form>
            )}

            <div className="og-kpi-modal__footer">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setGrantsSellerId(null);
                  setClawbackGrant(null);
                }}
              >
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
