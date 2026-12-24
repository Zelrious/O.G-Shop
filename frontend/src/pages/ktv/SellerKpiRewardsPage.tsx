import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Badge, Button, ConfirmDialog, DataTable, DetailSection, EmptyState, InfoTooltip, Input, LoadingSkeleton, Modal, PageHeader,
  ReasonField, Select, StatCard, StatRow, type BadgeVariant,
} from '../../shared/components';
import { formatNumber } from '../../shared/utils/currency';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  sellerKpiApi,
  type SellerKpiEvaluationQueueItem,
  type SellerKpiEvaluationResult,
  type SellerKpiGrantResult,
} from '../../features/management/sellerKpiApi';

function formatCoins(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return `${formatNumber(Math.round(safe))} Xu`;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

const CYCLE_COUNT = 13;

/** Tháng đang diễn ra đứng đầu, sau đó là các tháng đã kết thúc. */
function recentCycles(now = new Date()): string[] {
  return Array.from({ length: CYCLE_COUNT }, (_, index) => {
    const month = new Date(now.getFullYear(), now.getMonth() - index, 1);
    return `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  });
}

const cycleLabel = (cycle: string) => `Tháng ${cycle.slice(5)}/${cycle.slice(0, 4)}`;

function createClawbackCommandKey(grantId: string): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}`;
  return `KPI-CLAWBACK:${grantId}:${suffix}`;
}

const STATUS_BADGE_MAP: Record<string, { label: string; variant: BadgeVariant }> = {
  PENDING_APPROVAL: { label: 'Chờ phê duyệt', variant: 'warning' },
  APPROVED_GRANTED: { label: 'Đã cấp xu', variant: 'success' },
  INELIGIBLE: { label: 'Chưa đạt', variant: 'neutral' },
  NEEDS_RECONCILIATION: { label: 'Cần đối soát', variant: 'danger' },
};

const CRITERIA = [
  'Bán hàng từ 6 tháng trở lên',
  'Có ít nhất 5 tin được duyệt',
  'Có ít nhất 1 đơn hoàn tất trong 2 tháng',
  'Tỷ lệ hoàn không quá 20%, tính khi đã giao từ 3 đơn',
  'Không quá 5 vi phạm đã xác thực trong 2 tháng',
];

const metricValue = (value: unknown) => (value === true ? 'Có' : value === false ? 'Không' : String(value ?? '—'));

const GRANT_STATUS_LABELS: Record<string, string> = {
  GRANTED: 'Đã cấp xu',
  PARTIALLY_CLAWED_BACK: 'Đã thu hồi một phần',
  CLAWED_BACK: 'Đã thu hồi toàn bộ',
};

export const SellerKpiRewardsPage: React.FC = () => {
  const [cycles] = useState(() => recentCycles());
  const [draft, setDraft] = useState({ cycleMonth: '', sellerId: '' });
  const [filter, setFilter] = useState(draft);
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [evaluations, setEvaluations] = useState<SellerKpiEvaluationQueueItem[]>([]);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);
  const sequence = useRef(0);

  // Mặc định là tháng liền trước: chỉ tháng đã kết thúc mới lưu được kết quả chính thức.
  const [evalSellerId, setEvalSellerId] = useState('');
  const [evalCycleMonth, setEvalCycleMonth] = useState(cycles[1]);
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
    const current = ++sequence.current;
    setLoading(true);
    setError(null);
    try {
      // Lọc trạng thái ở trình duyệt để các thẻ số liệu luôn đếm đủ mọi trạng thái.
      const rows = await sellerKpiApi.listEvaluations({
        cycleMonth: filter.cycleMonth || undefined,
        sellerId: filter.sellerId ? Number(filter.sellerId) : undefined,
      });
      if (current === sequence.current) setEvaluations(rows);
    } catch (err: unknown) {
      if (current === sequence.current) setError(err instanceof Error ? err.message : 'Không thể tải danh sách xét thưởng KPI người bán.');
    } finally {
      if (current === sequence.current) {
        setHasLoadedOnce(true);
        setLoading(false);
      }
    }
  }, [filter]);

  useEffect(() => {
    void loadEvaluations();
  }, [loadEvaluations]);

  const handleEvaluate = async (dryRun: boolean) => {
    const parsedId = Number(evalSellerId.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      setEvalError('Vui lòng nhập ID người bán (số nguyên dương) hợp lệ.');
      return;
    }
    setIsEvaluating(true);
    setEvalError(null);
    setFeedback(null);
    try {
      const result = await sellerKpiApi.evaluate({
        sellerId: parsedId,
        cycleMonth: evalCycleMonth,
        dryRun,
      });
      setEvalResult(result);
      if (!dryRun) {
        setFeedback({
          type: 'success',
          message: `Đã lưu kết quả đánh giá KPI cho người bán #${result.sellerId} (${cycleLabel(result.cycleMonth)}): ${STATUS_BADGE_MAP[result.status]?.label ?? result.status}.`,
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
        message: `Đã phê duyệt và cấp ${formatCoins(granted.grantedAmount)} cho người bán #${granted.sellerId} (${cycleLabel(granted.cycleMonth)}).`,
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

  const handleSubmitClawback = async () => {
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
        message: `Đã thu hồi ${formatCoins(res.recoveredAmount)} từ người bán #${res.sellerId}.${res.unrecoveredAmount > 0 ? ` Ví không đủ xu, còn thiếu ${formatCoins(res.unrecoveredAmount)}.` : ''}`,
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
  const visible = statusFilter === 'ALL' ? evaluations : evaluations.filter((row) => row.status === statusFilter);
  const filtered = Boolean(filter.cycleMonth || filter.sellerId || statusFilter !== 'ALL');
  const closeGrants = () => {
    setGrantsSellerId(null);
    setClawbackGrant(null);
  };

  return (
    <section className="og-cx-page" aria-label="Thưởng KPI người bán">
      <PageHeader
        title="Thưởng KPI người bán"
        description="Kiểm tra 5 chỉ tiêu hằng tháng, phê duyệt cấp xu thưởng và thu hồi khi phát hiện sai phạm."
        actions={<Button variant="outline" onClick={() => void loadEvaluations()} disabled={loading}>Làm mới danh sách</Button>}
      />
      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error} <Button variant="outline" size="sm" onClick={() => void loadEvaluations()}>Thử lại</Button></Alert>}

      <StatRow>
        <StatCard label="Chờ phê duyệt" value={hasLoadedOnce ? pendingCount : '…'} tone="warning" icon={<ConsoleIcons.History size={18} />} />
        <StatCard label="Đã cấp xu" value={hasLoadedOnce ? grantedCount : '…'} tone="success" icon={<ConsoleIcons.CheckCircle size={18} />} />
        <StatCard label="Chưa đạt" value={hasLoadedOnce ? ineligibleCount : '…'} tone="neutral" icon={<ConsoleIcons.XCircle size={18} />} />
        <StatCard label={<>Cần đối soát<InfoTooltip ariaLabel="Khi nào cần đối soát" content="Kết quả cuối tháng khác với lúc cấp xu." /></>} value={hasLoadedOnce ? reconciliationCount : '…'} tone="danger" icon={<ConsoleIcons.AlertTriangle size={18} />} />
      </StatRow>

      <div className="og-cx-wide">
        <div className="og-cx-panel">
          <DetailSection title="Đánh giá một người bán" note="Chạy thử không lưu dữ liệu và dùng được cho cả tháng đang diễn ra. Chỉ tháng đã kết thúc mới lưu được.">
            <form className="og-cx-filters" onSubmit={(event) => { event.preventDefault(); void handleEvaluate(true); }}>
              <Input id="kpi-eval-seller-id" label="ID Người bán" required type="number" min={1} value={evalSellerId} onChange={(event) => setEvalSellerId(event.target.value)} placeholder="Ví dụ: 102" />
              <Select label="Chu kỳ" value={evalCycleMonth} onChange={setEvalCycleMonth} options={cycles.map((cycle, index) => ({ value: cycle, label: cycleLabel(cycle) + (index === 0 ? ' (đang diễn ra)' : '') }))} />
              <Button type="submit" variant="outline" disabled={isEvaluating}>Chạy thử</Button>
              <Button type="button" disabled={isEvaluating || evalCycleMonth === cycles[0]} onClick={() => void handleEvaluate(false)}>Đánh giá và lưu</Button>
            </form>
            {evalError && <Alert type="danger">{evalError}</Alert>}
          </DetailSection>
          {evalResult && (
            <DetailSection title={`${evalResult.dryRun ? 'Kết quả chạy thử' : 'Kết quả đã lưu'}: người bán #${evalResult.sellerId}, ${cycleLabel(evalResult.cycleMonth).toLocaleLowerCase('vi')}`}>
              <div className="og-cx-badges">{renderEvaluationBadge(evalResult.status)}<span>Thưởng dự kiến: <strong>{formatCoins(evalResult.rewardCoins)}</strong></span></div>
              <ul className="og-cx-metrics">
                {evalResult.metrics.map((metric) => (
                  <li key={metric.metricCode}>
                    <Badge variant={metric.passed ? 'success' : 'danger'}>{metric.passed ? 'Đạt' : 'Chưa đạt'}</Badge>
                    <strong>{metric.description}</strong>
                    <small>Thực tế: {metricValue(metric.actualValue)}</small>
                    {metric.reason && <small>{metric.reason}</small>}
                  </li>
                ))}
              </ul>
            </DetailSection>
          )}
        </div>
        <div className="og-cx-panel">
          <DetailSection title="5 chỉ tiêu xét thưởng" note="Thưởng tối đa 10,000 xu mỗi tháng.">
            <ul className="og-cx-criteria">{CRITERIA.map((item) => <li key={item}>{item}</li>)}</ul>
          </DetailSection>
        </div>
      </div>

      <form className="og-cx-filters" aria-label="Lọc danh sách đánh giá" onSubmit={(event) => { event.preventDefault(); setFilter({ ...draft, sellerId: draft.sellerId.trim() }); }}>
        <input className="og-input" type="number" min={1} aria-label="Lọc theo ID người bán" placeholder="ID người bán" value={draft.sellerId} onChange={(event) => setDraft({ ...draft, sellerId: event.target.value })} />
        <Select hideLabel label="Lọc theo chu kỳ" value={draft.cycleMonth} onChange={(cycleMonth) => { setDraft({ ...draft, cycleMonth }); setFilter({ ...filter, cycleMonth }); }} options={[{ value: '', label: 'Mọi chu kỳ' }, ...cycles.map((cycle) => ({ value: cycle, label: cycleLabel(cycle) }))]} />
        <Select hideLabel label="Trạng thái đánh giá" value={statusFilter} onChange={setStatusFilter} options={[{ value: 'ALL', label: 'Tất cả trạng thái' }, ...Object.entries(STATUS_BADGE_MAP).map(([value, meta]) => ({ value, label: meta.label }))]} />
        <Button type="submit" variant="outline">Lọc</Button>
        {filtered && <Button variant="ghost" onClick={() => { const empty = { cycleMonth: '', sellerId: '' }; setDraft(empty); setFilter(empty); setStatusFilter('ALL'); }}>Xóa lọc</Button>}
      </form>

      <div className="og-cx-panel" aria-busy={loading}>
        {!hasLoadedOnce ? <LoadingSkeleton height={180} /> : visible.length === 0 ? !error && (
          <EmptyState title="Chưa có đánh giá nào" description={filtered ? 'Thử đổi hoặc xóa bộ lọc.' : 'Nhập ID người bán ở trên để đánh giá một chu kỳ đã kết thúc.'} />
        ) : (
          <DataTable
            caption="Danh sách đánh giá KPI"
            rows={visible}
            rowKey={(row) => row.evaluationId}
            columns={[
              { key: 'seller', header: 'Người bán', render: (row) => <><strong>Người bán #{row.sellerId}</strong><small>{cycleLabel(row.cycleMonth)}</small></> },
              { key: 'tenure', header: 'Thâm niên', render: (row) => (row.tenureMet ? 'Đạt' : 'Chưa đạt') },
              { key: 'listings', header: 'Tin duyệt', align: 'end', render: (row) => row.approvedListingsCount },
              { key: 'orders', header: 'Đơn hoàn tất', align: 'end', render: (row) => row.completedOrders2m },
              { key: 'returns', header: 'Tỷ lệ hoàn', align: 'end', render: (row) => <>{row.returnRatePercent == null ? '—' : `${Number(row.returnRatePercent).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`}<small>{row.returnedOrders2m}/{row.deliveredOrders2m} đơn giao</small></> },
              { key: 'reports', header: 'Vi phạm', align: 'end', render: (row) => row.verifiedReports2m },
              { key: 'reward', header: 'Thưởng', align: 'end', render: (row) => <strong>{formatCoins(row.rewardCoins)}</strong> },
              { key: 'status', header: 'Trạng thái', render: (row) => renderEvaluationBadge(row.status) },
              {
                key: 'actions',
                header: <span className="og-sr-only">Thao tác</span>,
                align: 'end',
                render: (row) => (
                  <div className="og-cx-row-actions">
                    {row.status === 'PENDING_APPROVAL' && <Button size="sm" aria-label={`Phê duyệt và cấp xu cho người bán #${row.sellerId}`} onClick={() => { setApproveTarget(row); setApprovalNote(''); }}>Cấp xu</Button>}
                    <Button variant="outline" size="sm" onClick={() => void openSellerGrantsModal(row.sellerId)}>Lịch sử / Thu hồi</Button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>

      <ConfirmDialog
        isOpen={approveTarget !== null}
        title="Phê duyệt và cấp xu thưởng"
        confirmText="Phê duyệt và cấp xu"
        cancelText="Hủy"
        isLoading={isApproving}
        onConfirm={() => void handleApproveGrant()}
        onCancel={() => { setApproveTarget(null); setApprovalNote(''); }}
        message={approveTarget && (
          <div className="og-cx-stack">
            <p>Cấp <strong>{formatCoins(approveTarget.rewardCoins)}</strong> vào ví xu của <strong>người bán #{approveTarget.sellerId}</strong> cho {cycleLabel(approveTarget.cycleMonth).toLocaleLowerCase('vi')}?</p>
            <ReasonField id="kpi-approval-note" label="Ghi chú phê duyệt" maxLength={500} value={approvalNote} onChange={setApprovalNote} disabled={isApproving} hint="Không bắt buộc." placeholder="Ví dụ: Đã kiểm tra đủ 5 chỉ tiêu" />
          </div>
        )}
      />

      {grantsSellerId !== null && (
        <Modal
          title={clawbackGrant ? `Thu hồi thưởng ${cycleLabel(clawbackGrant.cycleMonth).toLocaleLowerCase('vi')}` : `Lịch sử thưởng của người bán #${grantsSellerId}`}
          closeLabel="Đóng lịch sử thưởng KPI"
          busy={isClawingBack}
          onClose={closeGrants}
          footer={clawbackGrant ? (
            <>
              <Button type="button" variant="outline" disabled={isClawingBack} onClick={() => setClawbackGrant(null)}>Quay lại</Button>
              <Button type="submit" form="kpi-clawback" variant="danger" disabled={isClawingBack}>{isClawingBack ? 'Đang thu hồi…' : 'Xác nhận thu hồi'}</Button>
            </>
          ) : <Button variant="outline" onClick={closeGrants}>Đóng</Button>}
        >
          {clawbackGrant ? (
            <form id="kpi-clawback" className="og-cx-stack" noValidate onSubmit={(event) => { event.preventDefault(); void handleSubmitClawback(); }}>
              <p>Đã cấp {formatCoins(clawbackGrant.grantedAmount)}, còn thu hồi được {formatCoins(clawbackGrant.grantedAmount - clawbackGrant.clawedBackAmount)}.</p>
              <Input id="clawback-amount" label="Số xu thu hồi" type="number" min={1} value={clawbackAmount} onChange={(event) => setClawbackAmount(event.target.value)} disabled={isClawingBack} helperText="Để trống để thu hồi toàn bộ phần còn lại." />
              <ReasonField id="clawback-reason" label="Lý do thu hồi" required maxLength={500} value={clawbackReason} onChange={setClawbackReason} disabled={isClawingBack} placeholder="Ví dụ: Phát hiện đơn ảo sau khi chốt chu kỳ" hint="Ít nhất 5 ký tự." />
              {clawbackError && <Alert type="danger">{clawbackError}</Alert>}
            </form>
          ) : grantsLoading ? <LoadingSkeleton height={96} /> : grantsError ? <Alert type="danger">{grantsError}</Alert> : sellerGrants.length === 0 ? (
            <p className="og-cx-text">Người bán này chưa được cấp thưởng KPI lần nào.</p>
          ) : (
            <ul className="og-cx-links">
              {sellerGrants.map((grant) => (
                <li key={grant.grantId}>
                  <div>
                    <strong>{cycleLabel(grant.cycleMonth)}: {formatCoins(grant.grantedAmount)}</strong>
                    <small>{GRANT_STATUS_LABELS[grant.status] ?? grant.status} · {formatDateTime(grant.grantedAt)}</small>
                    {grant.clawedBackAmount > 0 && <small>Đã thu hồi {formatCoins(grant.clawedBackAmount)}</small>}
                    {grant.approvalNote && <small>Ghi chú: {grant.approvalNote}</small>}
                  </div>
                  {grant.status !== 'CLAWED_BACK' && grant.grantedAmount > grant.clawedBackAmount && <Button variant="danger-outline" size="sm" onClick={() => openClawbackForm(grant)}>Thu hồi xu</Button>}
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </section>
  );
};
