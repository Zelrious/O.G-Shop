import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../../../shared/components/Alert/Alert';
import { Button } from '../../../shared/components/Button/Button';
import { Icon } from '../../../shared/components/Icon/Icon';
import { ordersApi } from '../ordersApi';
import { OrderSummary } from '../types';
import { CancelOrderDialog, OrderCard, OrderPager, OrderTabs } from './OrderKit';
import { timeLeft, useNow } from '../orderTime';

const PAGE_SIZE = 10;

const TABS = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'PAYMENT_PENDING', label: 'Chờ thanh toán' },
  { id: 'PAID_HELD', label: 'Đã giữ tiền' },
  { id: 'SELLER_CONFIRMED', label: 'Người bán chuẩn bị' },
  { id: 'SHIPPED', label: 'Đang giao' },
  { id: 'COMPLETED', label: 'Hoàn thành' },
  { id: 'CANCELLED', label: 'Đã hủy' },
  { id: 'REFUNDED', label: 'Trả hàng' },
];

export const BuyerOrdersView: React.FC = () => {
  const now = useNow();
  const [activeTab, setActiveTab] = useState<string>('ALL');
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [page, setPage] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [totalElements, setTotalElements] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cancelOrder, setCancelOrder] = useState<OrderSummary | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const reqSeqRef = useRef<number>(0);
  const [reloadVersion, setReloadVersion] = useState(0);

  const loadOrders = (statusTab: string, pageIndex: number) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    ordersApi.getBuyerOrders(statusTab, pageIndex, PAGE_SIZE)
      .then((res) => {
        if (seq !== reqSeqRef.current) return;
        setOrders(res.content || []);
        const totalP = res.totalPages || 0;
        const totalE = res.totalElements || 0;
        setTotalPages(totalP);
        setTotalElements(totalE);
        setHasLoaded(true);

        // Clamp if page is beyond new totalPages
        if (totalP > 0 && pageIndex >= totalP) {
          setPage(totalP - 1);
        }
      })
      .catch((err) => {
        if (seq !== reqSeqRef.current) return;
        setOrders([]);
        setErrorMsg(err.message || 'Không thể tải danh sách đơn hàng.');
        setHasLoaded(true);
      })
      .finally(() => {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      });
  };

  useEffect(() => {
    loadOrders(activeTab, page);
  }, [activeTab, page, reloadVersion]);

  const handleTabChange = (newTab: string) => {
    if (newTab === activeTab) return;
    setActiveTab(newTab);
    setPage(0);
  };

  const handleCancelConfirm = async (reason: string) => {
    if (!cancelOrder) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await ordersApi.cancelBuyerOrder(cancelOrder.orderId, reason);
      setCancelOrder(null);
      setReloadVersion(version => version + 1);
    } catch (err: unknown) {
      setCancelError((err as Error).message || 'Không thể hủy đơn hàng.');
    } finally {
      setCancelling(false);
    }
  };

  const openCancel = (order: OrderSummary) => { setCancelError(null); setCancelOrder(order); };

  const actionsFor = (order: OrderSummary) => {
    const detail = `/orders/${order.orderId}`;
    const open = (label: string, variant = 'outline', hash = '') => <Link className={`og-button og-button--${variant} og-button--sm`} to={detail + hash}>{label}</Link>;
    switch (order.status) {
      case 'PAYMENT_PENDING':
        return <>
          <Button type="button" variant="outline" size="sm" onClick={() => openCancel(order)}>Hủy đơn</Button>
          {open('Chi tiết')}
          <Link className="og-button og-button--primary og-button--sm" to={`/checkout/payment?orderId=${order.orderId}`}>Thanh toán</Link>
        </>;
      case 'PAID_HELD':
        return <><Button type="button" variant="outline" size="sm" onClick={() => openCancel(order)}>Hủy đơn</Button>{open('Chi tiết')}</>;
      case 'SHIPPED': return open('Xem hành trình');
      case 'DELIVERED': return open('Kiểm tra và xác nhận', 'primary');
      case 'COMPLETED': return <>{open('Chi tiết')}{open('Viết đánh giá', 'gold', '#order-reviews')}</>;
      default: return open('Chi tiết');
    }
  };

  const hintFor = (order: OrderSummary) => {
    if (order.status === 'PAYMENT_PENDING') {
      const left = timeLeft(order.paymentDueAt, now);
      return left ? `Còn ${left} để thanh toán` : 'Đã quá hạn thanh toán';
    }
    if (order.status === 'PAID_HELD') return 'O.G Shop đang giữ tiền, chờ người bán nhận đơn';
    if (order.status === 'DELIVERED') return 'Kiểm tra món rồi xác nhận để tiền chuyển cho người bán';
    if (order.status === 'COMPLETED') return 'Đánh giá để nhận 500 xu';
    return null;
  };

  return (
    <>
      <h1 className="og-title-l">Đơn mua</h1>
      <OrderTabs label="Trạng thái đơn mua" tabs={TABS} value={activeTab} onChange={handleTabChange} />

      {errorMsg && (
        <Alert type="danger">{errorMsg} <Button type="button" variant="outline" size="sm" onClick={() => loadOrders(activeTab, page)}>Thử lại</Button></Alert>
      )}

      {loading && !hasLoaded ? (
        <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải đơn mua…</p></div>
      ) : orders.length === 0 ? (
        !errorMsg && (
          <div className="og-empty">
            <Icon name="package" size={40} />
            <h2 className="og-title-s">Chưa có đơn hàng nào</h2>
            <p>Món bạn đặt mua sẽ nằm ở đây.</p>
            <Link to="/marketplace" className="og-button og-button--primary">Xem các món đang bán</Link>
          </div>
        )
      ) : (
        <div className="og-order-list" aria-busy={loading}>
          {orders.map((order) => <OrderCard key={order.orderId} order={order} partnerIcon="store" hint={hintFor(order)} actions={actionsFor(order)} />)}
          <OrderPager page={page} totalPages={totalPages} total={totalElements} unit="đơn hàng" loading={loading} onPage={setPage} />
        </div>
      )}

      {cancelOrder && <CancelOrderDialog orderId={cancelOrder.orderId} status={cancelOrder.status} busy={cancelling} error={cancelError} onConfirm={(reason) => void handleCancelConfirm(reason)} onClose={() => setCancelOrder(null)} />}
    </>
  );
};
