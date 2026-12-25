import { Button } from '../../../shared/components/Button/Button';
import { Icon } from '../../../shared/components/Icon/Icon';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { formatVnd } from '../../../shared/utils/currency';
import { MoneyRow, MoneySteps, OrderItem } from '../../orders/components/OrderKit';
import '../../checkout/checkout.css';
import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { paymentApi } from '../paymentApi';
import { PaymentInfo, PaymentProcessResult } from '../types';

const mockPaymentAllowed = import.meta.env.DEV || import.meta.env.VITE_ENABLE_MOCK_PAYMENT === 'true';

// Ngoài VNPay, các cách trả còn lại chỉ mô phỏng nên chỉ hiện ở môi trường thử nghiệm.
const METHODS = [
  { id: 'VNPAY', label: 'VNPay', note: 'Quét mã QR, thẻ ATM hoặc thẻ quốc tế' },
  ...(mockPaymentAllowed ? [
    { id: 'BANK_TRANSFER_MOCK', label: 'Chuyển khoản (thử nghiệm)', note: 'Quét mã VietQR' },
    { id: 'E_WALLET_MOCK', label: 'Ví điện tử (thử nghiệm)', note: 'Mô phỏng trả bằng ví' },
    { id: 'COD_MOCK', label: 'Trả khi nhận hàng (thử nghiệm)', note: 'Mô phỏng trả tiền mặt' },
  ] : []),
];
const knownMethod = (method: string | null) => METHODS.some((m) => m.id === method) ? method! : 'VNPAY';

interface PaymentViewProps {
  orderId: number;
}

export const PaymentView: React.FC<PaymentViewProps> = ({ orderId }) => {
  const [searchParams] = useSearchParams();
  const methodParam = searchParams.get('method');

  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [paymentInfo, setPaymentInfo] = useState<PaymentInfo | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<string>(knownMethod(methodParam));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successResult, setSuccessResult] = useState<PaymentProcessResult | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Countdown timer: 1 hour = 3600 seconds
  const [secondsRemaining, setSecondsRemaining] = useState<number>(3600);

  useEffect(() => {
    let mounted = true;
    paymentApi.getPaymentInfo(orderId)
      .then((info) => {
        if (!mounted) return;
        setPaymentInfo(info);
        setSecondsRemaining(Math.max(0, info.remainingSeconds));
        setSelectedMethod(knownMethod(methodParam || info.paymentMethod));
        if (info.orderStatus === 'PAID_HELD') {
          setSuccessResult({
            paymentId: info.paymentId || 0,
            orderId: info.orderId,
            orderStatus: info.orderStatus,
            paymentStatus: info.paymentStatus,
            transactionCode: info.transactionCode,
            message: 'Đơn này đã được thanh toán.',
          });
        }
      })
      .catch((err) => {
        if (!mounted) return;
        setErrorMsg(err.message || 'Không thể tải thông tin thanh toán.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [orderId, methodParam]);

  useEffect(() => {
    if (secondsRemaining <= 0 || successResult) return;
    const timer = setInterval(() => {
      setSecondsRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsRemaining, successResult]);

  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleProcessPayment = async (simulateSuccess: boolean) => {
    setProcessing(true);
    setErrorMsg(null);
    try {
      const result = await paymentApi.processMockPayment({
        orderId,
        paymentMethod: selectedMethod,
        simulateSuccess,
      });

      if (simulateSuccess) {
        setSuccessResult(result);
      } else {
        setErrorMsg(result.message || 'Chưa trả được tiền. Món vẫn được giữ cho bạn trong 1 giờ.');
        // Refresh payment status
        const updated = await paymentApi.getPaymentInfo(orderId);
        setPaymentInfo(updated);
      }
    } catch (err: unknown) {
      const error = err as Error;
      setErrorMsg(error.message || 'Có lỗi xảy ra khi xử lý giao dịch.');
    } finally {
      setProcessing(false);
    }
  };

  const handleVnPayPayment = async () => {
    if (processing) return;
    setProcessing(true);
    setErrorMsg(null);
    try {
      window.location.assign(await paymentApi.createVnPayUrl(orderId));
    } catch (err: unknown) {
      const error = err as Error;
      setErrorMsg(error.message || 'Không thể tạo liên kết thanh toán VNPay.');
      setProcessing(false);
    }
  };


  const formatTimer = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hours > 0) {
      return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  if (loading) {
    return <section className="og-store og-store--center" role="status"><div className="og-spinner" /><p>Đang mở trang thanh toán…</p></section>;
  }

  if (errorMsg && !paymentInfo) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Không mở được trang thanh toán</h1>
        <p role="alert">{errorMsg}</p>
        <div className="og-store__actions"><Link className="og-button og-button--primary" to="/orders">Về đơn mua</Link></div>
      </section>
    );
  }

  if (successResult) {
    return (
      <div className="og-store">
        <section className="og-result">
          <PriceTag size="lg">{formatVnd(paymentInfo?.totalAmount || 0)}</PriceTag>
          <h1 className="og-title-l">Đã trả tiền, O.G Shop đang giữ</h1>
          <p>Người bán chỉ nhận được tiền khi bạn nhận hàng và ưng ý.</p>
          <div className="og-panel"><MoneySteps status="PAID_HELD" /></div>
          <div className="og-panel">
            <dl className="og-facts">
              <div><dt>Đơn</dt><dd>#{orderId}</dd></div>
              {paymentInfo && <div><dt>Món</dt><dd>{paymentInfo.productTitle}</dd></div>}
              {successResult.transactionCode && <div><dt>Mã giao dịch</dt><dd>{successResult.transactionCode}</dd></div>}
            </dl>
          </div>
          <div className="og-store__actions">
            <Link className="og-button og-button--primary" to={`/orders/${orderId}`}>Xem đơn</Link>
            <Link className="og-button og-button--outline" to="/marketplace">Mua tiếp</Link>
          </div>
        </section>
      </div>
    );
  }

  if (!paymentInfo) return null;

  const isExpired = secondsRemaining <= 0;

  if (isExpired) {
    return (
      <div className="og-store">
        <section className="og-result">
          <PriceTag size="lg" tone="muted">Hết hạn</PriceTag>
          <h1 className="og-title-l">Đã quá 1 giờ giữ món</h1>
          <p>Đơn #{orderId} chưa được trả tiền nên món mở lại cho người khác. Bạn có thể đặt lại nếu món còn.</p>
          <div className="og-store__actions">
            <Link className="og-button og-button--primary" to="/marketplace">Xem các món đang bán</Link>
            <Link className="og-button og-button--outline" to="/orders">Về đơn mua</Link>
          </div>
        </section>
      </div>
    );
  }

  const copyButton = (text: string, field: string) => (
    <Button type="button" variant="ghost" size="sm" onClick={() => handleCopy(text, field)}>{copiedField === field ? 'Đã chép' : 'Chép'}</Button>
  );

  return (
    <section className="og-store og-buy">
      <div className="og-page-head">
        <h1 className="og-title-l">Thanh toán</h1>
        <PriceTag>Còn {formatTimer(secondsRemaining)}</PriceTag>
      </div>

      {errorMsg && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{errorMsg}</p><Button type="button" variant="outline" size="sm" onClick={() => setErrorMsg(null)}>Thử lại</Button></div>}

      <div className="og-buy__cols">
        <div className="og-buy__main">
          <section className="og-panel og-buy__stack">
            <h2 className="og-title-s">Trả bằng</h2>
            {METHODS.map((method) => (
              <label key={method.id} className="og-choice">
                <input type="radio" name="paymentMethod" value={method.id} checked={selectedMethod === method.id} onChange={() => setSelectedMethod(method.id)} />
                <span><strong>{method.label}</strong>{method.note}</span>
              </label>
            ))}
          </section>

          {selectedMethod === 'BANK_TRANSFER_MOCK' && (
            <section className="og-panel og-buy__stack">
              <div className="og-buy__qr">
                <img src={paymentInfo.qrCodeMockUrl} alt="Mã VietQR để chuyển khoản" onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }} />
              </div>
              <dl className="og-facts">
                <div><dt>Ngân hàng</dt><dd>{paymentInfo.bankName}</dd></div>
                <div><dt>Chủ tài khoản</dt><dd>{paymentInfo.accountName}</dd></div>
                <div><dt>Số tài khoản</dt><dd className="og-buy__copy"><span>{paymentInfo.accountNumber}</span>{copyButton(paymentInfo.accountNumber, 'acc')}</dd></div>
                <div><dt>Nội dung</dt><dd className="og-buy__copy"><span>{paymentInfo.transferContent}</span>{copyButton(paymentInfo.transferContent, 'content')}</dd></div>
              </dl>
            </section>
          )}

          <section className="og-panel og-buy__stack">
            <h2 className="og-title-s">{paymentInfo.sellerName || 'Món đã đặt'}</h2>
            <OrderItem title={paymentInfo.productTitle} photo={paymentInfo.productThumbnail} meta={`Đơn #${orderId}`} amount={paymentInfo.subtotal || paymentInfo.totalAmount} />
            {paymentInfo.recipientName && <p className="og-buy__note">Giao cho {paymentInfo.recipientName}{paymentInfo.phoneNumber && `, ${paymentInfo.phoneNumber}`}. {paymentInfo.fullAddress}</p>}
          </section>
        </div>

        <aside className="og-panel og-buy__total">
          <h2 className="og-title-s">Tổng tiền</h2>
          <dl className="og-facts">
            <MoneyRow label="Tiền hàng" amount={paymentInfo.subtotal || paymentInfo.totalAmount} />
            {paymentInfo.shippingFee != null && <MoneyRow label="Phí giao" amount={paymentInfo.shippingFee} />}
            {/* Liệt kê đủ các khoản giảm của đơn để cộng lại đúng bằng số cần trả. */}
            {(paymentInfo.voucherDiscount ?? 0) > 0 && <MoneyRow label="Voucher" amount={paymentInfo.voucherDiscount!} minus />}
            {(paymentInfo.shippingDiscount ?? 0) > 0 && <MoneyRow label="Giảm phí giao" amount={paymentInfo.shippingDiscount!} minus />}
            {(paymentInfo.pointsDiscount ?? 0) > 0 && <MoneyRow label="Xu" amount={paymentInfo.pointsDiscount!} minus />}
            <div className="is-total"><dt>Cần trả</dt><dd className="og-money og-money--l">{formatVnd(paymentInfo.totalAmount)}</dd></div>
          </dl>
          {selectedMethod === 'VNPAY' ? (
            <Button type="button" fullWidth isLoading={processing} onClick={handleVnPayPayment}>Thanh toán qua VNPay</Button>
          ) : (
            <>
              <Button type="button" fullWidth isLoading={processing} onClick={() => handleProcessPayment(true)}>Mô phỏng đã trả tiền</Button>
              <Button type="button" fullWidth variant="outline" disabled={processing} onClick={() => handleProcessPayment(false)}>Mô phỏng trả lỗi</Button>
            </>
          )}
          <Link className="og-button og-button--ghost" to={`/?pendingOrder=${orderId}`}>Để sau</Link>
          <p>Món được giữ cho bạn 1 giờ. Quá hạn, đơn tự hủy.</p>
        </aside>
      </div>
    </section>
  );
};
