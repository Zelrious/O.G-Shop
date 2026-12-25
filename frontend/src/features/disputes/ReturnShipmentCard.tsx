import React from 'react';
import type { DisputeDetail } from './types';
import { getReturnShipmentStatusMeta } from './returnShipmentMeta';

interface ReturnShipmentCardProps {
  dispute: DisputeDetail | null;
  buyerSenderName?: string | null;
  buyerSenderAddress?: string | null;
}

const formatDateTime = (isoStr?: string | null) => {
  if (!isoStr) return null;
  return new Date(isoStr).toLocaleString('vi-VN');
};

export const ReturnShipmentCard: React.FC<ReturnShipmentCardProps> = ({
  dispute,
  buyerSenderName,
  buyerSenderAddress,
}) => {
  if (!dispute || !dispute.returnTrackingCode) {
    return null;
  }

  const statusMeta = getReturnShipmentStatusMeta(dispute.returnShipmentStatus);
  const handedOverLabel = formatDateTime(dispute.returnHandedOverAt);
  const deliveredLabel = formatDateTime(dispute.returnDeliveredAt);

  return (
    <section data-testid="return-shipment-info-card" className="og-panel">
      <div className="og-panel__head">
        <h2 className="og-title-s">Kiện hàng trả</h2>
        <span className="og-badge" data-testid="return-shipment-status-badge" style={{ background: statusMeta.bg, color: statusMeta.color }}>{statusMeta.label}</span>
      </div>
      <dl className="og-facts">
        <div><dt>Mã vận đơn</dt><dd>{dispute.returnCarrier || 'GHN'} <strong>{dispute.returnTrackingCode}</strong></dd></div>
        <div><dt>Người gửi</dt><dd>{buyerSenderName || dispute.buyerName}{buyerSenderAddress && `, ${buyerSenderAddress}`}</dd></div>
        <div><dt>Người nhận</dt><dd>{[dispute.returnRecipientName || dispute.sellerName, dispute.returnRecipientPhone, dispute.returnRecipientAddress].filter(Boolean).join(', ')}</dd></div>
        {handedOverLabel && <div><dt>Đã giao cho GHN</dt><dd>{handedOverLabel}</dd></div>}
        {deliveredLabel && <div><dt>Đã tới người bán</dt><dd>{deliveredLabel}</dd></div>}
      </dl>
    </section>
  );
};
