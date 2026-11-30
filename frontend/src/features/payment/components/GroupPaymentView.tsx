import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { paymentApi } from '../paymentApi';
import { GroupMockPaymentResult, GroupPaymentInfo } from '../types';

interface GroupPaymentViewProps {
  groupId: string;
}

const formatVnd = (value: number) =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value || 0);

export const GroupPaymentView: React.FC<GroupPaymentViewProps> = ({ groupId }) => {
  const navigate = useNavigate();
  const [info, setInfo] = useState<GroupPaymentInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [mockResult, setMockResult] = useState<GroupMockPaymentResult | null>(null);
  const [pastDue, setPastDue] = useState(false);

  const loadInfo = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await paymentApi.getGroupPaymentInfo(groupId);
      setInfo(res);
      setPastDue(Date.parse(res.paymentDueAt) <= Date.now());
    } catch (err) {
      setError((err as Error).message || 'Không thể tải thông tin thanh toán nhóm.');
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  const handlePayViaVnPay = async () => {
    setProcessing(true);
    setError(null);
    try {
      const res = await paymentApi.createGroupPayment(groupId);
      window.location.href = res.paymentUrl;
    } catch (err) {
      setError((err as Error).message || 'Không thể tạo liên kết VNPay cho nhóm đơn hàng.');
      setProcessing(false);
    }
  };

  const handleMockOutcome = async (outcome: 'SUCCESS' | 'FAILED') => {
    setProcessing(true);
    setError(null);
    try {
      const res = await paymentApi.processGroupMockPayment(groupId, outcome);
      setMockResult(res);
      await loadInfo();
    } catch (err) {
      setError((err as Error).message || 'Không thể xử lý thanh toán mô phỏng.');
    } finally {
      setProcessing(false);
    }
  };

  if (loading) {
    return (
      <div style={{ maxWidth: 720, margin: '48px auto', padding: 32, textAlign: 'center' }}>
        Đang tải thông tin nhóm thanh toán...
      </div>
    );
  }

  if (error && !info) {
    return (
      <div style={{ maxWidth: 720, margin: '48px auto', padding: 32, textAlign: 'center' }}>
        <h2 style={{ color: '#991b1b' }}>Không thể tải nhóm thanh toán</h2>
        <p>{error}</p>
        <Link to="/orders" className="og-button og-button--primary">
          Về danh sách Đơn mua
        </Link>
      </div>
    );
  }

  if (!info) return null;

  const isPaid = info.state === 'PAID';
  // The expiry job cancels the orders but leaves the group READY, so check the orders and deadline too.
  const isExpired =
    !isPaid &&
    (info.state === 'EXPIRED' ||
      info.state === 'CANCELLED' ||
      (info.orders.length > 0 && info.orders.every((o) => o.status === 'CANCELLED')) ||
      pastDue);
  const viaVnPay = info.paymentMethod === 'VNPAY';

  return (
    <div style={{ maxWidth: 820, margin: '32px auto 64px', padding: '0 16px' }}>
      <div
        data-testid="group-payment-card"
        style={{
          background: 'var(--og-color-surface)',
          borderRadius: 16,
          border: isPaid ? '1px solid #86efac' : isExpired ? '1px solid #fca5a5' : '1px solid var(--og-color-border)',
          padding: 24,
          boxShadow: '0 4px 20px rgba(0,0,0,0.06)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: '0 0 4px', fontSize: '1.4rem', fontWeight: 800 }}>
              {isPaid
                ? 'Thanh toán nhóm đơn hàng thành công'
                : isExpired
                  ? 'Nhóm thanh toán đã hết hạn / hủy'
                  : 'Thanh toán nhóm đơn hàng'}
            </h1>
            <div style={{ fontSize: '0.86rem', color: 'var(--og-color-text-secondary)' }}>
              Mã nhóm: <code>{info.groupId}</code> · Trạng thái: <strong data-testid="group-payment-state">{info.state}</strong>
            </div>
            {!isPaid && (
              <div style={{ fontSize: '0.86rem', color: 'var(--og-color-text-secondary)' }}>
                Hạn thanh toán: <strong>{new Date(info.paymentDueAt).toLocaleString('vi-VN')}</strong>
              </div>
            )}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Số tiền cần thanh toán</div>
            <div style={{ fontSize: '1.45rem', fontWeight: 800, color: isPaid ? '#15803d' : 'var(--og-color-primary)' }}>
              {formatVnd(info.expectedTotal)}
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" style={{ padding: '10px 14px', marginBottom: 14, borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
            {error}
          </div>
        )}

        {mockResult && (
          <div
            role="status"
            data-testid="group-payment-result"
            style={{
              padding: '12px 16px',
              marginBottom: 16,
              borderRadius: 10,
              background: mockResult.groupState === 'PAID' ? '#f0fdf4' : '#fffbeb',
              border: mockResult.groupState === 'PAID' ? '1px solid #86efac' : '1px solid #fcd34d',
              color: mockResult.groupState === 'PAID' ? '#166534' : '#92400e',
            }}
          >
            <strong>{mockResult.message}</strong>
            {mockResult.txnRef && (
              <div style={{ fontSize: '0.82rem', marginTop: 4 }}>Mã giao dịch: <code>{mockResult.txnRef}</code></div>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 18 }}>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-surface-subtle)' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Tiền hàng</div>
            <strong>{formatVnd(info.groupSubtotal)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-surface-subtle)' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Phí giao</div>
            <strong>{formatVnd(info.groupShippingFee)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-surface-subtle)' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Giảm Voucher</div>
            <strong>-{formatVnd(info.groupVoucherDiscount + info.groupShippingDiscount)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-surface-subtle)' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>Giảm Xu ({info.coinsUsed} xu)</div>
            <strong>-{formatVnd(info.groupPointsDiscount)}</strong>
          </div>
        </div>

        <h3 style={{ margin: '0 0 10px', fontSize: '1rem' }}>Danh sách đơn hàng trong nhóm ({info.orders.length} đơn)</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
          {info.orders.map((order) => (
            <div
              key={order.orderId}
              data-testid={`group-payment-order-${order.orderId}`}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid var(--og-color-border)',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <div>
                <strong>Đơn #{order.orderId}</strong> ({order.itemCount} dòng hàng) · Trạng thái: <strong>{order.status}</strong>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <strong>{formatVnd(order.totalAmount)}</strong>
                <Link to={`/orders/${order.orderId}`} className="og-button og-button--outline og-button--sm">
                  Chi tiết
                </Link>
              </div>
            </div>
          ))}
        </div>

        {!isPaid && !isExpired && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
            {viaVnPay ? (
              <button
                type="button"
                className="og-button og-button--primary"
                disabled={processing}
                onClick={handlePayViaVnPay}
                data-testid="group-pay-vnpay"
              >
                Thanh toán qua cổng VNPay ({formatVnd(info.expectedTotal)})
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="og-button og-button--primary"
                  disabled={processing}
                  onClick={() => handleMockOutcome('SUCCESS')}
                  data-testid="group-pay-mock-success"
                >
                  {processing ? 'Đang xử lý...' : `Xác nhận thanh toán mô phỏng (${formatVnd(info.expectedTotal)})`}
                </button>
                <button
                  type="button"
                  className="og-button og-button--ghost"
                  disabled={processing}
                  onClick={() => handleMockOutcome('FAILED')}
                  data-testid="group-pay-mock-failed"
                >
                  Mô phỏng lỗi thanh toán
                </button>
              </>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 12 }}>
          <button type="button" className="og-button og-button--outline" onClick={() => navigate('/orders')}>
            Xem đơn mua
          </button>
          <button type="button" className="og-button og-button--ghost" onClick={() => navigate('/cart')}>
            Về giỏ hàng
          </button>
        </div>
      </div>
    </div>
  );
};

export default GroupPaymentView;

