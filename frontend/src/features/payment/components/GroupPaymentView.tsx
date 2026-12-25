import { Badge } from '../../../shared/components/Badge/Badge';
import { Button } from '../../../shared/components/Button/Button';
import { Icon } from '../../../shared/components/Icon/Icon';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { formatNumber, formatVnd } from '../../../shared/utils/currency';
import { MoneyRow, MoneySteps } from '../../orders/components/OrderKit';
import { shortTime } from '../../orders/orderTime';
import { orderStatusLabel, orderStatusVariant } from '../../orders/orderStatus';
import '../../checkout/checkout.css';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { paymentApi } from '../paymentApi';
import { GroupMockPaymentResult, GroupPaymentInfo } from '../types';

interface GroupPaymentViewProps {
  groupId: string;
}

export const GroupPaymentView: React.FC<GroupPaymentViewProps> = ({ groupId }) => {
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

  if (loading && !info) {
    return <section className="og-store og-store--center" role="status"><div className="og-spinner" /><p>Đang mở trang thanh toán…</p></section>;
  }

  if (error && !info) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Không mở được trang thanh toán</h1>
        <p role="alert">{error}</p>
        <div className="og-store__actions"><Link to="/orders" className="og-button og-button--primary">Về đơn mua</Link></div>
      </section>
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
    <div className="og-store og-buy">
      <section data-testid="group-payment-card" className="og-result">
        <PriceTag size="lg" tone={isExpired ? 'muted' : 'default'}>{formatVnd(info.expectedTotal)}</PriceTag>
        <h1 className="og-title-l">{isPaid ? 'Đã trả tiền, O.G Shop đang giữ' : isExpired ? 'Lượt thanh toán đã hết hạn' : `Thanh toán ${info.orders.length} đơn`}</h1>
        <p>{isPaid ? 'Người bán chỉ nhận được tiền khi bạn nhận hàng và ưng ý.' : `Hạn thanh toán: ${shortTime(info.paymentDueAt)}`}</p>

        {error && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{error}</p></div>}
        {mockResult && (
          <div role="status" data-testid="group-payment-result" className={`og-notice og-notice--${mockResult.groupState === 'PAID' ? 'success' : 'warning'}`}>
            <Icon name={mockResult.groupState === 'PAID' ? 'check' : 'alert'} size={18} /><p>{mockResult.message}{mockResult.txnRef && ` Mã giao dịch ${mockResult.txnRef}.`}</p>
          </div>
        )}

        {isPaid && <div className="og-panel"><MoneySteps status="PAID_HELD" /></div>}
        <div className="og-panel" data-testid="group-payment-state" data-state={info.state}>
          <dl className="og-facts">
            <MoneyRow label="Tiền hàng" amount={info.groupSubtotal} />
            <MoneyRow label="Phí giao" amount={info.groupShippingFee} />
            {info.groupVoucherDiscount + info.groupShippingDiscount > 0 && <MoneyRow label="Voucher" amount={info.groupVoucherDiscount + info.groupShippingDiscount} minus />}
            {info.groupPointsDiscount > 0 && <MoneyRow label={`Xu (${formatNumber(info.coinsUsed)} xu)`} amount={info.groupPointsDiscount} minus />}
            <div className="is-total"><dt>{isPaid ? 'Đã trả' : 'Cần trả'}</dt><dd className="og-money og-money--l">{formatVnd(info.expectedTotal)}</dd></div>
          </dl>
        </div>
        <div className="og-panel og-buy__stack">
          {info.orders.map((order) => (
            <div key={order.orderId} data-testid={`group-payment-order-${order.orderId}`} className="og-order-card__head">
              <span className="og-order-card__who"><Link to={`/orders/${order.orderId}`}>Đơn #{order.orderId}</Link><Badge variant={orderStatusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge></span>
              <span className="og-money">{formatVnd(order.totalAmount)}</span>
            </div>
          ))}
        </div>

        <div className="og-store__actions">
          {!isPaid && !isExpired && (viaVnPay ? (
            <Button type="button" isLoading={processing} onClick={handlePayViaVnPay} data-testid="group-pay-vnpay">Thanh toán qua VNPay</Button>
          ) : (
            <>
              <Button type="button" isLoading={processing} onClick={() => handleMockOutcome('SUCCESS')} data-testid="group-pay-mock-success">Mô phỏng đã trả tiền</Button>
              <Button type="button" variant="outline" disabled={processing} onClick={() => handleMockOutcome('FAILED')} data-testid="group-pay-mock-failed">Mô phỏng trả lỗi</Button>
            </>
          ))}
          <Link className={`og-button og-button--${isPaid || isExpired ? 'primary' : 'outline'}`} to="/orders">Xem đơn mua</Link>
          <Link className="og-button og-button--ghost" to="/cart">Về giỏ hàng</Link>
        </div>
      </section>
    </div>
  );
};

export default GroupPaymentView;
