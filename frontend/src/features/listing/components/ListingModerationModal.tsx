import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Button, Modal } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';
import { formatVnd } from '../../../shared/utils/currency';
import './seller-listings.css';
import { CONDITION_LABELS } from '../../marketplace/types';
import { LISTING_STATUS_LABELS, LISTING_STATUS_VARIANTS, SellerProductSummary } from '../types';

export interface ListingModerationModalProps {
  product: SellerProductSummary;
  isActionLoading?: boolean;
  onClose: () => void;
  onEdit: (productId: number) => void;
  onViewLive: (productId: number) => void;
  onPayFee?: (productId: number) => void;
  onSubmitForReview?: (productId: number) => Promise<void>;
  onPublish?: (productId: number) => Promise<void>;
}

function formatReviewedAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function splitFeedbackLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-•*]\s+/, ''))
    .filter((line) => line.length > 0);
}

const NOTES: Record<string, string> = {
  REJECTED: 'Sửa theo góp ý dưới đây rồi gửi duyệt lại. Phí đã trả trước đó vẫn được giữ.',
  APPROVED_AWAITING_FEE: 'Tin đã được duyệt. Trả phí đăng là tin lên chợ ngay.',
  PENDING: 'Kỹ thuật viên đang xem ảnh và video. Bạn sẽ nhận thông báo khi có kết quả.',
  ACTIVE: 'Tin đang hiện trên chợ.',
  SOLD: 'Món này đã bán xong.',
  RESERVED: 'Món này đang được giữ cho một đơn hàng.',
  DRAFT: 'Cần ít nhất 1 ảnh và 1 video trước khi gửi duyệt.',
  HIDDEN: 'Người mua không thấy tin này cho tới khi bạn đăng lại.',
};

export const ListingModerationModal: React.FC<ListingModerationModalProps> = ({
  product,
  isActionLoading = false,
  onClose,
  onEdit,
  onViewLive,
  onPayFee,
  onSubmitForReview,
  onPublish,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [product.thumbnailUrl]);

  const statusVariant = LISTING_STATUS_VARIANTS[product.status] || 'neutral';
  const statusLabel = LISTING_STATUS_LABELS[product.status] || product.status;
  const conditionLabel = CONDITION_LABELS[product.condition] || product.condition;
  const reviewedLabel = formatReviewedAt(product.reviewedAt);
  const trimmedReason = product.rejectionReason?.trim() ?? '';
  const feedbackLines = trimmedReason ? splitFeedbackLines(trimmedReason) : [];

  const footer = <>
    <Button variant="ghost" onClick={onClose} disabled={isActionLoading}>Đóng</Button>
    {(product.status === 'REJECTED' || product.status === 'DRAFT' || product.status === 'HIDDEN') && (
      <Button variant={product.status === 'REJECTED' ? 'primary' : 'outline'} onClick={() => onEdit(product.productId)} disabled={isActionLoading}>Sửa tin đăng</Button>
    )}
    {product.status === 'APPROVED_AWAITING_FEE' && onPayFee && <Button variant="gold" onClick={() => { onClose(); onPayFee(product.productId); }}>Trả phí</Button>}
    {product.status === 'ACTIVE' && <Button onClick={() => onViewLive(product.productId)}>Xem trên chợ</Button>}
    {product.status === 'DRAFT' && onSubmitForReview && <Button isLoading={isActionLoading} onClick={() => { void onSubmitForReview(product.productId).then(() => onClose()); }}>Gửi duyệt</Button>}
    {product.status === 'HIDDEN' && onPublish && <Button isLoading={isActionLoading} onClick={() => { void onPublish(product.productId).then(() => onClose()); }}>Đăng lại</Button>}
  </>;

  return createPortal(
    <Modal title="Kết quả duyệt tin" closeLabel="Đóng cửa sổ" busy={isActionLoading} onClose={onClose} footer={footer}>
      <div className="og-return">
        <div className="og-listing-summary">
          <div className="og-listing-row__photo">
            {product.thumbnailUrl && !imgFailed ? <img src={product.thumbnailUrl} alt="" onError={() => setImgFailed(true)} /> : <Icon name="image" size={20} />}
          </div>
          <div className="og-listing-row__text">
            <Badge variant={statusVariant}>{statusLabel}</Badge>
            <strong className="og-title-item">{product.title}</strong>
            <p>{formatVnd(product.listedPrice)}, {conditionLabel}</p>
          </div>
        </div>
        {NOTES[product.status] && <p className="og-muted">{NOTES[product.status]}</p>}
        {product.status === 'REJECTED' && (
          feedbackLines.length > 1
            ? <div className="og-notice og-notice--danger"><Icon name="alert" size={18} /><ul>{feedbackLines.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>
            : <div className="og-notice og-notice--danger"><Icon name="alert" size={18} /><p>{trimmedReason || 'Chưa có lý do cụ thể. Xem lại thông tin, ảnh và video rồi gửi lại.'}</p></div>
        )}
        {reviewedLabel && <p className="og-muted">Duyệt lúc {reviewedLabel}</p>}
      </div>
    </Modal>,
    document.body
  );
};
