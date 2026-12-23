import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  Alert, Badge, Button, ConfirmDialog, DataTable, DetailSection, InfoList, LoadingSkeleton, PageHeader, ReasonField,
  StatCard, StatRow,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatVnd } from '../../shared/utils/currency';
import {
  caseStateLabel, caseTypeLabel, causeLabel, componentLabel, ESCROW_STATUS, formatEscrowTime, holdReason,
  operationLabel, OPERATION_STATE, orderStatusLabel,
} from '../../features/management/escrowLabels';
import {
  buildKtvCaseTargetUrl,
  buildKtvOrderDetailUrl,
  KtvApiError,
  ktvEscrowApi,
  type EscrowOrderDetailResponse,
} from '../../features/management/ktvEscrowApi';

/** UC82 (TASK-0157): KTV chỉ hủy được đơn đã thanh toán khi hàng chưa giao cho đơn vị vận chuyển. */
const KTV_CANCELLABLE_STATUSES = new Set(['PAID_HELD', 'SELLER_CONFIRMED']);

const ERROR_TITLES: Record<number, string> = { 403: 'Không có quyền truy cập', 404: 'Không tìm thấy đơn hàng' };

export const KtvEscrowOrderDetailPage: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '';

  const [detail, setDetail] = useState<EscrowOrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const parsedId = orderId && /^\d+$/.test(orderId) ? Number(orderId) : null;

  const loadDetail = useCallback(async () => {
    if (parsedId === null) {
      setLoading(false);
      setDetail(null);
      setError({ status: 404, message: `Mã đơn hàng không hợp lệ (${orderId ?? ''}).` });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setDetail(await ktvEscrowApi.getEscrowOrderDetail(parsedId));
    } catch (err) {
      setDetail(null);
      const status = err instanceof KtvApiError ? err.status : undefined;
      setError({
        status,
        message:
          status === 404 ? `Không tìm thấy đơn hàng #${parsedId} trong hệ thống giám sát tiền giữ.`
            : status === 403 ? 'Bạn không có quyền xem chi tiết đơn hàng này.'
              : err instanceof Error ? err.message : `Không thể tải chi tiết đơn #${parsedId}.`,
      });
    } finally {
      setLoading(false);
    }
  }, [parsedId, orderId]);

  useEffect(() => {
    setDetail(null);
    setNotice(null);
    void loadDetail();
  }, [loadDetail]);

  const closeCancelDialog = () => {
    setShowCancelDialog(false);
    setCancelError(null);
  };

  const handleCancelOrder = async () => {
    if (parsedId === null || cancelling) return;
    const reason = cancelReason.trim();
    if (!reason) {
      setCancelError('Vui lòng nhập lý do hủy đơn.');
      return;
    }
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await ktvEscrowApi.cancelOrder(parsedId, reason);
      setNotice(res.message || 'Đã hủy đơn hàng.');
      setCancelReason('');
      closeCancelDialog();
      void loadDetail();
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Không thể hủy đơn hàng.');
    } finally {
      setCancelling(false);
    }
  };

  const order = detail?.order;
  const status = order && ESCROW_STATUS[order.escrowStatus];

  return (
    <section className="og-cx-page" aria-label="Chi tiết đơn ký quỹ">
      <Link className="og-cx-back" to={`/ktv/escrow${from}`}><ConsoleIcons.ChevronLeft size={16} />Quay lại Dòng tiền Escrow</Link>
      <PageHeader
        title={order ? `Chi tiết đơn hàng ${order.orderCode}` : `Chi tiết đơn hàng #${orderId ?? ''}`}
        description={order ? holdReason(order) : 'Theo dõi các khoản tiền giữ và lịch sử xử lý của đơn.'}
        actions={
          <>
            <Button variant="outline" onClick={() => void loadDetail()} disabled={loading}>Tải lại</Button>
            {order && KTV_CANCELLABLE_STATUSES.has(order.orderStatus) && (
              <Button variant="danger-outline" data-testid="ktv-cancel-order" disabled={cancelling} onClick={() => setShowCancelDialog(true)}>Hủy đơn</Button>
            )}
          </>
        }
      />
      {notice && <div role="status"><Alert type="success">{notice}</Alert></div>}
      {error && <Alert type="danger"><strong>{(error.status && ERROR_TITLES[error.status]) || 'Lỗi tải dữ liệu'}.</strong> {error.message}</Alert>}
      {loading && !detail && <div role="status" aria-label="Đang tải chi tiết đơn hàng"><LoadingSkeleton height={240} /></div>}

      {detail && order && status && (
        <>
          <div className="og-cx-badges">
            <Badge variant={status.variant}>{status.label}</Badge>
            <Badge variant="neutral">Đơn: {orderStatusLabel(order.orderStatus)}</Badge>
            {order.hasReleaseDecision && !order.releaseConfirmed && <Badge variant="warning">Có quyết định giải ngân, chưa xác nhận</Badge>}
          </div>
          <StatRow>
            <StatCard label="Người mua trả" value={formatVnd(order.buyerPaidGoodsVnd + order.buyerPaidShippingVnd)} hint={`Tiền hàng ${formatVnd(order.buyerPaidGoodsVnd)} · phí giao ${formatVnd(order.buyerPaidShippingVnd)}`} icon={<ConsoleIcons.CreditCard size={18} />} />
            <StatCard label="Sàn tài trợ" value={formatVnd(order.platformGoodsSubsidyVnd + order.platformShippingSubsidyVnd)} hint={`Voucher ${formatVnd(order.voucherSubsidyVnd)} · xu ${formatVnd(order.pointsSubsidyVnd)}`} icon={<ConsoleIcons.Ticket size={18} />} />
            <StatCard label="Đang giữ" value={formatVnd(order.heldAmountVnd)} icon={<ConsoleIcons.Lock size={18} />} />
            <StatCard label="Đã giải ngân mô phỏng" value={formatVnd(order.releasedSimulatedAmountVnd)} hint={`Đã hoàn tiền: ${formatVnd(order.refundedAmountVnd)}`} icon={<ConsoleIcons.CheckCircle size={18} />} />
          </StatRow>

          <div className="og-cx-wide">
            <div className="og-cx-stack">
              {detail.orderLines.length > 0 && (
                <div className="og-cx-panel">
                  <DetailSection title="Sản phẩm trong đơn">
                    <DataTable
                      caption="Sản phẩm trong đơn"
                      rows={detail.orderLines}
                      rowKey={(line) => line.productId}
                      columns={[
                        { key: 'title', header: 'Sản phẩm', render: (line) => <>{line.productTitle}<small>Số lượng {line.quantity}</small></> },
                        { key: 'price', header: 'Đơn giá', align: 'end', render: (line) => formatVnd(line.agreedPriceVnd) },
                        { key: 'discount', header: 'Voucher, xu', align: 'end', render: (line) => formatVnd(line.voucherAllocationVnd + line.pointsAllocationVnd) },
                        { key: 'paid', header: 'Người mua trả', align: 'end', render: (line) => <strong>{formatVnd(line.buyerLineTotalVnd)}</strong> },
                      ]}
                    />
                  </DetailSection>
                </div>
              )}
              <div className="og-cx-panel">
                <DetailSection title="Thành phần tiền ký quỹ">
                  {detail.fundComponents.length === 0 ? <p className="og-cx-text">Chưa có thành phần tiền.</p> : (
                    <DataTable
                      caption="Thành phần tiền ký quỹ"
                      rows={detail.fundComponents}
                      rowKey={(item) => item.componentId}
                      columns={[
                        { key: 'type', header: 'Khoản', render: (item) => componentLabel(item.componentType) },
                        { key: 'confirmed', header: 'Đã xác nhận', align: 'end', render: (item) => formatVnd(item.confirmedAmountVnd) },
                        { key: 'reserved', header: 'Đang chờ lệnh', align: 'end', render: (item) => formatVnd(item.reservedAmountVnd) },
                        { key: 'refunded', header: 'Đã hoàn', align: 'end', render: (item) => formatVnd(item.refundedAmountVnd) },
                        { key: 'released', header: 'Đã giải ngân', align: 'end', render: (item) => formatVnd(item.releasedAmountVnd) },
                        { key: 'held', header: 'Còn giữ', align: 'end', render: (item) => <strong>{formatVnd(item.remainingHeldVnd)}</strong> },
                      ]}
                    />
                  )}
                </DetailSection>
              </div>
              <div className="og-cx-panel">
                <DetailSection title="Lịch sử giải ngân và hoàn tiền">
                  {detail.settlementOperations.length === 0 ? <p className="og-cx-text">Chưa phát sinh giải ngân hoặc hoàn tiền.</p> : (
                    <DataTable
                      caption="Lịch sử giải ngân và hoàn tiền"
                      rows={detail.settlementOperations}
                      rowKey={(operation) => operation.operationId}
                      columns={[
                        { key: 'operation', header: 'Nghiệp vụ', render: (operation) => <>{operationLabel(operation.operationType)}<small>{componentLabel(operation.componentType)}</small></> },
                        { key: 'cause', header: 'Căn cứ', render: (operation) => causeLabel(operation.causeType) },
                        { key: 'amount', header: 'Số tiền', align: 'end', render: (operation) => <strong>{formatVnd(operation.amountVnd)}</strong> },
                        {
                          key: 'state',
                          header: 'Kết quả',
                          render: (operation) => {
                            const state = OPERATION_STATE[operation.state] ?? { label: operation.state, variant: 'neutral' as const };
                            return <><Badge variant={state.variant}>{state.label}</Badge><small>{operation.confirmedAt ? formatEscrowTime(operation.confirmedAt) : operation.failureReason}</small></>;
                          },
                        },
                      ]}
                    />
                  )}
                </DetailSection>
              </div>
            </div>

            <div className="og-cx-stack">
              <div className="og-cx-panel">
                <DetailSection title="Thông tin đơn">
                  <InfoList
                    items={[
                      { label: 'Người mua', value: `${order.buyerName} (#${order.buyerId})` },
                      { label: 'Người bán', value: `${order.sellerName} (#${order.sellerId})` },
                      { label: 'Thanh toán', value: formatEscrowTime(order.paidConfirmedAt) },
                      { label: 'Giao hợp lệ', value: formatEscrowTime(order.validDeliveredAt) },
                      { label: 'Hạn 72 giờ', value: formatEscrowTime(order.releaseDeadlineAt) },
                    ]}
                  />
                </DetailSection>
              </div>
              <div className="og-cx-panel">
                <DetailSection title="Hồ sơ liên quan">
                  {detail.relatedCases.length === 0 ? <p className="og-cx-text">Đơn hàng chưa có hồ sơ liên quan.</p> : (
                    <ul className="og-cx-links">
                      {detail.relatedCases.map((item) => (
                        <li key={`${item.source}-${item.caseId}`}>
                          <div>
                            <strong>Hồ sơ {caseTypeLabel(item.caseType)} #{item.caseId}</strong>
                            <small>{caseStateLabel(item.state)}{item.latestDecisionOutcome && ` · ${caseStateLabel(item.latestDecisionOutcome)}`}</small>
                            {item.summary && <small>{item.summary}</small>}
                          </div>
                          <Link className="og-button og-button--outline og-button--sm" to={buildKtvCaseTargetUrl(item.caseId, item.caseType, item.source)} aria-label={`Mở hồ sơ #${item.caseId}`}>Mở</Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </DetailSection>
              </div>
              {detail.siblingOrderIds.length > 0 && (
                <div className="og-cx-panel">
                  <DetailSection title="Đơn cùng nhóm thanh toán">
                    <div className="og-cx-badges">
                      {detail.siblingOrderIds.map((id) => <Link key={id} className="og-button og-button--outline og-button--sm" to={buildKtvOrderDetailUrl(id)} state={{ from }}>ORD-{id}</Link>)}
                    </div>
                  </DetailSection>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        isOpen={showCancelDialog}
        title={`Hủy đơn hàng #${orderId ?? ''}?`}
        variant="danger"
        confirmText="Hủy đơn"
        cancelText="Quay lại"
        isLoading={cancelling}
        onConfirm={() => void handleCancelOrder()}
        onCancel={closeCancelDialog}
        message={
          <div className="og-cx-stack">
            <p>Vận đơn đang chờ lấy hàng (nếu có) cũng bị hủy. Người mua được hoàn toàn bộ tiền đã thanh toán và xu đã dùng; sản phẩm được mở bán lại.</p>
            <ReasonField id="ktv-cancel-reason" label="Lý do hủy" maxLength={500} value={cancelReason} onChange={setCancelReason} disabled={cancelling} placeholder="Ví dụ: Tin đăng vi phạm chính sách, người bán không thể giao hàng" hint="Bắt buộc. Lưu vào lịch sử đơn." />
            {cancelError && <Alert type="danger">{cancelError}</Alert>}
          </div>
        }
      />
    </section>
  );
};
