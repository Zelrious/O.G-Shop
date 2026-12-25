import { formatVnd } from '../../../shared/utils/currency';
import { ChatLink } from '../../chat-offer/ChatLink';
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ordersApi } from '../ordersApi';
import { OrderDetail } from '../types';
import { TrackingResponse, resolveOutboundGhnDisplayStatus } from '../../fulfillment/fulfillmentApi';
import { SellerDisputeResponseModal } from '../../disputes/SellerDisputeResponseModal';
import { ReturnShipmentCard } from '../../disputes/ReturnShipmentCard';
import { Uc83SellerReturnPanel } from '../../disputes/Uc83SellerReturnPanel';
import { OrderReviewModal } from '../../disputes/OrderReviewModal';
import { disputeApi } from '../../disputes/disputeApi';
import { reviewApi } from '../../disputes/reviewApi';
import { buildOrderTimelineSteps } from '../orderTimeline';
import { Badge } from '../../../shared/components/Badge/Badge';
import { orderStatusLabel, orderStatusVariant } from '../orderStatus';
import { Alert } from '../../../shared/components/Alert/Alert';
import { ConfirmDialog } from '../../../shared/components/Dialog/ConfirmDialog';
import { Button } from '../../../shared/components/Button/Button';
import { Modal } from '../../../shared/components/Dialog/Modal';
import { Icon } from '../../../shared/components/Icon/Icon';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { MoneyRow, MoneySteps, OrderHistory, OrderItem, OrderReviews } from './OrderKit';
import { shortTime, timeLeft, useNow } from '../orderTime';
import type { DisputeDetail, OrderReviewsResponse } from '../../disputes/types';

const TITLES: Record<string, string> = {
  PAYMENT_PENDING: 'Chờ người mua trả tiền',
  PAID_HELD: 'Có người mua rồi',
  SELLER_CONFIRMED: 'Đóng gói và gửi thôi',
  SHIPPED: 'Hàng đang trên đường',
  DELIVERED: 'Người mua đang kiểm tra',
  COMPLETED: 'Bán xong một món',
  CANCELLED: 'Đơn đã hủy',
  DISPUTED: 'Người mua muốn trả hàng',
  UNDER_REVIEW: 'Đang được xem xét',
  REFUNDED: 'Đã hoàn tiền người mua',
};

interface SellerOrderDetailViewProps {
  orderId: number;
}

export const SellerOrderDetailView: React.FC<SellerOrderDetailViewProps> = ({ orderId }) => {
  const location = useLocation();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [reopening, setReopening] = useState(false);
  // UC82 (TASK-0157): đơn đã tiếp nhận nhưng chưa giao cho ĐVVC dùng cùng hộp thoại, đổi chữ thành "Hủy đơn".
  const acceptedOrder = order?.status === 'SELLER_CONFIRMED';
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [confirmNotice, setConfirmNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [shipping, setShipping] = useState(false);
  const [delivering, setDelivering] = useState(false);

  const isSimulationAllowed = import.meta.env.DEV || import.meta.env.VITE_SIMULATION_ENABLED === 'true';

  // GHN Fulfillment state
  const [tracking, setTracking] = useState<TrackingResponse | null>(null);
  const [loadingTracking, setLoadingTracking] = useState(false);
  const [showShipModal, setShowShipModal] = useState(false);
  const [weight, setWeight] = useState(500);
  const [length, setLength] = useState(20);
  const [width, setWidth] = useState(15);
  const [height, setHeight] = useState(10);
  const [showDisputeResponseModal, setShowDisputeResponseModal] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviews, setReviews] = useState<OrderReviewsResponse | null>(null);
  const [dispute, setDispute] = useState<DisputeDetail | null>(null);
  const [confirmingReturn, setConfirmingReturn] = useState(false);
  const [shipmentNote, setShipmentNote] = useState('Cho xem hàng không cho thử');
  const [creatingShipment, setCreatingShipment] = useState(false);
  const [shipmentError, setShipmentError] = useState<string | null>(null);
  const [printingWaybill, setPrintingWaybill] = useState(false);
  const [ask, setAsk] = useState<'ship' | 'deliver' | 'return' | null>(null);
  const now = useNow();

  const loadTracking = useCallback(() => {
    setLoadingTracking(true);
    ordersApi.getTracking(orderId)
      .then((res) => {
        setTracking(res);
      })
      .catch(() => {
        setTracking(null);
      })
      .finally(() => {
        setLoadingTracking(false);
      });
  }, [orderId]);

  const loadOrder = useCallback(() => {
    setLoading(true);
    setErrorMsg(null);
    ordersApi.getSellerOrderDetail(orderId)
      .then((data) => {
        setOrder(data);
        loadTracking();
        reviewApi.getOrderReviews(orderId)
          .then((res) => setReviews(res))
          .catch(() => setReviews(null));
        if (['DISPUTED', 'REFUNDED', 'COMPLETED'].includes(data.status)) {
          disputeApi.getDisputeByOrder(orderId)
            .then((res) => setDispute(res))
            .catch(() => setDispute(null));
        } else {
          setDispute(null);
        }
      })
      .catch((err) => {
        setErrorMsg(err.message || 'Không thể tải chi tiết đơn bán.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [orderId, loadTracking]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    if (location.hash === '#order-reviews' && !loading && order) {
      const targetEl = document.getElementById('order-reviews');
      targetEl?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  }, [location.hash, loading, order, reviews]);

  // Confirming an order is asked in the shared dialog and answered on the page, not with browser pop-ups.
  // UC30 4a / UC82: từ chối nhận đơn đã thanh toán → hủy đơn, hoàn tiền và xu cho Người mua.
  const handleRejectOrder = async () => {
    const reason = rejectReason.trim();
    if (!reason) {
      setConfirmNotice({ type: 'danger', text: acceptedOrder ? 'Vui lòng nhập lý do hủy đơn.' : 'Vui lòng nhập lý do từ chối nhận đơn.' });
      return;
    }
    setRejecting(true);
    setConfirmNotice(null);
    try {
      const res = await ordersApi.rejectSellerOrder(orderId, reason);
      setConfirmNotice({ type: 'success', text: res.message || (acceptedOrder ? 'Đã hủy đơn.' : 'Đã từ chối nhận đơn.') });
      setShowRejectDialog(false);
      setRejectReason('');
      loadOrder();
    } catch (err: unknown) {
      const error = err as Error;
      setConfirmNotice({ type: 'danger', text: error.message || 'Không thể từ chối nhận đơn.' });
      setShowRejectDialog(false);
    } finally {
      setRejecting(false);
    }
  };

  // BR-UC82-04: hàng hoàn về của đơn đã hủy được Người bán kiểm tra rồi mở bán lại.
  const handleReopenStock = async () => {
    setReopening(true);
    setConfirmNotice(null);
    try {
      const res = await ordersApi.reopenReturnedStock(orderId);
      setConfirmNotice({ type: 'success', text: res.message || 'Đã mở bán lại sản phẩm.' });
      loadOrder();
    } catch (err: unknown) {
      const error = err as Error;
      setConfirmNotice({ type: 'danger', text: error.message || 'Không thể mở bán lại sản phẩm.' });
    } finally {
      setReopening(false);
    }
  };

  const handleConfirmOrder = async () => {
    setConfirming(true);
    setConfirmNotice(null);
    try {
      const res = await ordersApi.confirmSellerOrder(orderId);
      setConfirmNotice({ type: 'success', text: res.message || 'Đã xác nhận đơn hàng thành công.' });
      loadOrder();
    } catch (err: unknown) {
      const error = err as Error;
      setConfirmNotice({ type: 'danger', text: error.message || 'Không thể xác nhận đơn hàng.' });
    } finally {
      setConfirming(false);
      setShowConfirmDialog(false);
    }
  };

  const handleShipOrder = async () => {
    setShipping(true);
    setConfirmNotice(null);
    try {
      const res = await ordersApi.shipSellerOrder(orderId);
      setConfirmNotice({ type: 'success', text: `Đơn chuyển sang đang giao, mã vận đơn ${res.trackingNumber}.` });
      loadOrder();
    } catch (err: unknown) {
      setConfirmNotice({ type: 'danger', text: (err as Error).message || 'Không thể bàn giao cho GHN.' });
    } finally {
      setShipping(false);
      setAsk(null);
    }
  };

  const handleDeliverOrder = async () => {
    setDelivering(true);
    setConfirmNotice(null);
    try {
      const res = await ordersApi.deliverSellerOrder(orderId);
      setConfirmNotice({ type: 'success', text: res.message || 'Đã mô phỏng GHN giao hàng thành công.' });
      loadOrder();
    } catch (err: unknown) {
      setConfirmNotice({ type: 'danger', text: (err as Error).message || 'Không thể mô phỏng giao hàng.' });
    } finally {
      setDelivering(false);
      setAsk(null);
    }
  };

  const handleConfirmReturn = async () => {
    setConfirmingReturn(true);
    setConfirmNotice(null);
    try {
      await disputeApi.confirmReturnReceived(orderId);
      loadOrder();
    } catch (err) {
      setConfirmNotice({ type: 'danger', text: err instanceof Error ? err.message : 'Không thể xác nhận hoàn tiền.' });
    } finally {
      setConfirmingReturn(false);
      setAsk(null);
    }
  };

  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingShipment(true);
    setShipmentError(null);

    try {
      const res = await ordersApi.createShipment(orderId, {
        weight,
        length,
        width,
        height,
        note: shipmentNote,
      });
      setConfirmNotice({ type: 'success', text: `Đã tạo vận đơn GHN ${res.trackingNumber}.` });
      setShowShipModal(false);
      loadOrder();
    } catch (err: unknown) {
      const error = err as Error;
      setShipmentError(error.message || 'Không thể tạo vận đơn GHN.');
    } finally {
      setCreatingShipment(false);
    }
  };

  const handlePrintWaybill = async () => {
    setPrintingWaybill(true);
    try {
      const res = await ordersApi.printWaybill(orderId);
      if (res.printUrl) {
        window.open(res.printUrl, '_blank');
      } else {
        setConfirmNotice({ type: 'danger', text: 'Không nhận được đường dẫn in phiếu giao hàng từ GHN.' });
      }
    } catch (err: unknown) {
      setConfirmNotice({ type: 'danger', text: (err as Error).message || 'Không thể lấy thông tin in phiếu giao hàng.' });
    } finally {
      setPrintingWaybill(false);
    }
  };

  // Chỉ hiện vòng tải ở lần đầu; các lần tải lại sau thao tác giữ nguyên nội dung đang xem.
  if (loading && !order) {
    return <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải đơn bán #{orderId}…</p></div>;
  }

  if (errorMsg || !order) {
    return (
      <div className="og-empty" role="alert">
        <Icon name="alert" size={40} />
        <h1 className="og-title-s">Không mở được đơn này</h1>
        <p>{errorMsg || 'Đơn hàng không tồn tại.'}</p>
        <Link to="/seller/orders" className="og-button og-button--primary">Về đơn bán</Link>
      </div>
    );
  }

  const hasTracking = Boolean(tracking && tracking.trackingNumber);
  const ghnStatusInfo = hasTracking ? resolveOutboundGhnDisplayStatus(order, tracking) : null;
  const timelineSteps = buildOrderTimelineSteps(order, tracking, dispute);
  const acceptLeft = timeLeft(order.sellerAcceptDueAt, now);
  const returnApproved = order.status === 'DISPUTED' && dispute?.status === 'RETURN_APPROVED';
  const canReview = Boolean(reviews?.buyerReview || reviews?.sellerReview || order.deliveredAt != null || tracking?.status === 'DELIVERED' || ['DELIVERED', 'COMPLETED'].includes(order.status));

  return (
    <>
      <ConfirmDialog
        isOpen={showConfirmDialog}
        title={`Xác nhận đơn #${orderId}?`}
        message="Bạn nhận đơn và sẽ chuẩn bị gửi món này."
        confirmText="Xác nhận đơn hàng"
        cancelText="Để sau"
        isLoading={confirming}
        onConfirm={handleConfirmOrder}
        onCancel={() => setShowConfirmDialog(false)}
      />
      <ConfirmDialog
        isOpen={showRejectDialog}
        title={acceptedOrder ? `Hủy đơn #${orderId}?` : `Từ chối đơn #${orderId}?`}
        variant="danger"
        message={(
          <div className="og-form">
            <p>
              {acceptedOrder ? 'Vận đơn đang chờ lấy hàng (nếu có) bị hủy. ' : ''}Người mua được hoàn toàn bộ tiền và xu. Món được mở bán lại.
            </p>
            <label htmlFor="seller-reject-reason">
              {acceptedOrder ? 'Lý do hủy' : 'Lý do từ chối'}
              <textarea id="seller-reject-reason" className="og-input" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} maxLength={500} rows={3} placeholder="Ví dụ: Món vừa bị hỏng khi đóng gói" />
            </label>
          </div>
        )}
        confirmText={acceptedOrder ? 'Hủy đơn' : 'Từ chối nhận đơn'}
        cancelText="Quay lại"
        isLoading={rejecting}
        onConfirm={handleRejectOrder}
        onCancel={() => setShowRejectDialog(false)}
      />
      <ConfirmDialog
        isOpen={ask !== null}
        title={ask === 'ship' ? 'Đã giao kiện cho GHN?' : ask === 'return' ? 'Hoàn tiền cho người mua?' : 'Mô phỏng GHN giao hàng?'}
        message={ask === 'ship' ? 'Đơn chuyển sang đang giao. Sau bước này bạn không tự hủy được nữa.' : ask === 'return' ? 'Bạn đã kiểm tra hàng trả về và đồng ý hoàn tiền. Không hoàn tác được.' : 'Chỉ có ở môi trường thử nghiệm.'}
        confirmText={ask === 'ship' ? 'Đã giao kiện' : ask === 'return' ? 'Đồng ý hoàn tiền' : 'Mô phỏng'}
        cancelText="Quay lại"
        isLoading={shipping || delivering || confirmingReturn}
        onConfirm={() => void (ask === 'ship' ? handleShipOrder() : ask === 'return' ? handleConfirmReturn() : handleDeliverOrder())}
        onCancel={() => setAsk(null)}
      />

      <Link to="/seller/orders" className="og-back"><Icon name="back" size={18} />Đơn bán</Link>
      <div className="og-page-head">
        <div className="og-page-head__title">
          <h1 className="og-title-l">{TITLES[order.status] ?? `Đơn bán #${order.orderId}`}</h1>
          <Badge variant={orderStatusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge>
        </div>
      </div>

      {confirmNotice && <Alert type={confirmNotice.type}>{confirmNotice.text}</Alert>}

      <section className="og-panel og-flow" aria-label="Tình trạng đơn">
        <MoneySteps status={order.status} isSeller />

        {order.status === 'PAYMENT_PENDING' && <p>Người mua có 1 giờ để trả tiền. Chưa cần chuẩn bị hàng.</p>}

        {order.status === 'PAID_HELD' && <>
          {order.sellerAcceptDueAt && (
            <div className="og-flow__due">
              {acceptLeft && <PriceTag>Còn {acceptLeft}</PriceTag>}
              <p data-testid="seller-accept-due">Xác nhận trước {shortTime(order.sellerAcceptDueAt)}. Quá hạn, đơn tự hủy và tiền về lại người mua.</p>
            </div>
          )}
          <div className="og-flow__actions">
            <Button type="button" disabled={confirming} onClick={() => setShowConfirmDialog(true)}>Xác nhận đơn</Button>
            <Button type="button" variant="outline" disabled={rejecting || confirming} onClick={() => setShowRejectDialog(true)}>Từ chối nhận đơn</Button>
          </div>
        </>}

        {order.status === 'SELLER_CONFIRMED' && <>
          <p>{hasTracking ? 'Vận đơn đã sẵn sàng. In phiếu, dán lên kiện rồi giao cho nhân viên GHN.' : 'Đóng gói món đồ, sau đó tạo vận đơn để GHN tới lấy.'}</p>
          <div className="og-flow__actions">
            {hasTracking
              ? <Button type="button" disabled={shipping} onClick={() => setAsk('ship')}>Đã giao kiện cho GHN</Button>
              : <Button type="button" onClick={() => { setShipmentError(null); setShowShipModal(true); }}>Tạo vận đơn GHN</Button>}
            {hasTracking && <Button type="button" variant="outline" isLoading={printingWaybill} onClick={handlePrintWaybill}>In phiếu giao hàng</Button>}
            <Button type="button" variant="outline" data-testid="seller-cancel-accepted" disabled={rejecting} onClick={() => setShowRejectDialog(true)}>Hủy đơn</Button>
          </div>
        </>}

        {order.status === 'SHIPPED' && <>
          <p>{tracking?.expectedDeliveryAt ? `Dự kiến giao ${shortTime(tracking.expectedDeliveryAt)}.` : 'GHN đang giao món tới người mua.'}</p>
          <div className="og-flow__actions">
            <Button type="button" variant="outline" isLoading={printingWaybill} onClick={handlePrintWaybill}>In phiếu giao hàng</Button>
            {isSimulationAllowed && <Button type="button" variant="outline" disabled={delivering} onClick={() => setAsk('deliver')}>Thử nghiệm: mô phỏng đã giao</Button>}
          </div>
        </>}

        {order.status === 'DELIVERED' && <p>Người mua có 3 ngày để kiểm tra. Hết hạn mà không có yêu cầu trả hàng, tiền chuyển cho bạn.</p>}

        {returnApproved && dispute && <>
          <div className="og-notice og-notice--warning"><Icon name="refresh" size={18} /><div><strong>Kỹ thuật viên đồng ý cho trả hàng.</strong>{dispute.verdictNotes && ` ${dispute.verdictNotes}`}{!dispute.returnTrackingCode && ' Đang chờ người mua tạo vận đơn trả.'}</div></div>
          {dispute.returnShipmentStatus === 'RETURN_DELIVERED' && <div className="og-flow__actions"><Button type="button" disabled={confirmingReturn} onClick={() => setAsk('return')}>Đã kiểm tra, hoàn tiền cho người mua</Button></div>}
        </>}

        {order.status === 'DISPUTED' && !returnApproved && <>
          <div className="og-notice og-notice--warning"><Icon name="alert" size={18} /><p>Người mua đã gửi yêu cầu. Trả lời kèm ảnh kiện hàng để kỹ thuật viên xem xét.</p></div>
          {dispute?.sellerResponse && <p><strong>Bạn đã trả lời:</strong> {dispute.sellerResponse}</p>}
          <div className="og-flow__actions"><Button type="button" onClick={() => setShowDisputeResponseModal(true)}>{dispute?.sellerResponse ? 'Sửa câu trả lời' : 'Trả lời yêu cầu'}</Button></div>
        </>}

        {order.status === 'COMPLETED' && <p>{formatVnd(order.sellerProceeds)} đã chuyển về tài khoản của bạn.</p>}
        {order.status === 'REFUNDED' && <p>Đơn kết thúc, tiền hàng đã hoàn cho người mua.</p>}
        {order.status === 'CANCELLED' && <div className="og-notice og-notice--danger"><Icon name="close" size={18} /><p>{order.cancellationReason || 'Đơn đã hủy.'}{order.cancelledAt && ` (${shortTime(order.cancelledAt)})`}</p></div>}
        {order.status === 'CANCELLED' && order.stockAwaitingInspection && (
          <div className="og-notice og-notice--warning" data-testid="stock-awaiting-inspection">
            <Icon name="package" size={18} /><p>Hàng hoàn về cần bạn kiểm tra trước khi bán lại.</p>
            <Button type="button" size="sm" isLoading={reopening} onClick={() => void handleReopenStock()}>Đã kiểm tra, mở bán lại</Button>
          </div>
        )}
      </section>

      <Uc83SellerReturnPanel orderId={order.orderId} orderStatus={order.status} onUpdated={loadOrder} />
      <ReturnShipmentCard dispute={dispute} buyerSenderName={order.shippingRecipientName} buyerSenderAddress={order.fullShippingAddress} />

      <section className="og-panel">
        <OrderItem title={order.productTitle} photo={order.productThumbnail} meta={`#${order.orderId}, ${order.quantity} món, đặt ${shortTime(order.createdAt)}`} amount={order.unitPrice} />
      </section>

      <section className="og-panel">
        <div className="og-panel__head">
          <h2 className="og-title-s">Hành trình đơn</h2>
          {hasTracking && <span>{tracking?.carrier || 'GHN'} <strong>{tracking?.trackingNumber}</strong></span>}
          {ghnStatusInfo && <span className="og-badge" data-testid="outbound-ghn-status-badge" style={{ background: ghnStatusInfo.bg, color: ghnStatusInfo.color }}>{ghnStatusInfo.label}</span>}
          {hasTracking && <Button type="button" variant="ghost" size="sm" disabled={loadingTracking} onClick={loadTracking}><Icon name="refresh" size={16} />Cập nhật</Button>}
        </div>
        <OrderHistory steps={timelineSteps} />
      </section>

      <div className="og-pair">
        <section className="og-panel og-person">
          <div className="og-panel__head">
            <h2 className="og-title-s">Giao cho</h2>
            {order.productId && <ChatLink className="og-button og-button--outline og-button--sm" to={`/messages?productId=${order.productId}&orderId=${order.orderId}`}><Icon name="message" size={16} />Nhắn tin</ChatLink>}
          </div>
          <strong>{order.shippingRecipientName}, {order.shippingPhoneNumber}</strong>
          <p>{order.fullShippingAddress}</p>
        </section>
        <section className="og-panel og-person">
          <h2 className="og-title-s">Bạn nhận</h2>
          <dl className="og-facts">
            <MoneyRow label="Tiền hàng" amount={order.subtotal} />
            <MoneyRow label="Phí khi có đơn" amount={order.sellerSystemFee} minus={order.sellerSystemFee > 0} />
            <div className="is-total"><dt>Về tài khoản</dt><dd className="og-money og-money--l">{formatVnd(order.sellerProceeds)}</dd></div>
          </dl>
          <p>Voucher và xu của người mua do O.G Shop trả.</p>
        </section>
      </div>

      {canReview && <OrderReviews mine={reviews?.sellerReview} theirs={reviews?.buyerReview} partner={order.buyerName} isTarget={location.hash === '#order-reviews'} onWrite={() => setShowReviewModal(true)} />}

      {showShipModal && (
        <Modal
          title="Tạo vận đơn GHN"
          busy={creatingShipment}
          onClose={() => setShowShipModal(false)}
          footer={<><Button type="button" variant="ghost" disabled={creatingShipment} onClick={() => setShowShipModal(false)}>Đóng</Button><Button type="submit" form="ghn-shipment" isLoading={creatingShipment}>Xác nhận tạo vận đơn</Button></>}
        >
          <form id="ghn-shipment" className="og-form" onSubmit={handleCreateShipment}>
            {shipmentError && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{shipmentError}</p></div>}
            <label>Khối lượng cả kiện (gram)<input className="og-input" type="number" min="50" max="50000" required value={weight} onChange={(e) => setWeight(Number(e.target.value))} /></label>
            <div className="og-form__row">
              <label>Dài (cm)<input className="og-input" type="number" min="1" max="200" required value={length} onChange={(e) => setLength(Number(e.target.value))} /></label>
              <label>Rộng (cm)<input className="og-input" type="number" min="1" max="200" required value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>
              <label>Cao (cm)<input className="og-input" type="number" min="1" max="200" required value={height} onChange={(e) => setHeight(Number(e.target.value))} /></label>
            </div>
            <label>Ghi chú cho người giao<input className="og-input" type="text" value={shipmentNote} onChange={(e) => setShipmentNote(e.target.value)} placeholder="Cho xem hàng, không cho thử" /></label>
            <p>Giao cho {order.shippingRecipientName}, {order.shippingPhoneNumber}. {order.fullShippingAddress}</p>
          </form>
        </Modal>
      )}
      {showDisputeResponseModal && (
        <SellerDisputeResponseModal isOpen orderId={order.orderId} productTitle={order.productTitle} onClose={() => setShowDisputeResponseModal(false)} onSuccess={() => loadOrder()} />
      )}
      {showReviewModal && (
        <OrderReviewModal isOpen orderId={order.orderId} partnerName={order.buyerName} isBuyer={false} existingReview={reviews?.sellerReview} onClose={() => setShowReviewModal(false)} onSuccess={() => loadOrder()} />
      )}
    </>
  );
};
