import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, ConfirmDialog, Input, Select } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  sellerKpiApi,
  SellerKpiEvaluationQueueItem,
  SellerKpiEvaluationResult,
  SellerKpiGrantResult,
} from '../../features/management/sellerKpiApi';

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

function defaultCycleMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function createClawbackCommandKey(grantId: string): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}`;
  return `KPI-CLAWBACK:${grantId}:${suffix}`;
}

export const SellerKpiRewardsPage: React.FC = () => {
  // Filter state
  const [cycleMonthFilter, setCycleMonthFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sellerIdFilter, setSellerIdFilter] = useState('');

  // Queue state
  const [evaluations, setEvaluations] = useState<SellerKpiEvaluationQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  // Evaluate form state
  const [evalSellerId, setEvalSellerId] = useState('');
  const [evalCycleMonth, setEvalCycleMonth] = useState(defaultCycleMonth());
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
      setLoading(false);
    }
  }, [cycleMonthFilter, statusFilter, sellerIdFilter]);

  useEffect(() => {
    void loadEvaluations();
  }, [loadEvaluations]);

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
          message: `Đã lưu kết quả đánh giá KPI cho Seller #${result.sellerId} (Chu kỳ ${result.cycleMonth}) — Trạng thái: ${result.status}.`,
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
    const map: Record<string, { label: string; bg: string; color: string; border: string }> = {
      PENDING_APPROVAL: {
        label: 'CHỜ PHÊ DUYỆT',
        bg: 'rgba(217, 119, 6, 0.14)',
        color: 'var(--og-color-warning, #d97706)',
        border: 'rgba(217, 119, 6, 0.35)',
      },
      APPROVED_GRANTED: {
        label: 'ĐÃ CẤP XU',
        bg: 'rgba(22, 163, 74, 0.14)',
        color: 'var(--og-color-success, #16a34a)',
        border: 'rgba(22, 163, 74, 0.35)',
      },
      INELIGIBLE: {
        label: 'KHÔNG ĐỦ ĐIỀU KIỆN',
        bg: 'var(--og-color-bg)',
        color: 'var(--og-color-text-secondary)',
        border: 'var(--og-color-border)',
      },
      NEEDS_RECONCILIATION: {
        label: 'CẦN ĐỐI SOÁT',
        bg: 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.14))',
        color: 'var(--og-color-danger, #dc2626)',
        border: 'var(--og-color-danger-border, rgba(220, 38, 38, 0.35))',
      },
    };
    const cfg = map[status] ?? {
      label: status,
      bg: 'var(--og-color-bg)',
      color: 'var(--og-color-text-primary)',
      border: 'var(--og-color-border)',
    };
    return (
      <span
        style={{
          padding: '3px 9px',
          borderRadius: '12px',
          fontSize: '0.73rem',
          fontWeight: 700,
          background: cfg.bg,
          color: cfg.color,
          border: `1px solid ${cfg.border}`,
          whiteSpace: 'nowrap',
        }}
      >
        {cfg.label}
      </span>
    );
  };

  const pendingCount = evaluations.filter((e) => e.status === 'PENDING_APPROVAL').length;
  const grantedCount = evaluations.filter((e) => e.status === 'APPROVED_GRANTED').length;
  const ineligibleCount = evaluations.filter((e) => e.status === 'INELIGIBLE').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Xét thưởng KPI Người Bán (Hàng tháng)
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Đánh giá 5 chỉ tiêu KPI Seller, phê duyệt cấp xu thưởng vào ví Xu tích lũy và thu hồi (clawback) khi phát hiện gian lận.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadEvaluations()} disabled={loading}>
          <ConsoleIcons.Refresh size={15} />
          <span style={{ marginLeft: '6px' }}>{loading ? 'Đang tải...' : 'Làm mới hàng đợi'}</span>
        </Button>
      </div>

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* Summary Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Chờ phê duyệt cấp xu</div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-warning, #d97706)', marginTop: '4px' }}>
            {pendingCount}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Đã phê duyệt & cấp xu</div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-success, #16a34a)', marginTop: '4px' }}>
            {grantedCount}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Không đạt chỉ tiêu</div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-text-primary)', marginTop: '4px' }}>
            {ineligibleCount}
          </div>
        </Card>
      </div>

      {/* Evaluate Tool Card */}
      <Card title="Chạy đánh giá KPI thủ công theo Seller">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {evalError && <Alert type="danger">{evalError}</Alert>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
            <div style={{ minWidth: '180px', flex: '1 1 180px' }}>
              <label
                htmlFor="kpi-eval-seller-id"
                style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px', color: 'var(--og-color-text-secondary)' }}
              >
                ID Người bán *
              </label>
              <Input
                id="kpi-eval-seller-id"
                type="number"
                min={1}
                value={evalSellerId}
                onChange={(e) => setEvalSellerId(e.target.value)}
                placeholder="VD: 102"
              />
            </div>
            <div style={{ minWidth: '180px', flex: '1 1 180px' }}>
              <label
                htmlFor="kpi-eval-cycle-month"
                style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px', color: 'var(--og-color-text-secondary)' }}
              >
                Chu kỳ tháng (YYYY-MM)
              </label>
              <Input
                id="kpi-eval-cycle-month"
                type="text"
                value={evalCycleMonth}
                onChange={(e) => setEvalCycleMonth(e.target.value)}
                placeholder="2026-11"
              />
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <Button variant="outline" size="md" isLoading={isEvaluating} onClick={() => void handleEvaluate(true)}>
                Chạy thử (Dry-run)
              </Button>
              <Button variant="primary" size="md" isLoading={isEvaluating} onClick={() => void handleEvaluate(false)}>
                Đánh giá & Lưu hàng đợi
              </Button>
            </div>
          </div>

          {evalResult && (
            <div
              style={{
                padding: '16px',
                borderRadius: '10px',
                background: 'var(--og-color-bg)',
                border: '1px solid var(--og-color-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <strong style={{ color: 'var(--og-color-text-primary)' }}>
                  Kết quả {evalResult.dryRun ? 'Chạy thử' : 'Đã lưu'}: Seller #{evalResult.sellerId} • Chu kỳ {evalResult.cycleMonth}
                </strong>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {renderEvaluationBadge(evalResult.status)}
                  <strong style={{ color: 'var(--og-color-primary)' }}>
                    Thưởng dự kiến: {formatCoins(evalResult.rewardCoins)}
                  </strong>
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
                {evalResult.metrics.map((m) => (
                  <div
                    key={m.metricCode}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'var(--og-color-surface)',
                      border: `1px solid ${m.passed ? 'rgba(22, 163, 74, 0.35)' : 'var(--og-color-danger-border, rgba(220, 38, 38, 0.35))'}`,
                      fontSize: '0.82rem',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: 'var(--og-color-text-primary)' }}>
                      {m.passed ? '✓ ' : '✕ '}
                      {m.description}
                    </div>
                    <div style={{ color: 'var(--og-color-text-secondary)', marginTop: '3px' }}>
                      Thực tế: <strong>{String(m.actualValue ?? '---')}</strong> • Chuẩn: {m.requiredRule}
                    </div>
                    {m.reason && (
                      <div style={{ color: 'var(--og-color-danger, #dc2626)', fontSize: '0.76rem', marginTop: '2px' }}>
                        {m.reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Filter Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'var(--og-color-surface)',
          padding: '16px',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <Input
            aria-label="Lọc theo chu kỳ tháng"
            placeholder="Chu kỳ (VD: 2026-11)"
            value={cycleMonthFilter}
            onChange={(e) => setCycleMonthFilter(e.target.value)}
            style={{ width: '165px' }}
          />
          <Input
            aria-label="Lọc theo ID người bán"
            type="number"
            placeholder="ID Seller..."
            value={sellerIdFilter}
            onChange={(e) => setSellerIdFilter(e.target.value)}
            style={{ width: '140px' }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '0.84rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Trạng thái:</span>
          <Select
            hideLabel
            label="Trạng thái đánh giá"
            value={statusFilter}
            onChange={(val) => setStatusFilter(val)}
            options={[
              { value: 'ALL', label: 'Tất cả trạng thái' },
              { value: 'PENDING_APPROVAL', label: 'Chờ phê duyệt (PENDING_APPROVAL)' },
              { value: 'APPROVED_GRANTED', label: 'Đã cấp xu (APPROVED_GRANTED)' },
              { value: 'INELIGIBLE', label: 'Không đạt (INELIGIBLE)' },
              { value: 'NEEDS_RECONCILIATION', label: 'Cần đối soát (NEEDS_RECONCILIATION)' },
            ]}
          />
        </div>
      </div>

      {/* Evaluations Queue Table */}
      <div
        style={{
          background: 'var(--og-color-surface)',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
          overflow: 'hidden',
        }}
      >
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--og-color-border)',
                  color: 'var(--og-color-text-secondary)',
                  background: 'var(--og-color-bg)',
                }}
              >
                <th style={{ padding: '14px 16px' }}>Seller / Chu kỳ</th>
                <th style={{ padding: '14px 16px' }}>Thâm niên</th>
                <th style={{ padding: '14px 16px' }}>Tin duyệt</th>
                <th style={{ padding: '14px 16px' }}>Đơn hoàn tất (2T)</th>
                <th style={{ padding: '14px 16px' }}>Tỷ lệ hoàn</th>
                <th style={{ padding: '14px 16px' }}>Báo cáo xác thực</th>
                <th style={{ padding: '14px 16px' }}>Thưởng dự kiến</th>
                <th style={{ padding: '14px 16px' }}>Trạng thái</th>
                <th style={{ padding: '14px 16px', textAlign: 'right' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Đang tải hàng đợi đánh giá KPI...
                  </td>
                </tr>
              ) : evaluations.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Chưa có bản ghi đánh giá KPI nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                evaluations.map((row) => (
                  <tr key={row.evaluationId} style={{ borderBottom: '1px solid var(--og-color-surface-subtle)' }}>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ fontWeight: 700, color: 'var(--og-color-text-primary)' }}>Seller #{row.sellerId}</div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--og-color-text-secondary)' }}>
                        Chu kỳ: {row.cycleMonth} • {row.policyVersion}
                      </div>
                    </td>
                    <td style={{ padding: '14px 16px' }}>{row.tenureMet ? 'Đạt (≥ 2 tháng)' : 'Chưa đạt'}</td>
                    <td style={{ padding: '14px 16px', fontWeight: 600 }}>{row.approvedListingsCount}</td>
                    <td style={{ padding: '14px 16px', fontWeight: 600 }}>{row.completedOrders2m}</td>
                    <td style={{ padding: '14px 16px' }}>
                      {row.returnRatePercent !== null && row.returnRatePercent !== undefined
                        ? `${Number(row.returnRatePercent).toFixed(2)}%`
                        : '0.00%'}
                    </td>
                    <td style={{ padding: '14px 16px' }}>{row.verifiedReports2m}</td>
                    <td style={{ padding: '14px 16px', fontWeight: 700, color: 'var(--og-color-primary)' }}>
                      {formatCoins(row.rewardCoins)}
                    </td>
                    <td style={{ padding: '14px 16px' }}>{renderEvaluationBadge(row.status)}</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: '8px' }}>
                        {row.status === 'PENDING_APPROVAL' && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              setApproveTarget(row);
                              setApprovalNote('');
                            }}
                          >
                            Phê duyệt & Cấp xu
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
      </div>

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
              <div>
                <label
                  htmlFor="kpi-approval-note"
                  style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}
                >
                  Ghi chú phê duyệt (không bắt buộc)
                </label>
                <Input
                  id="kpi-approval-note"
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
          role="dialog"
          aria-modal="true"
          aria-label={`Lịch sử thưởng KPI Seller #${grantsSellerId}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
            backdropFilter: 'blur(2px)',
          }}
        >
          <div
            style={{
              background: 'var(--og-color-surface)',
              borderRadius: '14px',
              border: '1px solid var(--og-color-border)',
              padding: '24px',
              width: '100%',
              maxWidth: '680px',
              maxHeight: '85vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
                Lịch sử cấp thưởng & Thu hồi (Clawback) — Seller #{grantsSellerId}
              </h2>
              <button
                type="button"
                aria-label="Đóng lịch sử thưởng KPI"
                onClick={() => {
                  setGrantsSellerId(null);
                  setClawbackGrant(null);
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--og-color-text-muted)',
                  fontSize: '1.2rem',
                  cursor: 'pointer',
                }}
              >
                ✕
              </button>
            </div>

            {grantsLoading ? (
              <div style={{ padding: '18px', color: 'var(--og-color-text-secondary)' }}>Đang tải lịch sử cấp thưởng...</div>
            ) : grantsError ? (
              <Alert type="danger">{grantsError}</Alert>
            ) : sellerGrants.length === 0 ? (
              <div
                style={{
                  padding: '18px',
                  borderRadius: '8px',
                  background: 'var(--og-color-bg)',
                  border: '1px solid var(--og-color-border)',
                  color: 'var(--og-color-text-secondary)',
                }}
              >
                Người bán này chưa có lần cấp thưởng KPI nào.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {sellerGrants.map((g) => {
                  const canClawback = g.status !== 'CLAWED_BACK' && g.grantedAmount > g.clawedBackAmount;
                  return (
                    <div
                      key={g.grantId}
                      style={{
                        padding: '12px 14px',
                        borderRadius: '8px',
                        background: 'var(--og-color-bg)',
                        border: '1px solid var(--og-color-border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '12px',
                        fontSize: '0.84rem',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--og-color-text-primary)' }}>
                          Chu kỳ {g.cycleMonth} • Cấp {formatCoins(g.grantedAmount)} ({g.status})
                        </div>
                        <div style={{ color: 'var(--og-color-text-secondary)', marginTop: '2px' }}>
                          Đã thu hồi: {formatCoins(g.clawedBackAmount)} • Cấp lúc: {formatDateTime(g.grantedAt)}
                        </div>
                        {g.approvalNote && (
                          <div style={{ color: 'var(--og-color-text-muted)', fontSize: '0.78rem', marginTop: '2px' }}>
                            Ghi chú: {g.approvalNote}
                          </div>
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
              <form
                onSubmit={handleSubmitClawback}
                style={{
                  marginTop: '18px',
                  padding: '16px',
                  borderRadius: '10px',
                  border: '1px solid var(--og-color-danger-border, rgba(220, 38, 38, 0.35))',
                  background: 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.06))',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--og-color-danger, #dc2626)' }}>
                  Thu hồi khoản thưởng chu kỳ {clawbackGrant.cycleMonth}
                </div>
                {clawbackError && <Alert type="danger">{clawbackError}</Alert>}
                <div>
                  <label htmlFor="clawback-amount" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '4px' }}>
                    Số xu thu hồi (để trống = thu hồi phần còn lại)
                  </label>
                  <Input
                    id="clawback-amount"
                    type="number"
                    min={1}
                    value={clawbackAmount}
                    onChange={(e) => setClawbackAmount(e.target.value)}
                    disabled={isClawingBack}
                  />
                </div>
                <div>
                  <label htmlFor="clawback-reason" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '4px' }}>
                    Lý do thu hồi *
                  </label>
                  <Input
                    id="clawback-reason"
                    value={clawbackReason}
                    onChange={(e) => setClawbackReason(e.target.value)}
                    required
                    disabled={isClawingBack}
                    placeholder="VD: Phát hiện đơn hàng hoàn trả / gian lận sau khi chốt chu kỳ"
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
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

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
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
