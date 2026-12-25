import React, { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert } from '../../../shared/components/Alert/Alert';
import { Button } from '../../../shared/components/Button/Button';
import { ConfirmDialog } from '../../../shared/components/Dialog/ConfirmDialog';
import { Icon } from '../../../shared/components/Icon/Icon';
import { ordersApi } from '../ordersApi';
import { OrderSummary } from '../types';
import { OrderCard, OrderPager, OrderTabs } from './OrderKit';

const PAGE_SIZE = 10;
const DEFAULT_TAB = 'PAID_HELD';

const TABS = [
  { id: 'PAID_HELD', label: 'Cần xác nhận' },
  { id: 'SELLER_CONFIRMED', label: 'Cần gửi' },
  { id: 'SHIPPED', label: 'Đang giao' },
  { id: 'PAYMENT_PENDING', label: 'Chờ thanh toán' },
  { id: 'DISPUTED', label: 'Khiếu nại / Đang hoàn trả' },
  { id: 'REFUNDED', label: 'Đã hoàn tiền' },
  { id: 'COMPLETED', label: 'Hoàn thành' },
  { id: 'CANCELLED', label: 'Đã hủy' },
  { id: 'ALL', label: 'Tất cả' },
];

const HINTS: Record<string, string> = {
  PAID_HELD: 'Tiền đã giữ. Xác nhận để bắt đầu chuẩn bị hàng',
  SELLER_CONFIRMED: 'Đóng gói rồi tạo vận đơn GHN',
  PAYMENT_PENDING: 'Người mua chưa trả tiền',
  DELIVERED: 'Người mua đang kiểm tra hàng',
};

export const SellerOrdersView: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('tab');
  const activeTab = TABS.some((tab) => tab.id === wanted) ? wanted! : DEFAULT_TAB;
  const [shownTab, setShownTab] = useState(activeTab);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [page, setPage] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [totalElements, setTotalElements] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [pendingConfirmId, setPendingConfirmId] = useState<number | null>(null);
  const [confirmNotice, setConfirmNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const reqSeqRef = useRef<number>(0);

  const loadOrders = (statusTab: string, pageIndex: number) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    ordersApi.getSellerOrders(statusTab, pageIndex, PAGE_SIZE)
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
        setErrorMsg(err.message || 'Không thể tải danh sách đơn bán.');
        setHasLoaded(true);
      })
      .finally(() => {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      });
  };

  // Đổi thẻ (kể cả từ menu "Hàng trả") thì về trang đầu trước khi tải.
  if (shownTab !== activeTab) {
    setShownTab(activeTab);
    setPage(0);
  }

  useEffect(() => {
    loadOrders(activeTab, page);
  }, [activeTab, page, reloadVersion]);

  const handleTabChange = (newTab: string) => {
    if (newTab === activeTab) return;
    setParams(newTab === DEFAULT_TAB ? {} : { tab: newTab }, { replace: true });
  };

  // Confirming an order is asked in the shared dialog and answered on the page, not with browser pop-ups.
  const handleConfirmOrder = async (orderId: number) => {
    setConfirmingId(orderId);
    setConfirmNotice(null);
    try {
      const res = await ordersApi.confirmSellerOrder(orderId);
      setConfirmNotice({ type: 'success', text: res.message || `Đã xác nhận đơn hàng #${orderId}.` });
      setReloadVersion(version => version + 1);
    } catch (err: unknown) {
      const error = err as Error;
      setConfirmNotice({ type: 'danger', text: error.message || 'Không thể xác nhận đơn hàng.' });
    } finally {
      setConfirmingId(null);
      setPendingConfirmId(null);
    }
  };

  return (
    <>
      <ConfirmDialog
        isOpen={pendingConfirmId !== null}
        title={`Xác nhận đơn #${pendingConfirmId ?? ''}?`}
        message="Bạn nhận đơn và sẽ chuẩn bị gửi món này."
        confirmText="Xác nhận đơn hàng"
        cancelText="Để sau"
        isLoading={confirmingId !== null}
        onConfirm={() => { if (pendingConfirmId !== null) void handleConfirmOrder(pendingConfirmId); }}
        onCancel={() => setPendingConfirmId(null)}
      />

      <h1 className="og-title-l">{activeTab === 'DISPUTED' ? 'Hàng trả' : 'Đơn bán'}</h1>
      {confirmNotice && <Alert type={confirmNotice.type}>{confirmNotice.text}</Alert>}
      <OrderTabs label="Trạng thái đơn bán" tabs={TABS} value={activeTab} onChange={handleTabChange} />

      {errorMsg && (
        <Alert type="danger">{errorMsg} <Button type="button" variant="outline" size="sm" onClick={() => loadOrders(activeTab, page)}>Thử lại</Button></Alert>
      )}

      {loading && !hasLoaded ? (
        <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải đơn bán…</p></div>
      ) : orders.length === 0 ? (
        !errorMsg && <div className="og-empty"><Icon name="package" size={40} /><h2 className="og-title-s">Không có đơn nào ở mục này</h2></div>
      ) : (
        <div className="og-order-list" aria-busy={loading}>
          {orders.map((order) => (
            <OrderCard
              key={order.orderId}
              order={order}
              partnerIcon="user"
              hint={HINTS[order.status]}
              actions={<>
                <Link className={`og-button og-button--${order.status === 'SELLER_CONFIRMED' ? 'primary' : 'outline'} og-button--sm`} to={`/seller/orders/${order.orderId}`}>{order.status === 'SELLER_CONFIRMED' ? 'Gửi hàng' : 'Xem chi tiết'}</Link>
                {order.status === 'PAID_HELD' && <Button type="button" size="sm" disabled={confirmingId === order.orderId} onClick={() => setPendingConfirmId(order.orderId)}>Xác nhận đơn hàng</Button>}
              </>}
            />
          ))}
          <OrderPager page={page} totalPages={totalPages} total={totalElements} unit="đơn bán" loading={loading} onPage={setPage} />
        </div>
      )}
    </>
  );
};
