import { ChatLink } from '../../chat-offer/ChatLink';
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ordersApi } from '../ordersApi';
import { OrderDetail } from '../types';
import { TrackingResponse, resolveOutboundGhnDisplayStatus } from '../../fulfillment/fulfillmentApi';
import { SellerDisputeResponseModal } from '../../disputes/SellerDisputeResponseModal';
import { ReturnShipmentCard } from '../../disputes/ReturnShipmentCard';
import { getReturnShipmentStatusMeta } from '../../disputes/returnShipmentMeta';
import { Uc83SellerReturnPanel } from '../../disputes/Uc83SellerReturnPanel';
import { OrderReviewModal } from '../../disputes/OrderReviewModal';
import { disputeApi } from '../../disputes/disputeApi';
import { reviewApi } from '../../disputes/reviewApi';
import { buildOrderTimelineSteps } from '../orderTimeline';
import { Badge } from '../../../shared/components/Badge/Badge';
import { orderStatusLabel, orderStatusVariant } from '../orderStatus';
import { Alert } from '../../../shared/components/Alert/Alert';
import { ConfirmDialog } from '../../../shared/components/Dialog/ConfirmDialog';
import type { DisputeDetail, OrderReviewsResponse } from '../../disputes/types';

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
  const [printing, setPrinting] = useState(false);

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
    if (!window.confirm(`Bàn giao đơn hàng #${orderId} cho GHN để tạo vận đơn chính thức?`)) {
      return;
    }

    setShipping(true);
    try {
      const res = await ordersApi.shipSellerOrder(orderId);
      alert(res.message || `Tạo vận đơn GHN thành công! Mã vận đơn: ${res.trackingNumber}`);
      loadOrder();
    } catch (err: unknown) {
      const error = err as Error;
      alert(error.message || 'Không thể tạo vận đơn GHN.');
    } finally {
      setShipping(false);
    }
  };

  const handleDeliverOrder = async () => {
    if (!window.confirm(`[TEST DEMO] Bạn muốn mô phỏng GHN xác nhận đã giao hàng thành công cho đơn #${orderId}?`)) {
      return;
    }

    setDelivering(true);
    try {
      const res = await ordersApi.deliverSellerOrder(orderId);
      alert(res.message || 'Mô phỏng GHN giao hàng thành công!');
      loadOrder();
    } catch (err: unknown) {
      const error = err as Error;
      alert(error.message || 'Không thể thực hiện mô phỏng giao hàng.');
    } finally {
      setDelivering(false);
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
      alert(`Đã tạo vận đơn GHN thành công! Mã vận đơn: ${res.trackingNumber}`);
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
    setPrinting(true);
    setPrintingWaybill(true);
    try {
      const res = await ordersApi.printWaybill(orderId);
      if (res.printUrl) {
        window.open(res.printUrl, '_blank');
      } else {
        alert('Không nhận được đường dẫn in phiếu giao hàng từ GHN.');
      }
    } catch (err: unknown) {
      const error = err as Error;
      alert(error.message || 'Không thể lấy thông tin in phiếu giao hàng.');
    } finally {
      setPrinting(false);
      setPrintingWaybill(false);
    }
  };

  const formatVnd = (amount?: number | null) => {
    if (amount == null) return '0 ₫';
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount);
  };

  const formatDate = (isoStr?: string | null) => {
    if (!isoStr) return '--';
    return new Date(isoStr).toLocaleString('vi-VN');
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '60px 0' }}>
        <div className="og-spinner" style={{ margin: '0 auto 12px' }} />
        <p style={{ color: 'var(--og-color-text-secondary)' }}>Đang tải thông tin đơn bán #{orderId}...</p>
      </div>
    );
  }

  if (errorMsg || !order) {
    return (
      <div style={{ maxWidth: 640, margin: '40px auto', padding: '0 16px' }}>
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 12, padding: 24, textAlign: 'center' }}>
          <h2 style={{ color: '#991b1b', margin: '0 0 8px' }}>Không tìm thấy đơn hàng</h2>
          <p style={{ color: '#7f1d1d', marginBottom: 20 }}>{errorMsg || 'Đơn hàng không tồn tại.'}</p>
          <Link to="/seller/orders" className="og-button og-button--primary">
            Quay lại danh sách Đơn bán
          </Link>
        </div>
      </div>
    );
  }

  const hasTracking = Boolean(tracking && tracking.trackingNumber);
  const ghnStatusInfo = hasTracking ? resolveOutboundGhnDisplayStatus(order, tracking) : null;
  const timelineSteps = buildOrderTimelineSteps(order, tracking, dispute);

  return (
    <div style={{ maxWidth: 960, margin: '20px auto', padding: '0 16px 60px' }}>
      {/* Top navigation */}
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Link to="/seller/orders" style={{ textDecoration: 'none', color: 'var(--og-color-text-secondary)', fontSize: '0.9rem' }}>
          &larr; Quay lại danh sách Đơn bán
        </Link>
        <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
          Ngày tạo: {formatDate(order.createdAt)}
        </div>
      </div>

      <ConfirmDialog
        isOpen={showConfirmDialog}
        title={`Xác nhận đơn hàng #${orderId}?`}
        message="Bạn tiếp nhận và chuẩn bị giao đơn này. Sản phẩm sẽ chuyển sang trạng thái đã bán."
        confirmText="Xác nhận đơn hàng"
        cancelText="Để sau"
        isLoading={confirming}
        onConfirm={handleConfirmOrder}
        onCancel={() => setShowConfirmDialog(false)}
      />

      <ConfirmDialog
        isOpen={showRejectDialog}
        title={acceptedOrder ? `Hủy đơn #${orderId}?` : `Từ chối nhận đơn #${orderId}?`}
        variant="danger"
        message={(
          <div>
            <p style={{ margin: '0 0 10px' }}>
              {acceptedOrder
                ? 'Vận đơn đang chờ lấy hàng (nếu có) sẽ bị hủy. Người mua được hoàn toàn bộ tiền đã thanh toán và xu đã dùng; sản phẩm được mở bán lại.'
                : 'Đơn sẽ bị hủy; Người mua được hoàn toàn bộ tiền đã thanh toán và xu đã dùng. Sản phẩm được mở bán lại.'}
            </p>
            <label htmlFor="seller-reject-reason" style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>
              {acceptedOrder ? 'Lý do hủy' : 'Lý do từ chối'}
            </label>
            <textarea
              id="seller-reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Ví dụ: Hàng không còn đúng tình trạng như mô tả"
              style={{ width: '100%', boxSizing: 'border-box' }}
            />
          </div>
        )}
        confirmText={acceptedOrder ? 'Hủy đơn' : 'Từ chối nhận đơn'}
        cancelText="Quay lại"
        isLoading={rejecting}
        onConfirm={handleRejectOrder}
        onCancel={() => setShowRejectDialog(false)}
      />

      {confirmNotice && (
        <Alert type={confirmNotice.type} style={{ marginBottom: 16 }}>{confirmNotice.text}</Alert>
      )}

      {/* Header status */}
      <div style={{
        background: 'var(--og-color-surface)',
        border: '1px solid var(--og-color-border)',
        borderRadius: 12,
        padding: 24,
        marginBottom: 20,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h1 style={{ fontSize: '1.4rem', fontWeight: 700, margin: '0 0 4px', color: 'var(--og-color-text-primary)' }}>
              Đơn bán #{order.orderId} (SL-10)
            </h1>
            <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
              Người mua: <strong>{order.buyerName}</strong>
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <Badge variant={orderStatusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge>

          </div>
        </div>
        {order.status !== 'CANCELLED' && (
          <div style={{ display: 'flex', justifyContent: 'space-between', position: 'relative', marginTop: 20 }}>
            {timelineSteps.map((step, idx) => (
              <div key={step.key} style={{ textAlign: 'center', flex: 1, position: 'relative' }}>
                <div style={{
                  width: 30,
                  height: 30,
                  borderRadius: '50%',
                  background: step.done ? 'var(--og-color-primary)' : 'var(--og-color-border)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 6px',
                  fontWeight: 700,
                  fontSize: 13,
                }}>
                  {step.done ? '✓' : idx + 1}
                </div>
                <div style={{ fontSize: '0.78rem', fontWeight: step.done ? 600 : 400, color: step.done ? 'var(--og-color-text-primary)' : 'var(--og-color-text-secondary)' }}>
                  {step.label}
                </div>
                {step.time && (
                  <div style={{ fontSize: '0.68rem', color: 'var(--og-color-text-tertiary)', marginTop: 2 }}>
                    {formatDate(step.time)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 20 }}>
        {/* Left Column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Product details */}
          <div style={{ background: 'var(--og-color-surface)', border: '1px solid var(--og-color-border)', borderRadius: 12, padding: 20 }}>
            <h3 style={{ margin: '0 0 16px', fontSize: '1rem', fontWeight: 600, color: 'var(--og-color-text-primary)' }}>
              Món đồ được đặt mua
            </h3>
            <div style={{ display: 'flex', gap: 16 }}>
              {order.productThumbnail ? (
                <img
                  src={order.productThumbnail}
                  alt={order.productTitle}
                  style={{ width: 84, height: 84, borderRadius: 8, objectFit: 'cover', border: '1px solid var(--og-color-border)' }}
                />
              ) : (
                <div style={{ width: 84, height: 84, borderRadius: 8, background: '#f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32 }}>
                  📦
                </div>
              )}
              <div style={{ flex: 1 }}>
                <h4 style={{ margin: '0 0 6px', fontSize: '1.05rem', color: 'var(--og-color-text-primary)' }}>
                  {order.productTitle}
                </h4>
                {order.productId && <ChatLink className="og-button og-button--outline" to={`/messages?productId=${order.productId}&orderId=${order.orderId}`}>Trao đổi về đơn hàng</ChatLink>}
                <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)', marginBottom: 8, marginTop: 8 }}>
                  Số lượng: x{order.quantity}
                </div>
                <div style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--og-color-primary)' }}>
                  {formatVnd(order.unitPrice)}
                </div>
              </div>
            </div>
          </div>

          {/* Recipient Address */}
          <div style={{ background: 'var(--og-color-surface)', border: '1px solid var(--og-color-border)', borderRadius: 12, padding: 20 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '1rem', fontWeight: 600, color: 'var(--og-color-text-primary)' }}>
              Thông tin người nhận & Địa chỉ giao hàng
            </h3>
            <div style={{ fontSize: '0.9rem', lineHeight: 1.6 }}>
              <div><strong>{order.shippingRecipientName}</strong> ({order.shippingPhoneNumber})</div>
              <div style={{ color: 'var(--og-color-text-secondary)' }}>{order.fullShippingAddress}</div>
            </div>
          </div>

          {/* GHN Fulfillment Section */}
          <div style={{ background: 'var(--og-color-surface)', border: '1px solid var(--og-color-border)', borderRadius: 12, padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--og-color-text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>🚚</span> Vận chuyển Giao Hàng Nhanh (GHN)
              </h3>
              {loadingTracking && <span style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)' }}>Đang cập nhật...</span>}
            </div>

            {hasTracking ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.9rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: 'var(--og-color-surface-subtle, #f8fafc)', borderRadius: 8 }}>
                  <div>
                    <span style={{ color: 'var(--og-color-text-secondary)', marginRight: 8 }}>Mã vận đơn:</span>
                    <strong style={{ fontSize: '1.05rem', color: 'var(--og-color-primary)' }}>{tracking?.trackingNumber}</strong>
                  </div>
                  {ghnStatusInfo && (
                    <span
                      data-testid="outbound-ghn-status-badge"
                      title={ghnStatusInfo.rawDiagnosticStatus ? `GHN raw: ${ghnStatusInfo.rawDiagnosticStatus}` : undefined}
                      style={{
                        background: ghnStatusInfo.bg,
                        color: ghnStatusInfo.color,
                        padding: '4px 12px',
                        borderRadius: 12,
                        fontWeight: 600,
                        fontSize: '0.82rem',
                      }}
                    >
                      {ghnStatusInfo.label}
                    </span>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: '0.85rem' }}>
                  <div>
                    <span style={{ color: 'var(--og-color-text-secondary)' }}>Đơn vị vận chuyển: </span>
                    <strong>{tracking?.carrier || 'GHN'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--og-color-text-secondary)' }}>Cước vận chuyển: </span>
                    <strong>{formatVnd(tracking?.shippingFee || order.shippingFee)}</strong>
                  </div>
                  <div style={{ gridColumn: 'span 2' }}>
                    <span style={{ color: 'var(--og-color-text-secondary)' }}>Dự kiến giao hàng: </span>
                    <strong>{formatDate(tracking?.expectedDeliveryAt)}</strong>
                  </div>
                </div>

                <div style={{ marginTop: 10, display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="og-button og-button--primary"
                    style={{ padding: '8px 16px', fontSize: '0.88rem', fontWeight: 600 }}
                    disabled={printingWaybill}
                    onClick={handlePrintWaybill}
                  >
                    {printingWaybill ? 'Đang tạo link in...' : '🖨️ In Phiếu Giao Hàng A5 (GHN)'}
                  </button>
                  <button
                    type="button"
                    className="og-button og-button--secondary"
                    style={{ padding: '8px 14px', fontSize: '0.88rem' }}
                    onClick={loadTracking}
                  >
                    Tra cứu lại
                  </button>
                </div>
              </div>
            ) : order.status === 'SELLER_CONFIRMED' ? (
              <div>
                <p style={{ margin: '0 0 14px', fontSize: '0.88rem', color: 'var(--og-color-text-secondary)', lineHeight: 1.5 }}>
                  Đơn hàng đã được xác nhận. Hãy đóng gói hàng và tạo vận đơn GHN để shipper tới lấy hàng theo địa chỉ kho của bạn.
                </p>
                <button
                  type="button"
                  className="og-button og-button--primary"
                  style={{ padding: '10px 18px', fontWeight: 600 }}
                  onClick={() => {
                    setShipmentError(null);
                    setShowShipModal(true);
                  }}
                >
                  📦 Tạo vận đơn GHN
                </button>
              </div>
            ) : (
              <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
                Chưa có thông tin vận đơn GHN cho đơn hàng này. Vận đơn sẽ được tạo sau khi người bán xác nhận đơn.
              </div>
            )}
          </div>

          {/* Return Shipment Info Card (GHN - Return Leg) */}
          <ReturnShipmentCard
            dispute={dispute}
            buyerSenderName={order.shippingRecipientName}
            buyerSenderAddress={order.fullShippingAddress}
          />
        </div>

        {/* Right Column: Seller Proceeds & Action */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ background: 'var(--og-color-surface)', border: '1px solid var(--og-color-border)', borderRadius: 12, padding: 20 }}>
            <h3 style={{ margin: '0 0 16px', fontSize: '1rem', fontWeight: 600, color: 'var(--og-color-text-primary)' }}>
              Doanh thu của Người bán
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.88rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--og-color-text-secondary)' }}>Giá bán sản phẩm:</span>
                <span>{formatVnd(order.subtotal)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--og-color-text-secondary)' }}>Phí sàn người bán:</span>
                <span style={{ color: '#dc2626' }}>-{formatVnd(order.sellerSystemFee)}</span>
              </div>

              <div style={{
                borderTop: '1px dashed var(--og-color-border)',
                paddingTop: 12,
                marginTop: 6,
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '1.05rem',
              }}>
                <strong style={{ color: 'var(--og-color-text-primary)' }}>Thực nhận sau khi hoàn tất:</strong>
                <strong style={{ color: '#16a34a', fontSize: '1.2rem' }}>
                  {formatVnd(order.sellerProceeds)}
                </strong>
              </div>
            </div>

            <div style={{
              background: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderRadius: 8,
              padding: 12,
              marginTop: 16,
              fontSize: '0.82rem',
              color: '#166534',
              lineHeight: 1.5,
            }}>
              <strong>Tiền đã giữ trong Escrow:</strong> Tiền được bảo vệ bởi sàn và sẽ giải ngân vào ví người bán sau khi đơn hàng hoàn tất.
            </div>

            {/* Action buttons based on status */}
            <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {order.status === 'PAID_HELD' && (
                <button
                  type="button"
                  className="og-button og-button--primary"
                  style={{ width: '100%', padding: '12px 16px', fontWeight: 700, fontSize: '0.95rem' }}
                  disabled={confirming}
                  onClick={() => setShowConfirmDialog(true)}
                >
                  {confirming ? 'Đang xác nhận...' : 'Xác nhận Đơn hàng'}
                </button>
              )}

              {order.status === 'PAID_HELD' && (
                <button
                  type="button"
                  className="og-button og-button--secondary"
                  style={{ width: '100%', padding: '10px 16px', fontWeight: 600, color: 'var(--og-color-danger, #dc2626)' }}
                  disabled={rejecting || confirming}
                  onClick={() => setShowRejectDialog(true)}
                >
                  Từ chối nhận đơn
                </button>
              )}

              {order.status === 'PAID_HELD' && order.sellerAcceptDueAt && (
                <p data-testid="seller-accept-due" style={{ margin: 0, fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>
                  Hạn tiếp nhận: {formatDate(order.sellerAcceptDueAt)}. Quá hạn, đơn tự hủy và Người mua được hoàn tiền.
                </p>
              )}

              {order.status === 'SELLER_CONFIRMED' && (
                <button
                  type="button"
                  className="og-button og-button--primary"
                  style={{ width: '100%', padding: '12px 16px', fontWeight: 700, fontSize: '0.95rem', background: '#2563eb', borderColor: '#2563eb' }}
                  disabled={shipping}
                  onClick={handleShipOrder}
                >
                  {shipping ? 'Đang tạo vận đơn GHN...' : 'Bàn giao cho GHN (Tạo vận đơn)'}
                </button>
              )}

              {order.status === 'SELLER_CONFIRMED' && (
                <button
                  type="button"
                  data-testid="seller-cancel-accepted"
                  className="og-button og-button--secondary"
                  style={{ width: '100%', padding: '10px 16px', fontWeight: 600, color: 'var(--og-color-danger, #dc2626)' }}
                  disabled={rejecting || shipping}
                  onClick={() => setShowRejectDialog(true)}
                >
                  Hủy đơn
                </button>
              )}

              {order.status === 'CANCELLED' && order.stockAwaitingInspection && (
                <>
                  <p data-testid="stock-awaiting-inspection" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--og-color-text-secondary)' }}>
                    Hàng đã được hoàn về. Hãy kiểm tra tình trạng sản phẩm trước khi mở bán lại.
                  </p>
                  <button
                    type="button"
                    className="og-button og-button--primary"
                    style={{ width: '100%', padding: '10px 16px', fontWeight: 600 }}
                    disabled={reopening}
                    onClick={handleReopenStock}
                  >
                    {reopening ? 'Đang mở bán lại...' : 'Đã kiểm tra, mở bán lại'}
                  </button>
                </>
              )}

              {order.status === 'SHIPPED' && (
                <>
                  <button
                    type="button"
                    className="og-button og-button--outline"
                    style={{ width: '100%', padding: '10px 16px', fontWeight: 600 }}
                    disabled={printing}
                    onClick={handlePrintWaybill}
                  >
                    {printing ? 'Đang mở phiếu in...' : 'In phiếu gửi hàng (A5)'}
                  </button>

                  {isSimulationAllowed && (
                    <button
                      type="button"
                      style={{
                        width: '100%',
                        padding: '10px 16px',
                        background: '#fef3c7',
                        border: '1px dashed #d97706',
                        color: '#92400e',
                        borderRadius: 8,
                        fontWeight: 700,
                        fontSize: '0.88rem',
                        cursor: 'pointer',
                      }}
                      disabled={delivering}
                      onClick={handleDeliverOrder}
                    >
                      {delivering ? 'Đang mô phỏng giao hàng...' : '[Test] Mô phỏng GHN giao hàng (DELIVERED)'}
                    </button>
                  )}
                </>
              )}

              {order.status === 'DELIVERED' && (
                <>
                  <div style={{
                    background: '#fef9c3',
                    border: '1px solid #fde047',
                    borderRadius: 8,
                    padding: 12,
                    fontSize: '0.85rem',
                    color: '#854d0e',
                    lineHeight: 1.5,
                  }}>
                    <strong>Đã giao hàng thành công!</strong> Đang chờ người mua xác nhận hoặc hệ thống sẽ tự động hoàn tất sau thời gian đồng kiểm.
                  </div>
                  <Uc83SellerReturnPanel
                    orderId={order.orderId}
                    orderStatus={order.status}
                    onUpdated={loadOrder}
                  />
                </>
              )}

              {order.status === 'DISPUTED' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {dispute?.status === 'RETURN_APPROVED' ? (
                    <div style={{
                      background: '#eff6ff',
                      border: '1px solid #93c5fd',
                      borderRadius: 8,
                      padding: 14,
                      fontSize: '0.85rem',
                      color: '#1e3a8a',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      lineHeight: 1.5,
                    }}>
                      <div>
                        <strong>⚖️ KTV đã chấp thuận cho Người mua trả hàng (RETURN_APPROVED):</strong>
                        {dispute.verdictNotes && (
                          <div style={{ marginTop: 4 }}>
                            Ghi chú phán quyết của KTV: <em>"{dispute.verdictNotes}"</em>
                          </div>
                        )}
                      </div>

                      <div style={{
                        background: '#fff',
                        border: '1px solid #bfdbfe',
                        borderRadius: 8,
                        padding: 10,
                        color: '#0f172a',
                      }}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>
                          🔄 Vận đơn Hoàn trả (GHN — Chiều về)
                        </div>
                        {dispute.returnTrackingCode ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <div>Đơn vị vận chuyển: <strong>{dispute.returnCarrier || 'GHN'}</strong></div>
                            <div>Mã vận đơn hoàn trả: <strong style={{ color: '#2563eb' }}>{dispute.returnTrackingCode}</strong></div>
                            <div>
                              Trạng thái:{' '}
                              <strong style={{ color: getReturnShipmentStatusMeta(dispute.returnShipmentStatus).color }}>
                                {getReturnShipmentStatusMeta(dispute.returnShipmentStatus).label}
                              </strong>
                            </div>
                          </div>
                        ) : (
                          <div style={{ color: '#64748b' }}>
                            Đang chờ Người mua khởi tạo mã vận đơn hoàn trả...
                          </div>
                        )}
                      </div>

                      {dispute.returnShipmentStatus === 'RETURN_DELIVERED' && (
                        <button
                          type="button"
                          disabled={confirmingReturn}
                          onClick={async () => {
                            if (!window.confirm(`Xác nhận đã kiểm tra hàng hoàn trả của đơn #${order.orderId} và đồng ý hoàn tiền cho Người mua?`)) {
                              return;
                            }
                            setConfirmingReturn(true);
                            try {
                              await disputeApi.confirmReturnReceived(order.orderId);
                              loadOrder();
                            } catch (err) {
                              alert(err instanceof Error ? err.message : 'Không thể xác nhận hoàn tiền.');
                            } finally {
                              setConfirmingReturn(false);
                            }
                          }}
                          style={{
                            width: '100%',
                            padding: '10px 16px',
                            background: '#16a34a',
                            border: 'none',
                            color: '#fff',
                            borderRadius: 8,
                            fontWeight: 700,
                            cursor: confirmingReturn ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {confirmingReturn
                            ? 'Đang xử lý hoàn tiền...'
                            : '✅ Kiểm tra hàng trả & Xác nhận hoàn tiền cho Người mua'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <div style={{
                        background: '#fef3c7',
                        border: '1px solid #fde68a',
                        borderRadius: 8,
                        padding: 12,
                        fontSize: '0.85rem',
                        color: '#b45309',
                        lineHeight: 1.5,
                      }}>
                        <strong>Đơn hàng đang có tranh chấp (UC62/UC63):</strong> Người mua đã gửi yêu cầu khiếu nại. Bạn cần gửi phản hồi giải trình và ảnh kiện hàng để bảo vệ quyền lợi.
                        {dispute?.sellerResponse && (
                          <div style={{ marginTop: 6, padding: 8, background: '#fff', borderRadius: 6, color: '#334155' }}>
                            <strong>Giải trình đã gửi:</strong> "{dispute.sellerResponse}"
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        style={{
                          width: '100%',
                          padding: '10px 16px',
                          background: '#ea580c',
                          border: 'none',
                          color: '#fff',
                          borderRadius: 8,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                        onClick={() => setShowDisputeResponseModal(true)}
                      >
                        {dispute?.sellerResponse ? 'Cập nhật giải trình & Bằng chứng (UC63)' : 'Gửi phản hồi giải trình & Bằng chứng (UC63)'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {order.status === 'REFUNDED' && (
                <div style={{
                  background: '#fee2e2',
                  border: '1px solid #fecaca',
                  borderRadius: 8,
                  padding: 12,
                  fontSize: '0.85rem',
                  color: '#b91c1c',
                  lineHeight: 1.5,
                }}>
                  <strong>Đã hoàn tiền cho người mua (UC83):</strong> Đơn hàng đã kết thúc với phán quyết hoàn tiền hàng cho người mua.
                </div>
              )}

              {order.status === 'COMPLETED' && (
                <div style={{
                  background: '#dcfce7',
                  border: '1px solid #86efac',
                  borderRadius: 8,
                  padding: 12,
                  fontSize: '0.85rem',
                  color: '#166534',
                  lineHeight: 1.5,
                  marginBottom: 10,
                }}>
                  <strong>Đơn hàng đã hoàn tất!</strong> Tiền bán hàng đã được giải ngân thành công.
                </div>
              )}

              {Boolean(reviews?.buyerReview || reviews?.sellerReview || order.deliveredAt != null || tracking?.status === 'DELIVERED' || ['DELIVERED', 'COMPLETED'].includes(order.status)) && (
                <div
                  id="order-reviews"
                  data-testid="order-reviews-section"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    marginTop: 8,
                    padding: location.hash === '#order-reviews' ? 8 : 0,
                    borderRadius: 10,
                    border: location.hash === '#order-reviews' ? '2px solid var(--og-color-primary)' : undefined,
                  }}
                >
                  {reviews?.sellerReview ? (
                    <div style={{
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: 8,
                      padding: '10px 12px',
                      fontSize: '0.84rem',
                      color: '#334155',
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <div><strong>Đánh giá của bạn cho Người mua:</strong> {'★'.repeat(reviews.sellerReview.rating)}{'☆'.repeat(5 - reviews.sellerReview.rating)} ({reviews.sellerReview.rating}/5 sao)</div>
                        <button
                          type="button"
                          onClick={() => setShowReviewModal(true)}
                          style={{
                            padding: '4px 10px',
                            borderRadius: 6,
                            border: '1px solid #cbd5e1',
                            background: '#fff',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Sửa đánh giá
                        </button>
                      </div>
                      {reviews.sellerReview.comment && (
                        <div style={{ marginTop: 4, color: '#64748b', fontStyle: 'italic' }}>
                          "{reviews.sellerReview.comment}"
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="og-button og-button--primary"
                      style={{
                        width: '100%',
                        padding: '10px 16px',
                        fontWeight: 600,
                        fontSize: '0.9rem',
                      }}
                      onClick={() => setShowReviewModal(true)}
                    >
                      ⭐ Đánh giá Người mua (+500 xu thưởng)
                    </button>
                  )}
                  {reviews?.buyerReview && (
                    <div style={{
                      background: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: 8,
                      padding: '10px 12px',
                      fontSize: '0.84rem',
                      color: '#92400e',
                    }}>
                      <div><strong>Đánh giá của Người mua dành cho bạn:</strong> {'★'.repeat(reviews.buyerReview.rating)}{'☆'.repeat(5 - reviews.buyerReview.rating)} ({reviews.buyerReview.rating}/5 sao)</div>
                      {reviews.buyerReview.comment && (
                        <div style={{ marginTop: 4, fontStyle: 'italic' }}>
                          "{reviews.buyerReview.comment}"
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modal Tạo Vận Đơn GHN */}
      {showShipModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 16,
        }}>
          <div style={{
            background: 'var(--og-color-surface)',
            borderRadius: 12,
            padding: 24,
            maxWidth: 520,
            width: '100%',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)',
            maxHeight: '90vh',
            overflowY: 'auto',
          }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '1.2rem', color: 'var(--og-color-text-primary)' }}>
              Tạo vận đơn Giao Hàng Nhanh (GHN)
            </h3>
            <p style={{ color: 'var(--og-color-text-secondary)', fontSize: '0.88rem', margin: '0 0 16px' }}>
              Xác nhận thông số đóng gói để gửi yêu cầu lấy hàng tới Giao Hàng Nhanh.
            </p>

            {shipmentError && (
              <div style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                padding: '10px 14px',
                borderRadius: 8,
                fontSize: '0.85rem',
                marginBottom: 16,
              }}>
                {shipmentError}
              </div>
            )}

            <form onSubmit={handleCreateShipment}>
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                  Khối lượng kiện hàng (gram) *
                </label>
                <input
                  type="number"
                  min="50"
                  max="50000"
                  required
                  value={weight}
                  onChange={(e) => setWeight(Number(e.target.value))}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--og-color-border)',
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 14 }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: 4 }}>
                    Dài (cm) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    required
                    value={length}
                    onChange={(e) => setLength(Number(e.target.value))}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--og-color-border)',
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: 4 }}>
                    Rộng (cm) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    required
                    value={width}
                    onChange={(e) => setWidth(Number(e.target.value))}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--og-color-border)',
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: 4 }}>
                    Cao (cm) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    required
                    value={height}
                    onChange={(e) => setHeight(Number(e.target.value))}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--og-color-border)',
                    }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                  Ghi chú cho shipper
                </label>
                <input
                  type="text"
                  value={shipmentNote}
                  onChange={(e) => setShipmentNote(e.target.value)}
                  placeholder="Ví dụ: Cho xem hàng không cho thử..."
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--og-color-border)',
                  }}
                />
              </div>

              <div style={{
                background: 'var(--og-color-surface-subtle, #f8fafc)',
                padding: '12px 14px',
                borderRadius: 8,
                fontSize: '0.82rem',
                color: 'var(--og-color-text-secondary)',
                marginBottom: 20,
              }}>
                <div><strong>Người nhận:</strong> {order.shippingRecipientName} ({order.shippingPhoneNumber})</div>
                <div style={{ marginTop: 2 }}><strong>Địa chỉ:</strong> {order.fullShippingAddress}</div>
              </div>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="og-button og-button--secondary"
                  disabled={creatingShipment}
                  onClick={() => setShowShipModal(false)}
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  className="og-button og-button--primary"
                  disabled={creatingShipment}
                >
                  {creatingShipment ? 'Đang tạo vận đơn...' : 'Xác nhận tạo vận đơn GHN'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Seller Dispute Response Modal (UC63) */}
      {showDisputeResponseModal && (
        <SellerDisputeResponseModal
          isOpen={showDisputeResponseModal}
          orderId={order.orderId}
          productTitle={order.productTitle}
          onClose={() => setShowDisputeResponseModal(false)}
          onSuccess={() => loadOrder()}
        />
      )}

      {/* Seller Review Modal (UC61) */}
      {showReviewModal && (
        <OrderReviewModal
          isOpen={showReviewModal}
          orderId={order.orderId}
          partnerName={order.buyerName}
          isBuyer={false}
          existingReview={reviews?.sellerReview}
          onClose={() => setShowReviewModal(false)}
          onSuccess={() => loadOrder()}
        />
      )}
    </div>
  );
};
