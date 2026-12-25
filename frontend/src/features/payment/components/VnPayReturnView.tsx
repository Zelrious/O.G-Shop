import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '../../../shared/components/Button/Button';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { MoneySteps } from '../../orders/components/OrderKit';
import '../../checkout/checkout.css';
import { paymentApi } from '../paymentApi';
import { VnPayVerifyResponse } from '../types';

export const VnPayReturnView: React.FC = () => {
  const location = useLocation();

  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<VnPayVerifyResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState<number>(0);
  const [isPolling, setIsPolling] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const performVerification = useCallback(async (currentPoll: number) => {
    try {
      if (currentPoll === 0) {
        setLoading(true);
      } else {
        setIsPolling(true);
      }
      setErrorMsg(null);

      const res = await paymentApi.verifyVnPayReturn(location.search);
      setResult(res);

      if (res.status === 'PENDING_CONFIRMATION' && currentPoll < 5) {
        pollTimerRef.current = setTimeout(() => {
          setPollCount(currentPoll + 1);
        }, 2000);
      }
    } catch (err: unknown) {
      const error = err as Error;
      setErrorMsg(error.message || 'Không thể xác thực giao dịch với máy chủ.');
    } finally {
      setLoading(false);
      setIsPolling(false);
    }
  }, [location.search]);

  useEffect(() => {
    performVerification(0);

    return () => {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
      }
    };
  }, [performVerification]);

  useEffect(() => {
    if (pollCount > 0) {
      performVerification(pollCount);
    }
  }, [pollCount, performVerification]);

  const handleManualRetry = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
    }
    setPollCount(0);
    performVerification(0);
  };

  if (loading) {
    return (
      <section className="og-store og-store--center" role="status">
        <div className="og-spinner" />
        <h1 className="og-title-s">Đang hỏi VNPay kết quả thanh toán</h1>
        <p>Đừng đóng trang này.</p>
      </section>
    );
  }

  const orders = <Link className="og-button og-button--outline" to="/orders">Về đơn mua</Link>;

  if (errorMsg) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Chưa kiểm tra được kết quả</h1>
        <p role="alert">{errorMsg}</p>
        <div className="og-store__actions"><Button type="button" onClick={handleManualRetry}>Kiểm tra lại</Button>{orders}</div>
      </section>
    );
  }

  if (!result) return null;

  const paid = result.status === 'SUCCESS';
  const waiting = result.status === 'PENDING_CONFIRMATION';
  const held = result.status === 'UNDER_REVIEW' || result.status === 'RECONCILIATION_PENDING';
  const [tag, title, text] = paid
    ? ['Đã trả tiền', 'O.G Shop đang giữ tiền cho bạn', 'Người bán chỉ nhận được tiền khi bạn nhận hàng và ưng ý.']
    : waiting
      ? ['Đang chờ', 'Đang chờ VNPay xác nhận', pollCount < 5 ? 'Trang tự kiểm tra lại, bạn không cần trả tiền lần nữa.' : 'VNPay chưa trả lời. Kiểm tra lại hoặc xem trong Đơn mua sau vài phút, đừng trả tiền lần nữa.']
      : result.status === 'UNDER_REVIEW'
        ? ['Đang rà soát', 'Ngân hàng đang kiểm tra giao dịch', 'Đơn vẫn được giữ, không tự hủy. Nếu giao dịch không hợp lệ, tiền được hoàn lại cho bạn.']
        : result.status === 'RECONCILIATION_PENDING'
          ? ['Chờ hoàn tiền', 'Giao dịch cần đối soát', result.message]
          : ['Chưa trả được', 'Thanh toán chưa thành công', result.status === 'AMOUNT_MISMATCH' ? 'Số tiền không khớp với đơn nên giao dịch bị từ chối.' : (result.message || 'Giao dịch bị hủy hoặc VNPay từ chối. Món vẫn được giữ tới hết hạn.')];

  return (
    <div className="og-store">
      <section className="og-result" role={held || waiting ? 'status' : undefined}>
        <PriceTag size="lg" tone={paid || waiting ? 'default' : 'muted'}>{tag}</PriceTag>
        <h1 className="og-title-l">{title}</h1>
        <p>{text}</p>

        {paid && <div className="og-panel"><MoneySteps status="PAID_HELD" /></div>}
        {(result.orderIds?.length || result.orderId || result.txnRef) && (
          <div className="og-panel">
            <dl className="og-facts">
              {result.orderIds && result.orderIds.length > 0
                ? <div><dt>Các đơn</dt><dd>{result.orderIds.map((id) => `#${id}`).join(', ')}</dd></div>
                : result.orderId && <div><dt>Đơn</dt><dd>#{result.orderId}</dd></div>}
              {result.groupId && <div><dt>Mã lượt mua</dt><dd>{result.groupId}</dd></div>}
              {result.txnRef && <div><dt>Mã giao dịch</dt><dd>{result.txnRef}</dd></div>}
              <div><dt>Trả bằng</dt><dd>VNPay</dd></div>
            </dl>
          </div>
        )}

        <div className="og-store__actions">
          {waiting && <Button type="button" isLoading={isPolling} onClick={handleManualRetry}>Kiểm tra lại</Button>}
          {(paid || result.status === 'UNDER_REVIEW') && result.orderId && <Link className="og-button og-button--primary" to={`/orders/${result.orderId}`}>Xem đơn</Link>}
          {!paid && !waiting && !held && result.orderId && <Link className="og-button og-button--primary" to={`/checkout/payment?orderId=${result.orderId}`}>Thanh toán lại</Link>}
          {orders}
          {(paid || (!waiting && !held)) && <Link className="og-button og-button--ghost" to="/marketplace">Mua tiếp</Link>}
        </div>
      </section>
    </div>
  );
};
