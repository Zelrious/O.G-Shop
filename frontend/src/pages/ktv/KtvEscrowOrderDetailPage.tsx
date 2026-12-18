import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  buildKtvCaseTargetUrl,
  buildKtvOrderDetailUrl,
  KtvApiError,
  ktvEscrowApi,
  type EscrowMonitorStatus,
  type EscrowOrderDetailResponse,
} from '../../features/management/ktvEscrowApi';
import { formatVnd } from '../../shared/utils/currency';
import { Alert } from '../../shared/components/Alert/Alert';
import { ConfirmDialog } from '../../shared/components/Dialog/ConfirmDialog';

/** UC82 (TASK-0157): KTV chỉ hủy được đơn đã thanh toán khi hàng chưa giao cho đơn vị vận chuyển. */
const KTV_CANCELLABLE_STATUSES = new Set(['PAID_HELD', 'SELLER_CONFIRMED']);

const STATUS_META: Record<EscrowMonitorStatus, { label: string; bg: string; color: string }> = {
  HELD: { label: 'ĐANG TẠM GIỮ', bg: '#fef3c7', color: '#92400e' },
  BLOCKED_BY_CASE: { label: 'GIỮ TIỀN · HỒ SƠ MỞ', bg: '#fee2e2', color: '#991b1b' },
  PENDING_CONFIRMATION: { label: 'CHỜ XÁC NHẬN XỬ LÝ', bg: '#e0e7ff', color: '#3730a3' },
  SETTLEMENT_FAILED: { label: 'XỬ LÝ LỖI', bg: '#fecaca', color: '#7f1d1d' },
  RELEASED: { label: 'ĐÃ GIẢI NGÂN MÔ PHỎNG', bg: '#dcfce7', color: '#166534' },
  REFUNDED: { label: 'ĐÃ HOÀN TIỀN', bg: '#e2e8f0', color: '#334155' },
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const KtvEscrowOrderDetailPage: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();

  const [detail, setDetail] = useState<EscrowOrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const parsedId = orderId && /^\d+$/.test(orderId) ? Number(orderId) : null;

  const loadDetail = useCallback(async () => {
    if (parsedId === null) {
      setLoading(false);
      setDetail(null);
      setErrorStatus(404);
      setErrorMessage(`Mã đơn hàng không hợp lệ (${orderId ?? ''}).`);
      return;
    }
    setLoading(true);
    setErrorStatus(null);
    setErrorMessage(null);
    try {
      const data = await ktvEscrowApi.getEscrowOrderDetail(parsedId);
      setDetail(data);
    } catch (err) {
      setDetail(null);
      if (err instanceof KtvApiError) {
        setErrorStatus(err.status);
        if (err.status === 404) {
          setErrorMessage(`Không tìm thấy đơn hàng #${parsedId} trong hệ thống giám sát tiền giữ.`);
        } else if (err.status === 403) {
          setErrorMessage('Bạn không có quyền KTV để xem chi tiết đơn hàng này.');
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage(err instanceof Error ? err.message : `Không thể tải chi tiết đơn #${parsedId}.`);
      }
    } finally {
      setLoading(false);
    }
  }, [parsedId, orderId]);

  const handleCancelOrder = async () => {
    if (parsedId === null) return;
    const reason = cancelReason.trim();
    if (!reason) {
      setNotice({ type: 'danger', text: 'Vui lòng nhập lý do hủy đơn.' });
      return;
    }
    setCancelling(true);
    setNotice(null);
    try {
      const res = await ktvEscrowApi.cancelOrder(parsedId, reason);
      setNotice({ type: 'success', text: res.message || 'Đã hủy đơn hàng.' });
      setShowCancelDialog(false);
      setCancelReason('');
      void loadDetail();
    } catch (err) {
      setNotice({ type: 'danger', text: err instanceof Error ? err.message : 'Không thể hủy đơn hàng.' });
      setShowCancelDialog(false);
    } finally {
      setCancelling(false);
    }
  };

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--og-color-primary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            UC71 · CHI TIẾT ĐƠN HÀNG KTV
          </div>
          <h1 style={{ margin: '4px 0 0', fontSize: '1.45rem', fontWeight: 800 }}>
            {detail ? `Chi tiết đơn hàng ${detail.order.orderCode}` : `Chi tiết đơn hàng #${orderId ?? ''}`}
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => navigate('/ktv/escrow')}>
            ← Quay lại Giám sát tiền giữ
          </button>
          <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => void loadDetail()} disabled={loading}>
            Tải lại
          </button>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showCancelDialog}
        title={`Hủy đơn hàng #${orderId ?? ''}?`}
        variant="danger"
        message={(
          <div>
            <p style={{ margin: '0 0 10px' }}>
              Đơn sẽ bị hủy; vận đơn đang chờ lấy hàng (nếu có) bị hủy. Người mua được hoàn toàn bộ tiền đã thanh toán
              và xu đã dùng; sản phẩm được mở bán lại. Lý do được ghi vào lịch sử đơn.
            </p>
            <label htmlFor="ktv-cancel-reason" style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>
              Lý do hủy
            </label>
            <textarea
              id="ktv-cancel-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Ví dụ: Tin đăng vi phạm chính sách, Người bán không thể giao hàng"
              style={{ width: '100%', boxSizing: 'border-box' }}
            />
          </div>
        )}
        confirmText="Hủy đơn"
        cancelText="Quay lại"
        isLoading={cancelling}
        onConfirm={handleCancelOrder}
        onCancel={() => setShowCancelDialog(false)}
      />

      {notice && <Alert type={notice.type}>{notice.text}</Alert>}

      {loading && (
        <div role="status" style={{ padding: 24, borderRadius: 12, background: 'var(--og-color-surface)', border: '1px solid var(--og-color-border)', color: 'var(--og-color-text-secondary)' }}>
          Đang tải chi tiết đơn hàng từ API KTV...
        </div>
      )}

      {!loading && errorMessage && (
        <div
          role="alert"
          style={{
            padding: '16px 20px',
            borderRadius: 12,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong>{errorStatus === 404 ? 'Không tìm thấy đơn hàng (404)' : errorStatus === 403 ? 'Không có quyền truy cập (403)' : 'Lỗi tải dữ liệu'}:</strong>{' '}
            {errorMessage}
          </div>
          <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => navigate('/ktv/escrow')}>
            Về danh sách tiền giữ
          </button>
        </div>
      )}

      {!loading && detail && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section
            style={{
              background: 'var(--og-color-surface)',
              border: '1px solid var(--og-color-border)',
              borderRadius: 12,
              padding: 18,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    background: STATUS_META[detail.order.escrowStatus].bg,
                    color: STATUS_META[detail.order.escrowStatus].color,
                  }}
                >
                  {STATUS_META[detail.order.escrowStatus].label}
                </span>
                <span style={{ fontSize: '0.84rem', color: 'var(--og-color-text-secondary)' }}>
                  Trạng thái đơn: <strong>{detail.order.orderStatus}</strong>
                </span>
                {KTV_CANCELLABLE_STATUSES.has(detail.order.orderStatus) && (
                  <button
                    type="button"
                    data-testid="ktv-cancel-order"
                    className="og-button og-button--outline og-button--sm"
                    style={{ color: 'var(--og-color-danger, #dc2626)' }}
                    disabled={cancelling}
                    onClick={() => setShowCancelDialog(true)}
                  >
                    Hủy đơn
                  </button>
                )}
                {detail.order.checkoutGroupId && (
                  <span style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>
                    Nhóm thanh toán: <code>{detail.order.checkoutGroupId}</code> ({detail.order.groupOrderCount} đơn)
                  </span>
                )}
              </div>
              <div style={{ marginTop: 8, fontSize: '0.92rem' }}>{detail.order.holdReasonLabel}</div>
              <div style={{ marginTop: 6, fontSize: '0.84rem', color: 'var(--og-color-text-secondary)', display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <span>Người mua: <strong>{detail.order.buyerName}</strong> (#{detail.order.buyerId})</span>
                <span>Người bán: <strong>{detail.order.sellerName}</strong> (#{detail.order.sellerId})</span>
                <span>Giao hợp lệ: <strong>{formatDateTime(detail.order.validDeliveredAt)}</strong></span>
                <span>Hạn 72h: <strong>{formatDateTime(detail.order.releaseDeadlineAt)}</strong></span>
              </div>
            </div>
          </section>

          <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>Tiền hàng Buyer thực trả</div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: 4 }}>{formatVnd(detail.order.buyerPaidGoodsVnd)}</div>
            </div>
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>Phí giao hàng</div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: 4 }}>{formatVnd(detail.order.shippingFeeVnd)}</div>
            </div>
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>Tài trợ Voucher / Xu</div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: 4 }}>
                {formatVnd(detail.order.voucherSubsidyVnd)} / {formatVnd(detail.order.pointsSubsidyVnd)}
              </div>
            </div>
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>Đang giữ (Escrow)</div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: 4, color: '#92400e' }}>{formatVnd(detail.order.heldAmountVnd)}</div>
            </div>
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>Đã giải ngân mô phỏng</div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: 4, color: '#166534' }}>{formatVnd(detail.order.releasedSimulatedAmountVnd)}</div>
            </div>
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>Đã hoàn tiền</div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: 4 }}>{formatVnd(detail.order.refundedAmountVnd)}</div>
            </div>
          </section>

          {detail.siblingOrderIds.length > 0 && (
            <section style={{ padding: 14, borderRadius: 10, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 700, marginBottom: 8 }}>Đơn hàng cùng nhóm thanh toán:</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {detail.siblingOrderIds.map((sid) => (
                  <button
                    key={sid}
                    type="button"
                    className="og-button og-button--outline og-button--sm"
                    onClick={() => navigate(buildKtvOrderDetailUrl(sid))}
                  >
                    Mở đơn ORD-{sid}
                  </button>
                ))}
              </div>
            </section>
          )}

          {detail.orderLines.length > 0 && (
            <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
              <h2 style={{ margin: '0 0 10px', fontSize: '0.95rem', fontWeight: 700 }}>Sản phẩm trong đơn</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: 'var(--og-color-surface-subtle)', textAlign: 'left' }}>
                    <th style={{ padding: 8 }}>Sản phẩm</th>
                    <th style={{ padding: 8 }}>SL</th>
                    <th style={{ padding: 8 }}>Đơn giá</th>
                    <th style={{ padding: 8 }}>Voucher / Xu</th>
                    <th style={{ padding: 8 }}>Buyer thực trả</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.orderLines.map((line, idx) => (
                    <tr key={`${line.productId}-${idx}`} style={{ borderTop: '1px solid var(--og-color-border)' }}>
                      <td style={{ padding: 8, fontWeight: 600 }}>{line.productTitle}</td>
                      <td style={{ padding: 8 }}>{line.quantity}</td>
                      <td style={{ padding: 8 }}>{formatVnd(line.agreedPriceVnd)}</td>
                      <td style={{ padding: 8 }}>{formatVnd(line.voucherAllocationVnd)} / {formatVnd(line.pointsAllocationVnd)}</td>
                      <td style={{ padding: 8, fontWeight: 700 }}>{formatVnd(line.buyerLineTotalVnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
            <h2 style={{ margin: '0 0 10px', fontSize: '0.95rem', fontWeight: 700 }}>Hồ sơ trả hàng, tranh chấp &amp; khiếu nại liên quan</h2>
            {detail.relatedCases.length === 0 ? (
              <div style={{ fontSize: '0.85rem', color: 'var(--og-color-text-secondary)' }}>Đơn hàng chưa có hồ sơ liên quan.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {detail.relatedCases.map((c) => (
                  <div
                    key={`${c.source}-${c.caseId}`}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--og-color-border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                        Hồ sơ #{c.caseId} ({c.caseType}) · Trạng thái: {c.state}
                      </div>
                      {c.summary && <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', marginTop: 2 }}>{c.summary}</div>}
                    </div>
                    <button
                      type="button"
                      className="og-button og-button--outline og-button--sm"
                      onClick={() => navigate(buildKtvCaseTargetUrl(c.caseId, c.caseType, c.source))}
                    >
                      Mở hồ sơ #{c.caseId}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
            <h2 style={{ margin: '0 0 10px', fontSize: '0.95rem', fontWeight: 700 }}>Thành phần tiền ký quỹ (order_fund_components)</h2>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--og-color-surface-subtle)', textAlign: 'left' }}>
                  <th style={{ padding: 8 }}>Loại khoản</th>
                  <th style={{ padding: 8 }}>Đã xác nhận</th>
                  <th style={{ padding: 8 }}>Đã hoàn</th>
                  <th style={{ padding: 8 }}>Đã giải ngân</th>
                  <th style={{ padding: 8 }}>Còn đang giữ</th>
                </tr>
              </thead>
              <tbody>
                {detail.fundComponents.map((fc) => (
                  <tr key={fc.componentId} style={{ borderTop: '1px solid var(--og-color-border)' }}>
                    <td style={{ padding: 8, fontWeight: 600 }}>{fc.componentType}</td>
                    <td style={{ padding: 8 }}>{formatVnd(fc.confirmedAmountVnd)}</td>
                    <td style={{ padding: 8 }}>{formatVnd(fc.refundedAmountVnd)}</td>
                    <td style={{ padding: 8 }}>{formatVnd(fc.releasedAmountVnd)}</td>
                    <td style={{ padding: 8, fontWeight: 700 }}>{formatVnd(fc.remainingHeldVnd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--og-color-border)', background: 'var(--og-color-surface)' }}>
            <h2 style={{ margin: '0 0 10px', fontSize: '0.95rem', fontWeight: 700 }}>Sổ bút toán giải ngân &amp; hoàn tiền (settlement_operations)</h2>
            {detail.settlementOperations.length === 0 ? (
              <div style={{ fontSize: '0.85rem', color: 'var(--og-color-text-secondary)' }}>Chưa phát sinh bút toán giải ngân hoặc hoàn tiền.</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: 'var(--og-color-surface-subtle)', textAlign: 'left' }}>
                    <th style={{ padding: 8 }}>Nghiệp vụ</th>
                    <th style={{ padding: 8 }}>Khoản</th>
                    <th style={{ padding: 8 }}>Trạng thái</th>
                    <th style={{ padding: 8 }}>Số tiền</th>
                    <th style={{ padding: 8 }}>Xác nhận lúc</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.settlementOperations.map((op) => (
                    <tr key={op.operationId} style={{ borderTop: '1px solid var(--og-color-border)' }}>
                      <td style={{ padding: 8, fontWeight: 600 }}>{op.operationType}</td>
                      <td style={{ padding: 8 }}>{op.componentType}</td>
                      <td style={{ padding: 8, fontWeight: 700 }}>{op.state}</td>
                      <td style={{ padding: 8 }}>{formatVnd(op.amountVnd)}</td>
                      <td style={{ padding: 8 }}>{op.confirmedAt ? formatDateTime(op.confirmedAt) : op.failureReason || 'Chờ xác nhận'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

