import { formatVnd } from '../../../shared/utils/currency';
import { Icon } from '../../../shared/components/Icon/Icon';
import { ChatLink } from '../../chat-offer/ChatLink';
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ordersApi } from '../ordersApi';
import { OrderDetail } from '../types';
import { TrackingResponse, resolveOutboundGhnDisplayStatus } from '../../fulfillment/fulfillmentApi';
import { BuyerDisputeModal } from '../../disputes/BuyerDisputeModal';
import { OrderReviewModal } from '../../disputes/OrderReviewModal';
import { ReturnShipmentCard } from '../../disputes/ReturnShipmentCard';
import { Uc83BuyerOrderPanel } from '../../disputes/Uc83BuyerOrderPanel';
import { disputeApi } from '../../disputes/disputeApi';
import { reviewApi } from '../../disputes/reviewApi';
import { buildOrderTimelineSteps } from '../orderTimeline';
import { Badge } from '../../../shared/components/Badge/Badge';
import { orderStatusLabel, orderStatusVariant } from '../orderStatus';
import { Alert } from '../../../shared/components/Alert/Alert';
import { Button } from '../../../shared/components/Button/Button';
import { ConfirmDialog } from '../../../shared/components/Dialog/ConfirmDialog';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { CancelOrderDialog, MoneyRow, MoneySteps, OrderHistory, OrderItem, OrderReviews } from './OrderKit';
import { shortTime, timeLeft, useNow } from '../orderTime';
import type { DisputeDetail, OrderReviewsResponse } from '../../disputes/types';

const TITLES: Record<string, string> = {
  PAYMENT_PENDING: 'Chờ bạn thanh toán',
  PAID_HELD: 'Đang chờ nhận đơn',
  SELLER_CONFIRMED: 'Đang chờ gửi hàng',
  SHIPPED: 'Hàng đang trên đường',
  DELIVERED: 'Kiểm tra hàng thôi',
  COMPLETED: 'Xong một món đồ cũ',
  CANCELLED: 'Đơn đã hủy',
  DISPUTED: 'Đang xử lý trả hàng',
  UNDER_REVIEW: 'Đang được xem xét',
  REFUNDED: 'Đã hoàn tiền',
};

interface BuyerOrderDetailViewProps {
  orderId: number;
}

export const BuyerOrderDetailView: React.FC<BuyerOrderDetailViewProps> = ({ orderId }) => {
  const location = useLocation();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [tracking, setTracking] = useState<TrackingResponse | null>(null);
  const [showDisputeModal, setShowDisputeModal] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviews, setReviews] = useState<OrderReviewsResponse | null>(null);
  const [dispute, setDispute] = useState<DisputeDetail | null>(null);
  const [creatingReturnShipment, setCreatingReturnShipment] = useState(false);
  const [confirmingHandover, setConfirmingHandover] = useState(false);
  const [showHandoverDialog, setShowHandoverDialog] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const now = useNow();

  const loadOrder = useCallback(() => {
    setLoading(true);
    setErrorMsg(null);
    ordersApi.getBuyerOrderDetail(orderId)
      .then((data) => {
        setOrder(data);
        ordersApi.getTracking(orderId)
          .then((res) => setTracking(res))
          .catch(() => setTracking(null));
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
        setErrorMsg(err.message || 'Không thể tải chi tiết đơn hàng.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [orderId]);


  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    if (location.hash === '#order-reviews' && !loading && order) {
      const targetEl = document.getElementById('order-reviews');
      targetEl?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  }, [location.hash, loading, order, reviews]);

  const handleCancelConfirm = async (reason: string) => {
    setCancelling(true);
    setDialogError(null);
    try {
      await ordersApi.cancelBuyerOrder(orderId, reason);
      setShowCancelModal(false);
      loadOrder();
    } catch (err: unknown) {
      setDialogError((err as Error).message || 'Không thể hủy đơn hàng.');
    } finally {
      setCancelling(false);
    }
  };

  const handleCompleteConfirm = async () => {
    setCompleting(true);
    setDialogError(null);
    try {
      const res = await ordersApi.completeBuyerOrder(orderId);
      setShowCompleteModal(false);
      setNotice({ type: 'success', text: res.message || 'Đơn đã hoàn tất, tiền được chuyển cho người bán.' });
      loadOrder();
    } catch (err: unknown) {
      setDialogError((err as Error).message || 'Không thể hoàn tất đơn hàng.');
    } finally {
      setCompleting(false);
    }
  };

  const handleCreateReturnShipment = async () => {
    setCreatingReturnShipment(true);
    setNotice(null);
    try {
      setDispute(await disputeApi.submitReturnShipment(orderId));
    } catch (err) {
      setNotice({ type: 'danger', text: err instanceof Error ? err.message : 'Không thể tạo vận đơn hoàn trả.' });
    } finally {
      setCreatingReturnShipment(false);
    }
  };

  const handleConfirmHandover = async () => {
    setConfirmingHandover(true);
    setNotice(null);
    try {
      setDispute(await disputeApi.confirmReturnHandover(orderId));
    } catch (err) {
      setNotice({ type: 'danger', text: err instanceof Error ? err.message : 'Không thể xác nhận bàn giao kiện hàng hoàn trả.' });
    } finally {
      setConfirmingHandover(false);
      setShowHandoverDialog(false);
    }
  };

  // Chỉ hiện vòng tải ở lần đầu; các lần tải lại sau thao tác giữ nguyên nội dung đang xem.
  if (loading && !order) {
    return <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải đơn #{orderId}…</p></div>;
  }

  if (errorMsg || !order) {
    return (
      <div className="og-empty" role="alert">
        <Icon name="alert" size={40} />
        <h1 className="og-title-s">Không mở được đơn này</h1>
        <p>{errorMsg || 'Đơn hàng không tồn tại.'}</p>
        <Link to="/orders" className="og-button og-button--primary">Về đơn mua</Link>
      </div>
    );
  }

  const steps = buildOrderTimelineSteps(order, tracking, dispute);
  const outboundGhnMeta = resolveOutboundGhnDisplayStatus(order, tracking);
  const trackingNumber = tracking?.trackingNumber || order.trackingNumber;
  // Đơn theo quy trình trả hàng mới luôn có returnAllowed; đơn cũ thì không và dùng đường hoàn tất/khiếu nại cũ.
  const usesReturnCase = order.returnAllowed != null;
  const canReview = Boolean(reviews?.buyerReview || reviews?.sellerReview || order.deliveredAt != null || tracking?.status === 'DELIVERED' || ['DELIVERED', 'COMPLETED'].includes(order.status));
  const isPaid = order.status !== 'PAYMENT_PENDING' && !(order.status === 'CANCELLED' && !order.paidAt);
  const returnApproved = order.status === 'DISPUTED' && dispute?.status === 'RETURN_APPROVED';
  const paymentLeft = timeLeft(order.paymentDueAt, now);
  const acceptLeft = timeLeft(order.sellerAcceptDueAt, now);
  const openCancel = () => { setDialogError(null); setShowCancelModal(true); };

  return (
    <>
      <Link to="/orders" className="og-back"><Icon name="back" size={18} />Đơn mua</Link>
      <div className="og-page-head">
        <div className="og-page-head__title">
          <h1 className="og-title-l">{TITLES[order.status] ?? `Đơn #${order.orderId}`}</h1>
          <Badge variant={orderStatusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge>
        </div>
      </div>

      {notice && <Alert type={notice.type}>{notice.text}</Alert>}

      <section className="og-panel og-flow" aria-label="Tình trạng đơn">
        <MoneySteps status={order.status} />

        {order.status === 'PAYMENT_PENDING' && <>
          <div className="og-flow__due"><PriceTag>{paymentLeft ? `Còn ${paymentLeft}` : 'Hết hạn'}</PriceTag><p>{paymentLeft ? 'Quá hạn, đơn tự hủy và món được mở lại cho người khác.' : 'Đơn sẽ được hủy và món mở lại cho người khác.'}</p></div>
          <div className="og-flow__actions">
            <Link className="og-button og-button--primary" to={`/checkout/payment?orderId=${order.orderId}`}>Thanh toán</Link>
            <Button type="button" variant="outline" onClick={openCancel}>Hủy đơn</Button>
          </div>
        </>}

        {(order.status === 'PAID_HELD' || order.status === 'SELLER_CONFIRMED') && <>
          <div className="og-flow__due">
            {order.status === 'PAID_HELD' && acceptLeft && <PriceTag>Còn {acceptLeft}</PriceTag>}
            {order.status === 'PAID_HELD' && order.sellerAcceptDueAt
              ? <p data-testid="seller-accept-due">Người bán cần nhận đơn trước {shortTime(order.sellerAcceptDueAt)}. Quá hạn, đơn tự hủy và bạn được hoàn tiền, xu.</p>
              : <p>Người bán đã nhận đơn và đang chuẩn bị hàng.</p>}
          </div>
          <div className="og-flow__actions"><Button type="button" variant="outline" data-testid="buyer-cancel-paid" onClick={openCancel}>Hủy đơn và hoàn tiền</Button></div>
        </>}

        {order.status === 'SHIPPED' && <p>{tracking?.expectedDeliveryAt ? `Dự kiến giao ${shortTime(tracking.expectedDeliveryAt)}.` : 'GHN đang giao món tới bạn.'} Khi nhận, bạn có 3 ngày để kiểm tra.</p>}

        {order.status === 'DELIVERED' && <>
          <p>Kiểm tra món trước khi xác nhận. Khi bạn đồng ý, tiền chuyển cho người bán và đơn không trả lại được.</p>
          {!usesReturnCase && (
            <div className="og-flow__actions">
              <Button type="button" onClick={() => { setDialogError(null); setShowCompleteModal(true); }}>Đã nhận và ưng ý</Button>
              <Button type="button" variant="outline" onClick={() => setShowDisputeModal(true)}>Yêu cầu trả hàng</Button>
            </div>
          )}
        </>}

        {returnApproved && dispute && <>
          <div className="og-notice og-notice--success"><Icon name="check" size={18} /><div><strong>Yêu cầu trả hàng được chấp thuận.</strong> Dự kiến hoàn {formatVnd(dispute.refundAmount || order.totalAmount)}.{dispute.verdictNotes && ` ${dispute.verdictNotes}`}</div></div>
          <div className="og-flow__actions">
            {!dispute.returnTrackingCode && <Button type="button" isLoading={creatingReturnShipment} onClick={() => void handleCreateReturnShipment()}>Tạo vận đơn trả hàng</Button>}
            {dispute.returnShipmentStatus === 'RETURN_CREATED' && <Button type="button" onClick={() => setShowHandoverDialog(true)}>Đã giao kiện cho GHN</Button>}
          </div>
          {dispute.returnShipmentStatus === 'RETURN_DELIVERED' && <p>Kiện trả đã tới người bán. Người bán kiểm tra xong thì tiền được hoàn cho bạn.</p>}
        </>}

        {order.status === 'DISPUTED' && !returnApproved && <>
          <div className="og-notice og-notice--warning"><Icon name="clock" size={18} /><p>Kỹ thuật viên đang xem bằng chứng của hai bên. Tiền vẫn được O.G Shop giữ.</p></div>
          {dispute?.sellerResponse && <p><strong>Người bán trả lời:</strong> {dispute.sellerResponse}</p>}
        </>}

        {order.status === 'COMPLETED' && <p>Tiền đã chuyển cho người bán. Cảm ơn bạn đã mua đồ cũ.</p>}
        {order.status === 'REFUNDED' && <div className="og-notice og-notice--success"><Icon name="check" size={18} /><p>Tiền hàng đã được hoàn cho bạn.</p></div>}
        {order.status === 'CANCELLED' && <div className="og-notice og-notice--danger"><Icon name="close" size={18} /><p>{order.cancellationReason || 'Đơn đã hủy theo yêu cầu.'}{order.cancelledAt && ` (${shortTime(order.cancelledAt)})`}</p></div>}
      </section>

      {['DELIVERED', 'DISPUTED', 'REFUNDED', 'COMPLETED'].includes(order.status) && (order.status !== 'DELIVERED' || usesReturnCase) && (
        <Uc83BuyerOrderPanel
          orderId={order.orderId}
          orderStatus={order.status}
          onUpdated={loadOrder}
          receivedAt={order.receivedAt}
          inspectionVideoOption={order.inspectionVideoOption}
          returnAllowed={order.returnAllowed}
        />
      )}

      <ReturnShipmentCard dispute={dispute} buyerSenderName={order.shippingRecipientName} buyerSenderAddress={order.fullShippingAddress} />

      <section className="og-panel">
        <div className="og-panel__head">
          <h2 className="og-title-s">{order.sellerName}</h2>
          {order.productId && <ChatLink className="og-button og-button--outline og-button--sm" to={`/messages?productId=${order.productId}&orderId=${order.orderId}`}><Icon name="message" size={16} />Nhắn tin</ChatLink>}
        </div>
        <OrderItem
          title={order.productId ? <Link to={`/products/${order.productId}`}>{order.productTitle}</Link> : order.productTitle}
          photo={order.productThumbnail}
          meta={`#${order.orderId}, ${order.quantity} món, đặt ${shortTime(order.createdAt)}`}
          amount={order.unitPrice}
        />
      </section>

      <section className="og-panel">
        <div className="og-panel__head">
          <h2 className="og-title-s">Hành trình đơn</h2>
          {trackingNumber && <span>{tracking?.carrier || order.carrier || 'GHN'} <strong>{trackingNumber}</strong></span>}
          {trackingNumber && (tracking?.rawGhnStatus || outboundGhnMeta.isDeliveredConfirmed) && (
            <span className="og-badge" data-testid="outbound-ghn-status-badge" style={{ background: outboundGhnMeta.bg, color: outboundGhnMeta.color }}>{outboundGhnMeta.label}</span>
          )}
        </div>
        <OrderHistory steps={steps} />
      </section>

      <div className="og-pair">
        <section className="og-panel og-person">
          <h2 className="og-title-s">Giao tới</h2>
          <strong>{order.shippingRecipientName}, {order.shippingPhoneNumber}</strong>
          <p>{order.fullShippingAddress}</p>
        </section>
        <section className="og-panel og-person">
          <h2 className="og-title-s">Thanh toán</h2>
          <dl className="og-facts">
            <MoneyRow label="Tiền hàng" amount={order.subtotal} />
            <MoneyRow label="Phí giao" amount={order.shippingFee} />
            {order.buyerSystemFee > 0 && <MoneyRow label="Phí bảo vệ người mua" amount={order.buyerSystemFee} />}
            {order.voucherDiscountAmount > 0 && <MoneyRow label={`Voucher ${order.appliedVoucherCode ?? ''}`} amount={order.voucherDiscountAmount} minus />}
            {order.shippingDiscountAmount > 0 && <MoneyRow label="Giảm phí giao" amount={order.shippingDiscountAmount} minus />}
            {(order.pointsDiscountAmount ?? 0) > 0 && <MoneyRow label="Xu" amount={order.pointsDiscountAmount ?? 0} minus />}
            <div className="is-total"><dt>{isPaid ? 'Đã trả' : 'Cần trả'}</dt><dd className="og-money og-money--l">{formatVnd(order.totalAmount)}</dd></div>
            {order.transactionCode && <div><dt>Mã giao dịch</dt><dd>{order.transactionCode}</dd></div>}
          </dl>
        </section>
      </div>

      {canReview && <OrderReviews mine={reviews?.buyerReview} theirs={reviews?.sellerReview} partner={order.sellerName} isTarget={location.hash === '#order-reviews'} onWrite={() => setShowReviewModal(true)} />}

      {showCancelModal && <CancelOrderDialog orderId={order.orderId} status={order.status} busy={cancelling} error={dialogError} onConfirm={(reason) => void handleCancelConfirm(reason)} onClose={() => setShowCancelModal(false)} />}

      <ConfirmDialog
        isOpen={showCompleteModal}
        title="Bạn ưng món này?"
        message={<div className="og-form"><p>{formatVnd(order.totalAmount)} đang giữ sẽ chuyển cho người bán ngay. Sau đó đơn không trả lại được.</p>{dialogError && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{dialogError}</p></div>}</div>}
        confirmText="Đã nhận và ưng ý"
        cancelText="Kiểm tra thêm"
        isLoading={completing}
        onConfirm={() => void handleCompleteConfirm()}
        onCancel={() => setShowCompleteModal(false)}
      />

      <ConfirmDialog
        isOpen={showHandoverDialog}
        title="Đã giao kiện cho GHN?"
        message={`Xác nhận bạn đã đóng gói và giao kiện trả hàng ${dispute?.returnTrackingCode ?? ''} cho nhân viên GHN.`}
        confirmText="Đã giao kiện"
        cancelText="Chưa"
        isLoading={confirmingHandover}
        onConfirm={() => void handleConfirmHandover()}
        onCancel={() => setShowHandoverDialog(false)}
      />

      {showDisputeModal && (
        <BuyerDisputeModal isOpen orderId={order.orderId} productTitle={order.productTitle} onClose={() => setShowDisputeModal(false)} onSuccess={() => loadOrder()} />
      )}
      {showReviewModal && (
        <OrderReviewModal isOpen orderId={order.orderId} partnerName={order.sellerName} isBuyer existingReview={reviews?.buyerReview} onClose={() => setShowReviewModal(false)} onSuccess={() => loadOrder()} />
      )}
    </>
  );
};
