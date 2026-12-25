import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Badge, Button } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';
import { formatVnd } from '../../../shared/utils/currency';
import './seller-listings.css';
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

  const statusVariant = LISTING_STATUS_VARIANTS[product.status] || 'neutral';
  const statusLabel = LISTING_STATUS_LABELS[product.status] || product.status;

  const isLive = product.status === 'ACTIVE';
  const canEdit = ['DRAFT', 'ACTIVE', 'HIDDEN', 'REJECTED'].includes(product.status);
  const canPublish = product.status === 'HIDDEN';
  const canHide = product.status === 'ACTIVE';
  const canSubmit = ['DRAFT', 'HIDDEN', 'REJECTED'].includes(product.status);

  const categoriesList = (product.categories?.length ? product.categories : [product.category])
    .map((c) => c.categoryName)
    .join(', ');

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

  const quantity = product.quantityTotal ?? 1;
  const details = [
    categoriesList,
    product.location,
    quantity > 1 && `đã bán ${product.quantitySold ?? 0}/${quantity}`,
  ].filter(Boolean).join(', ');

  return (
    <article className="og-listing-row" aria-labelledby={`product-title-${product.productId}`}>
      <div className="og-listing-row__photo">
        {product.thumbnailUrl && !imgFailed
          ? <img src={product.thumbnailUrl} alt="" loading="lazy" onError={() => setImgFailed(true)} />
          : <Icon name="image" size={24} />}
      </div>

      <div className="og-listing-row__text">
        <div className="og-listing-row__badges">
          <Badge variant={statusVariant}>{statusLabel}</Badge>
          {product.requiresBuyerEkyc && <Badge variant="neutral">Người mua cần xác minh</Badge>}
        </div>
        <h3 id={`product-title-${product.productId}`}><button type="button" onClick={handleOpenCard}>{product.title}</button></h3>
        <p>{details}</p>
        {product.status === 'REJECTED' && <p className="is-danger">{trimmedRejectionReason || 'Chưa có lý do cụ thể.'}</p>}
      </div>

      <div className="og-listing-row__side">
        <strong>{formatVnd(product.listedPrice)}</strong>
        <div className="og-listing-row__actions">
          {product.status === 'APPROVED_AWAITING_FEE' && onPayFee && <Button size="sm" variant="gold" onClick={() => onPayFee(product.productId)} disabled={isActionLoading}>Trả phí</Button>}
          {product.status === 'REJECTED' && <Button size="sm" variant="outline" onClick={handleOpenModeration}>Xem lý do</Button>}
          {product.status === 'DRAFT' && <Button size="sm" variant="outline" onClick={() => navigate(`/seller/listings/${product.productId}/edit`)}>Viết tiếp</Button>}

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
                <span>{product.status === 'REJECTED' ? 'Xem lý do từ chối' : 'Kết quả duyệt'}</span>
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
