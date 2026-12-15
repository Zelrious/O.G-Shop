import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Badge } from '../../../shared/components';
import { Icon, type IconName } from '../../../shared/components/Icon/Icon';
import { LISTING_STATUS_LABELS, LISTING_STATUS_VARIANTS, SellerProductSummary } from '../types';

export interface SellerListingItemProps {
  product: SellerProductSummary;
  onPublish: (productId: number) => Promise<void>;
  onHide: (productId: number) => void | Promise<void>;
  onSubmitForReview?: (productId: number) => Promise<void>;
  onPayFee?: (productId: number) => void;
  onOpenModeration?: (product: SellerProductSummary) => void;
  isActionLoading: boolean;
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

export const SellerListingItem: React.FC<SellerListingItemProps> = ({
  product,
  onPublish,
  onHide,
  onSubmitForReview,
  onPayFee,
  onOpenModeration,
  isActionLoading,
}) => {
  const navigate = useNavigate();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [menuPos, setMenuPos] = useState<CSSProperties>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgFailed(false);
  }, [product.thumbnailUrl]);

  useEffect(() => {
    if (!isMenuOpen) return;

    const place = () => {
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;
      const r = triggerEl.getBoundingClientRect();
      const menuWidth = 204;
      const estimatedHeight = menuRef.current?.offsetHeight || 180;
      const spaceBelow = window.innerHeight - r.bottom - 8;
      const spaceAbove = r.top - 8;
      const openDown = spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove;
      const clampedLeft = Math.max(8, Math.min(r.right - menuWidth, window.innerWidth - menuWidth - 8));
      const next: CSSProperties = openDown
        ? { top: r.bottom + 6, left: clampedLeft, width: menuWidth }
        : { bottom: window.innerHeight - r.top + 6, left: clampedLeft, width: menuWidth };
      setMenuPos((prev) =>
        prev.top === next.top && prev.bottom === next.bottom && prev.left === next.left ? prev : next
      );
    };

    place();

    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setIsMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScroll = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isMenuOpen]);

  const formattedPrice = new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(product.listedPrice);

  const statusVariant = LISTING_STATUS_VARIANTS[product.status] || 'neutral';
  const statusLabel = LISTING_STATUS_LABELS[product.status] || product.status;
  const statusIcon = STATUS_ICON_MAP[product.status] || 'info';

  const isLive = product.status === 'ACTIVE';
  const canEdit = ['DRAFT', 'ACTIVE', 'HIDDEN', 'REJECTED'].includes(product.status);
  const canPublish = product.status === 'HIDDEN';
  const canHide = product.status === 'ACTIVE';
  const canSubmit = ['DRAFT', 'HIDDEN', 'REJECTED'].includes(product.status);

  const categoriesList = (product.categories?.length ? product.categories : [product.category])
    .map((c) => c.categoryName)
    .join(' · ');

  const trimmedRejectionReason = product.rejectionReason?.trim() ?? '';

  const handleOpenCard = () => {
    if (isLive) {
      navigate(`/products/${product.productId}`);
      return;
    }
    onOpenModeration?.(product);
  };

  const handleOpenModeration = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsMenuOpen(false);
    onOpenModeration?.(product);
  };

  return (
    <article
      className={`og-seller-listing-item ${product.status === 'REJECTED' ? 'og-seller-listing-item--rejected' : ''}`}
      aria-labelledby={`product-title-${product.productId}`}
      onClick={handleOpenCard}
    >
      {/* Zone 1: Square Image with Fallback */}
      <div className="og-seller-listing-item__thumb-wrap">
        {product.thumbnailUrl && !imgFailed ? (
          <img
            src={product.thumbnailUrl}
            alt={product.title}
            className="og-seller-listing-item__thumb"
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="og-seller-listing-item__thumb-placeholder" aria-hidden="true">
            <Icon name="package" size={20} />
          </div>
        )}
      </div>

      {/* Zone 2: Structured Info Hierarchy (Status -> Title -> Metadata -> Compact Status Note) */}
      <div className="og-seller-listing-item__info">
        <div className="og-seller-listing-item__status-row">
          <Badge variant={statusVariant} className="og-seller-status-badge">
            <Icon name={statusIcon} size={13} />
            <span>{statusLabel}</span>
          </Badge>
          {product.requiresBuyerEkyc && (
            <span className="og-seller-ekyc-pill">
              <Icon name="shield" size={12} />
              <span>Yêu cầu eKYC</span>
            </span>
          )}
        </div>

        <h3 id={`product-title-${product.productId}`} className="og-seller-listing-item__title">
          <button
            type="button"
            className="og-seller-listing-item__title-btn"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenCard();
            }}
          >
            {product.title}
          </button>
        </h3>

        <div className="og-seller-listing-item__meta">
          <span className="og-seller-listing-item__category">{categoriesList}</span>
          {product.location && (
            <span className="og-seller-listing-item__location">· {product.location}</span>
          )}
          {(product.quantityTotal ?? 1) > 1 && (
            <span className="og-seller-listing-item__location">
              · Đã bán {product.quantitySold ?? 0}/{product.quantityTotal}
            </span>
          )}
        </div>

        {product.status === 'PENDING' && (
          <div className="og-seller-listing-item__inline-note og-seller-listing-item__inline-note--pending">
            <Icon name="clock" size={14} />
            <span>Tin đang được KTV kiểm duyệt nội dung và video cận cảnh.</span>
          </div>
        )}

        {product.status === 'APPROVED_AWAITING_FEE' && (
          <div className="og-seller-listing-item__inline-note og-seller-listing-item__inline-note--pending">
            <Icon name="credit" size={14} />
            <span>Nội dung đã đạt duyệt · Cần thanh toán phí đăng tin để mở bán.</span>
          </div>
        )}

        {product.status === 'REJECTED' && (
          <div className="og-seller-reject-summary">
            <p className="og-seller-reject-summary__text">
              <span className="og-seller-reject-summary__label">Lý do từ chối: </span>
              {trimmedRejectionReason ? (
                trimmedRejectionReason
              ) : (
                <span className="og-seller-reject-summary__empty">chưa có chi tiết lý do từ KTV</span>
              )}
            </p>
            <button
              type="button"
              className="og-seller-reject-summary__link"
              onClick={handleOpenModeration}
            >
              Xem chi tiết
            </button>
          </div>
        )}
      </div>

      {/* Zone 3: Prominent Price & Action Menu */}
      <div
        className="og-seller-listing-item__right"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="og-seller-listing-item__price">{formattedPrice}</div>

        <div className="og-seller-listing-item__actions">
          {product.status === 'APPROVED_AWAITING_FEE' && onPayFee && (
            <button
              type="button"
              className="og-button og-button--primary og-button--sm"
              onClick={() => onPayFee(product.productId)}
              disabled={isActionLoading}
            >
              Trả phí
            </button>
          )}

          <button
            ref={triggerRef}
            type="button"
            className="og-seller-kebab-btn"
            onClick={() => setIsMenuOpen((prev) => !prev)}
            aria-label={`Thao tác cho ${product.title}`}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            disabled={isActionLoading}
            title="Thao tác"
          >
            <Icon name="moreHorizontal" size={18} />
          </button>
        </div>

        {isMenuOpen &&
          createPortal(
            <div
              ref={menuRef}
              className="og-seller-dropdown-menu"
              style={menuPos}
              role="menu"
              aria-label={`Menu thao tác cho ${product.title}`}
              onClick={(e) => e.stopPropagation()}
            >
              {isLive && (
                <button
                  type="button"
                  className="og-seller-dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setIsMenuOpen(false);
                    navigate(`/products/${product.productId}`);
                  }}
                >
                  <Icon name="eye" size={16} />
                  <span>Xem tin đăng</span>
                </button>
              )}

              <button
                type="button"
                className="og-seller-dropdown-item"
                role="menuitem"
                onClick={handleOpenModeration}
              >
                <Icon name="info" size={16} />
                <span>{product.status === 'REJECTED' ? 'Xem lý do từ chối' : 'Kết quả kiểm duyệt'}</span>
              </button>

              {product.status === 'APPROVED_AWAITING_FEE' && onPayFee && (
                <button
                  type="button"
                  className="og-seller-dropdown-item"
                  role="menuitem"
                  disabled={isActionLoading}
                  onClick={() => {
                    setIsMenuOpen(false);
                    onPayFee(product.productId);
                  }}
                >
                  <Icon name="credit" size={16} />
                  <span>Xem và trả phí</span>
                </button>
              )}

              {canEdit && (
                <button
                  type="button"
                  className="og-seller-dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setIsMenuOpen(false);
                    navigate(`/seller/listings/${product.productId}/edit`);
                  }}
                >
                  <Icon name="pencil" size={16} />
                  <span>Sửa tin đăng</span>
                </button>
              )}

              {canSubmit && onSubmitForReview && (
                <button
                  type="button"
                  className="og-seller-dropdown-item"
                  role="menuitem"
                  disabled={isActionLoading}
                  onClick={() => {
                    setIsMenuOpen(false);
                    void onSubmitForReview(product.productId);
                  }}
                >
                  <Icon name="send" size={16} />
                  <span>{product.status === 'REJECTED' ? 'Gửi duyệt lại' : 'Gửi duyệt'}</span>
                </button>
              )}

              {canPublish && (
                <button
                  type="button"
                  className="og-seller-dropdown-item"
                  role="menuitem"
                  disabled={isActionLoading}
                  onClick={() => {
                    setIsMenuOpen(false);
                    void onPublish(product.productId);
                  }}
                >
                  <Icon name="refresh" size={16} />
                  <span>Đăng lại</span>
                </button>
              )}

              {canHide && (
                <>
                  <div className="og-seller-dropdown-divider" role="separator" />
                  <button
                    type="button"
                    className="og-seller-dropdown-item og-seller-dropdown-item--danger"
                    role="menuitem"
                    disabled={isActionLoading}
                    onClick={() => {
                      setIsMenuOpen(false);
                      void onHide(product.productId);
                    }}
                  >
                    <Icon name="eyeOff" size={16} />
                    <span>Ẩn tin đăng</span>
                  </button>
                </>
              )}
            </div>,
            document.body
          )}
      </div>
    </article>
  );
};
