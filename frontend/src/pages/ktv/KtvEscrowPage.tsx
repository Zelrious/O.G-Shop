import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  Alert, Badge, Button, DataTable, EmptyState, LoadingSkeleton, PageHeader, Pagination, Select, StatCard, StatRow,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatVnd } from '../../shared/utils/currency';
import { ESCROW_STATUS, formatEscrowTime, holdReason, orderStatusLabel } from '../../features/management/escrowLabels';
import {
  buildKtvCaseTargetUrl,
  buildKtvOrderDetailUrl,
  ktvEscrowApi,
  type EscrowListResponse,
  type EscrowOrderItemSummary,
} from '../../features/management/ktvEscrowApi';

const PAGE_SIZE = 20;
const STATUS_OPTIONS = [
  { value: 'ALL', label: 'Tất cả trạng thái ký quỹ' },
  ...Object.entries(ESCROW_STATUS).map(([value, meta]) => ({ value, label: meta.label })),
];

function AmountLines({ order }: { order: EscrowOrderItemSummary }) {
  const others = [
    ['Đã giải ngân', order.releasedSimulatedAmountVnd],
    ['Đã hoàn', order.refundedAmountVnd],
    ['Chờ xác nhận', order.pendingConfirmationAmountVnd],
    ['Lỗi', order.failedOperationAmountVnd],
  ].filter(([, amount]) => Number(amount) > 0);
  return (
    <>
      <strong>{formatVnd(order.heldAmountVnd)}</strong>
      {others.map(([label, amount]) => <small key={label}>{label}: {formatVnd(Number(amount))}</small>)}
    </>
  );
}

export const KtvEscrowPage: React.FC = () => {
  // Bộ lọc nằm trong địa chỉ trang để quay lại từ chi tiết đơn không mất chỗ đang xem.
  const [params, setParams] = useSearchParams();
  const { search } = useLocation();
  const query = params.get('q') ?? '';
  const status = params.get('status') ?? 'ALL';
  const page = Math.max(0, (Number(params.get('page')) || 1) - 1);

  const [searchInput, setSearchInput] = useState(query);
  const [data, setData] = useState<EscrowListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError(null);
    try {
      const res = await ktvEscrowApi.listEscrowOrders({ query, status, page, size: PAGE_SIZE });
      if (current === sequence.current) setData(res);
    } catch (err) {
      if (current !== sequence.current) return;
      setData(null);
      setError(err instanceof Error && err.message ? err.message : 'Không thể tải danh sách tiền giữ. Vui lòng thử lại.');
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [query, status, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyFilter = (next: { q?: string; status?: string; page?: number }) => {
    const merged = { q: query, status, page: 0, ...next };
    const target = new URLSearchParams();
    if (merged.q) target.set('q', merged.q);
    if (merged.status !== 'ALL') target.set('status', merged.status);
    if (merged.page > 0) target.set('page', String(merged.page + 1));
    setParams(target);
  };

  const summary = data?.summary;
  const amount = (value: number | undefined) => (value === undefined ? '—' : formatVnd(value));
  const filtered = Boolean(query) || status !== 'ALL';

  return (
    <section className="og-cx-page" aria-label="Dòng tiền Escrow">
      <PageHeader
        title="Dòng tiền Escrow"
        description="Tra cứu tiền đang giữ, đã hoàn và đã giải ngân mô phỏng theo từng đơn. Tiền được giữ 72 giờ sau khi giao hàng hợp lệ, hoặc đến khi hồ sơ đang mở được đóng."
        actions={<Button variant="outline" disabled={loading} onClick={() => void load()}>Tải lại dữ liệu</Button>}
      />
      <StatRow>
        <StatCard label="Đang giữ" value={amount(summary?.totalHeldAmountVnd)} hint={summary ? `Trên ${summary.totalOrdersCount} đơn` : undefined} icon={<ConsoleIcons.Lock size={18} />} />
        <StatCard label="Giữ do hồ sơ mở" value={amount(summary?.totalBlockedByCaseAmountVnd)} hint="Chưa giải ngân được đến khi đóng hồ sơ" icon={<ConsoleIcons.Scale size={18} />} />
        <StatCard label="Chờ xác nhận hoặc lỗi" value={summary ? formatVnd(summary.totalPendingConfirmationAmountVnd + summary.totalFailedAmountVnd) : '—'} hint={summary && `Trong đó lỗi: ${formatVnd(summary.totalFailedAmountVnd)}`} icon={<ConsoleIcons.AlertTriangle size={18} />} />
        <StatCard label="Đã giải ngân mô phỏng" value={amount(summary?.totalReleasedSimulatedAmountVnd)} hint={summary && `Đã hoàn tiền: ${formatVnd(summary.totalRefundedAmountVnd)}`} icon={<ConsoleIcons.CheckCircle size={18} />} />
      </StatRow>

      <form
        className="og-cx-filters"
        onSubmit={(event) => {
          event.preventDefault();
          applyFilter({ q: searchInput.trim() });
        }}
      >
        <input type="search" className="og-input" aria-label="Tìm theo mã đơn" placeholder="Mã đơn (ORD-123 hoặc 123), người mua, người bán…" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
        <Button type="submit">Tìm kiếm</Button>
        <Select hideLabel label="Trạng thái ký quỹ" value={status} onChange={(value) => applyFilter({ status: value })} options={STATUS_OPTIONS} />
        {filtered && <Button variant="ghost" onClick={() => { setSearchInput(''); setParams({}); }}>Xóa lọc</Button>}
      </form>

      {error && <Alert type="danger" data-testid="ktv-escrow-error">{error} <Button variant="outline" size="sm" onClick={() => void load()}>Thử lại</Button></Alert>}

      {!error && (
        <div className="og-cx-panel" aria-busy={loading}>
          {!data ? <LoadingSkeleton height={220} /> : data.items.length === 0 ? (
            <EmptyState title="Không có đơn ký quỹ phù hợp" description={filtered ? 'Thử đổi từ khóa hoặc trạng thái.' : 'Đơn đã thanh toán sẽ xuất hiện tại đây.'} />
          ) : (
            <DataTable
              caption="Đơn hàng ký quỹ"
              rows={data.items}
              rowKey={(order) => order.orderId}
              columns={[
                { key: 'order', header: 'Đơn hàng', render: (order) => <><strong>{order.orderCode}</strong><small>{orderStatusLabel(order.orderStatus)}</small>{order.groupOrderCount > 1 && <small>Nhóm {order.groupOrderCount} đơn</small>}</> },
                { key: 'product', header: 'Sản phẩm và các bên', render: (order) => <>{order.primaryProductTitle}{order.itemCount > 1 && ` (+${order.itemCount - 1})`}<small>{order.buyerName} mua của {order.sellerName}</small></> },
                { key: 'paid', header: 'Người mua trả', align: 'end', render: (order) => <>{formatVnd(order.buyerPaidGoodsVnd + order.buyerPaidShippingVnd)}{order.voucherSubsidyVnd + order.pointsSubsidyVnd > 0 && <small>Voucher, xu: {formatVnd(order.voucherSubsidyVnd + order.pointsSubsidyVnd)}</small>}</> },
                { key: 'held', header: 'Đang giữ', align: 'end', render: (order) => <AmountLines order={order} /> },
                { key: 'status', header: 'Trạng thái', render: (order) => <><Badge variant={ESCROW_STATUS[order.escrowStatus].variant}>{ESCROW_STATUS[order.escrowStatus].label}</Badge><small>{holdReason(order)}</small>{order.hasReleaseDecision && !order.releaseConfirmed && <small>Có quyết định giải ngân, chưa xác nhận</small>}</> },
                { key: 'deadline', header: 'Mốc 72 giờ', render: (order) => <>{formatEscrowTime(order.releaseDeadlineAt)}{order.validDeliveredAt && <small>Giao {formatEscrowTime(order.validDeliveredAt)}</small>}</> },
                {
                  key: 'open',
                  header: <span className="og-sr-only">Thao tác</span>,
                  align: 'end',
                  render: (order) => (
                    <div className="og-cx-row-actions">
                      <Link className="og-button og-button--outline og-button--sm" to={buildKtvOrderDetailUrl(order.orderId)} state={{ from: search }} aria-label={`Chi tiết đơn ${order.orderCode}`}>Chi tiết</Link>
                      {order.hasOpenBlockingCase && order.openCaseId && (
                        <Link className="og-button og-button--ghost og-button--sm" to={buildKtvCaseTargetUrl(order.openCaseId, order.openCaseType, order.openCaseSource)}>Mở hồ sơ #{order.openCaseId}</Link>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          )}
          {data && data.totalPages > 1 && (
            <div className="og-cx-panel__foot"><Pagination total={data.totalElements} page={page} totalPages={data.totalPages} disabled={loading} onPage={(next) => applyFilter({ page: next })} /></div>
          )}
        </div>
      )}
    </section>
  );
};
