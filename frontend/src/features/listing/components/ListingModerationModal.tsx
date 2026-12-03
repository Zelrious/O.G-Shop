import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Button } from '../../../shared/components';
import { Icon, type IconName } from '../../../shared/components/Icon/Icon';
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

const STATUS_ICON_MAP: Record<string, IconName> = {
  ACTIVE: 'check',
  SOLD: 'check',
  RESERVED: 'clock',
  PENDING: 'clock',
  APPROVED_AWAITING_FEE: 'credit',
  REJECTED: 'alert',
  HIDDEN: 'eyeOff',
  DRAFT: 'file',
};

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
  const dialogRef = useRef<HTMLDivElement>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [product.thumbnailUrl]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isActionLoading) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus();
    };
  }, [isActionLoading, onClose]);

  const statusVariant = LISTING_STATUS_VARIANTS[product.status] || 'neutral';
  const statusLabel = LISTING_STATUS_LABELS[product.status] || product.status;
  const statusIcon = STATUS_ICON_MAP[product.status] || 'info';
  const conditionLabel = CONDITION_LABELS[product.condition] || product.condition;
  const reviewedLabel = formatReviewedAt(product.reviewedAt);
  const formattedPrice = new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(product.listedPrice);

  const trimmedReason = product.rejectionReason?.trim() ?? '';
  const feedbackLines = trimmedReason ? splitFeedbackLines(trimmedReason) : [];

  return createPortal(
    <div
      className="og-seller-modal-backdrop"
      onClick={() => {
        if (!isActionLoading) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="og-seller-review-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="seller-review-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <header className="og-seller-review-modal__head">
          <div className="og-seller-review-modal__head-text">
            <h2 id="seller-review-modal-title" className="og-seller-review-modal__title">
              Kết quả xét duyệt tin đăng
            </h2>
            <span className="og-seller-review-modal__meta">
              Mã tin #{product.productId}
              {reviewedLabel ? ` · Xét duyệt lúc ${reviewedLabel}` : ''}
            </span>
          </div>
          <button
            type="button"
            className="og-seller-review-modal__close"
            aria-label="Đóng cửa sổ kết quả xét duyệt"
            disabled={isActionLoading}
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="og-seller-review-modal__body">
          {/* Product Summary */}
          <div className="og-seller-review-modal__product">
            <div className="og-seller-review-modal__thumb">
              {product.thumbnailUrl && !imgFailed ? (
                <img
                  src={product.thumbnailUrl}
                  alt={product.title}
                  onError={() => setImgFailed(true)}
                />
              ) : (
                <Icon name="package" size={20} />
              )}
            </div>
            <div className="og-seller-review-modal__product-info">
              <div className="og-seller-review-modal__product-title">{product.title}</div>
              <div className="og-seller-review-modal__product-sub">
                <strong className="og-seller-review-modal__price">{formattedPrice}</strong>
                <span className="og-seller-review-modal__cond">· {conditionLabel}</span>
              </div>
            </div>
            <Badge variant={statusVariant} className="og-seller-status-badge">
              <Icon name={statusIcon} size={13} />
              <span>{statusLabel}</span>
            </Badge>
          </div>

          {/* Moderation Details */}
          {product.status === 'REJECTED' && (
            <>
              <section className="og-seller-review-box og-seller-review-box--danger">
                <div className="og-seller-review-box__head">
                  <Icon name="alert" size={16} />
                  <span>Phản hồi kiểm duyệt từ KTV</span>
                </div>
                {feedbackLines.length > 1 ? (
                  <ul className="og-seller-review-list">
                    {feedbackLines.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                ) : trimmedReason ? (
                  <p className="og-seller-review-box__reason">{trimmedReason}</p>
                ) : (
                  <p className="og-seller-review-box__empty">
                    Hiện chưa có chi tiết lý do từ chối từ KTV. Bạn có thể mở trang chỉnh sửa để rà soát lại thông tin và video cận cảnh trước khi gửi duyệt lại.
                  </p>
                )}
              </section>

              <section className="og-seller-review-guide">
                <div className="og-seller-review-guide__title">
                  <Icon name="info" size={16} />
                  <span>Hướng dẫn xử lý tiếp theo</span>
                </div>
                <p className="og-seller-review-guide__text">
                  Nhấn <strong>Sửa tin đăng</strong> để cập nhật đúng nội dung, hình ảnh hoặc video cận cảnh theo phản hồi ở trên rồi gửi duyệt lại. Toàn bộ phí đăng tin đã đóng trước đó luôn được bảo toàn.
                </p>
              </section>
            </>
          )}

          {product.status === 'APPROVED_AWAITING_FEE' && (
            <section className="og-seller-review-box og-seller-review-box--warning">
              <div className="og-seller-review-box__head">
                <Icon name="check" size={16} />
                <span>Nội dung đã được phê duyệt</span>
              </div>
              <p className="og-seller-review-box__hint">
                Tin đăng đã vượt qua bước kiểm duyệt của KTV. Hoàn tất khoản phí đăng tin còn thiếu để hiển thị ngay trên chợ.
              </p>
            </section>
          )}

          {product.status === 'PENDING' && (
            <section className="og-seller-review-box og-seller-review-box--warning">
              <div className="og-seller-review-box__head">
                <Icon name="clock" size={16} />
                <span>Đang chờ KTV đối chiếu</span>
              </div>
              <p className="og-seller-review-box__hint">
                Tin đang trong hàng đợi kiểm duyệt nội dung và video cận cảnh. Hệ thống sẽ gửi thông báo ngay khi có kết quả.
              </p>
            </section>
          )}

          {(product.status === 'ACTIVE' || product.status === 'SOLD' || product.status === 'RESERVED') && (
            <section className="og-seller-review-box og-seller-review-box--success">
              <div className="og-seller-review-box__head">
                <Icon name="check" size={16} />
                <span>Tin đăng đã đạt kiểm duyệt</span>
              </div>
              <p className="og-seller-review-box__hint">
                {product.status === 'ACTIVE'
                  ? 'Tin hiện đang mở bán công khai trên chợ.'
                  : product.status === 'SOLD'
                    ? 'Sản phẩm đã hoàn tất giao dịch và được lưu trữ trong danh sách quản lý.'
                    : 'Sản phẩm hiện đang được giữ chỗ trong đơn hàng đang xử lý.'}
              </p>
            </section>
          )}

          {product.status === 'DRAFT' && (
            <section className="og-seller-review-box og-seller-review-box--neutral">
              <div className="og-seller-review-box__head">
                <Icon name="file" size={16} />
                <span>Bản nháp chưa gửi kiểm duyệt</span>
              </div>
              <p className="og-seller-review-box__hint">
                Hoàn thiện thông tin sản phẩm (tối thiểu 1 ảnh và 1 video cận cảnh) rồi gửi duyệt để mở bán.
              </p>
            </section>
          )}

          {product.status === 'HIDDEN' && (
            <section className="og-seller-review-box og-seller-review-box--neutral">
              <div className="og-seller-review-box__head">
                <Icon name="eyeOff" size={16} />
                <span>Tin đăng đang tạm ẩn</span>
              </div>
              <p className="og-seller-review-box__hint">
                Người mua hiện không nhìn thấy tin này trên chợ. Bạn có thể đăng lại ngay hoặc chỉnh sửa thông tin trước khi mở bán.
              </p>
            </section>
          )}
        </div>

        {/* Fixed Footer */}
        <footer className="og-seller-review-modal__foot">
          <Button variant="outline" size="md" onClick={onClose} disabled={isActionLoading}>
            Đóng
          </Button>

          <div className="og-seller-review-modal__foot-primary">
            {product.status === 'REJECTED' && (
              <Button variant="primary" size="md" onClick={() => onEdit(product.productId)}>
                <Icon name="pencil" size={16} />
                <span>Sửa tin đăng</span>
              </Button>
            )}

            {product.status === 'APPROVED_AWAITING_FEE' && onPayFee && (
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  onClose();
                  onPayFee(product.productId);
                }}
              >
                <Icon name="credit" size={16} />
                <span>Xem và trả phí</span>
              </Button>
            )}

            {product.status === 'ACTIVE' && (
              <Button variant="primary" size="md" onClick={() => onViewLive(product.productId)}>
                <Icon name="eye" size={16} />
                <span>Xem trên chợ</span>
              </Button>
            )}

            {product.status === 'DRAFT' && (
              <>
                <Button variant="secondary" size="md" onClick={() => onEdit(product.productId)}>
                  <Icon name="pencil" size={16} />
                  <span>Sửa tin đăng</span>
                </Button>
                {onSubmitForReview && (
                  <Button
                    variant="primary"
                    size="md"
                    isLoading={isActionLoading}
                    onClick={() => {
                      void onSubmitForReview(product.productId).then(() => onClose());
                    }}
                  >
                    <Icon name="send" size={16} />
                    <span>Gửi duyệt</span>
                  </Button>
                )}
              </>
            )}

            {product.status === 'HIDDEN' && (
              <>
                <Button variant="secondary" size="md" onClick={() => onEdit(product.productId)}>
                  <Icon name="pencil" size={16} />
                  <span>Sửa tin đăng</span>
                </Button>
                {onPublish && (
                  <Button
                    variant="primary"
                    size="md"
                    isLoading={isActionLoading}
                    onClick={() => {
                      void onPublish(product.productId).then(() => onClose());
                    }}
                  >
                    <Icon name="refresh" size={16} />
                    <span>Đăng lại</span>
                  </Button>
                )}
              </>
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
};
