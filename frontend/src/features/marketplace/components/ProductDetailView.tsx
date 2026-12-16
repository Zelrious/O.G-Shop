import React, { useState, useContext, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CONDITION_LABELS, ProductDetail } from '../types';
import { AuthContext } from '../../auth/context';
import { ConditionBadge } from '../../../shared/components';
import { ChatContext } from '../../chat-offer/chatContext';
import { Icon } from '../../../shared/components/Icon/Icon';
import { useCart } from '../../../shared/context';
import { publicSellerApi, PublicSellerProfile, PublicSellerReviewItem } from '../../seller/publicSellerApi';
import { resolveReturnMediaUrl } from '../../disputes/mediaUrl';

interface ProductDetailViewProps {
  product: ProductDetail;
}

export const ProductDetailView: React.FC<ProductDetailViewProps> = ({ product }) => {
  const authContext = useContext(AuthContext);
  const isAuthenticated = Boolean(authContext?.isAuthenticated);
  const navigate = useNavigate();
  const chat = useContext(ChatContext);
  const { addToCart, mutationError, canRetryMutation, retryLastMutation } = useCart();
  const productCategories = product.categories?.length ? product.categories : [product.category];

  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authActionName, setAuthActionName] = useState<string>('');
  const [cartSuccessMsg, setCartSuccessMsg] = useState<string | null>(null);
  const [isAddingToCart, setIsAddingToCart] = useState(false);
  const [isFavorited, setIsFavorited] = useState(false);
  const [publicSeller, setPublicSeller] = useState<PublicSellerProfile | null>(null);
  const [sellerReviews, setSellerReviews] = useState<PublicSellerReviewItem[]>([]);
  const [reviewsPage, setReviewsPage] = useState(0);
  const [reviewsTotalPages, setReviewsTotalPages] = useState(0);
  const [reviewsTotal, setReviewsTotal] = useState(0);
  const [reviewRatingFilter, setReviewRatingFilter] = useState<number | null>(null);
  const [onlyThisProductReviews, setOnlyThisProductReviews] = useState(false);
  const [loadingReviews, setLoadingReviews] = useState(false);

  useEffect(() => {
    let ignore = false;
    setReviewsPage(0);
    setReviewRatingFilter(null);
    setOnlyThisProductReviews(false);
    publicSellerApi
      .getPublicProfile(product.seller.sellerId)
      .then((data) => {
        if (!ignore) setPublicSeller(data);
      })
      .catch(() => {
        if (!ignore) setPublicSeller(null);
      });
    return () => {
      ignore = true;
    };
  }, [product.seller.sellerId, product.productId]);

  useEffect(() => {
    let ignore = false;
    setLoadingReviews(true);
    publicSellerApi
      .getPublicReviews(product.seller.sellerId, reviewsPage, 5, reviewRatingFilter)
      .then((res) => {
        if (!ignore) {
          setSellerReviews(res.content || []);
          setReviewsTotalPages(res.totalPages || 0);
          setReviewsTotal(res.totalElements || 0);
        }
      })
      .catch(() => {
        if (!ignore) {
          setSellerReviews([]);
          setReviewsTotalPages(0);
          setReviewsTotal(0);
        }
      })
      .finally(() => {
        if (!ignore) setLoadingReviews(false);
      });
    return () => {
      ignore = true;
    };
  }, [product.seller.sellerId, reviewsPage, reviewRatingFilter]);

  const formattedPrice = `${new Intl.NumberFormat('vi-VN').format(product.listedPrice)} đ`;
  const conditionText = CONDITION_LABELS[product.condition] || product.condition;

  const currentMedia = product.media.length > 0 ? product.media[activeMediaIndex] : null;
  const isCurrentVideo = currentMedia?.mediaType === 'VIDEO';
  const currentMediaUrl = currentMedia ? currentMedia.mediaUrl : product.thumbnailUrl;

  const formattedDate = new Date(product.createdAt).toLocaleDateString('vi-VN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // Auth Guard Handler
  const requireAuth = (actionName: string, onAuthenticated: () => void) => {
    if (!isAuthenticated) {
      setAuthActionName(actionName);
      setShowAuthModal(true);
    } else {
      onAuthenticated();
    }
  };

  const hasAgreedPrice = typeof product.agreedPrice === 'number' && product.agreedPrice > 0;
  // Tin hết hàng vẫn xem được nhưng không mua, thêm giỏ hay trả giá; máy chủ cũng chặn các thao tác này.
  const soldOut = product.soldOut === true;
  const sellerSuspended = product.sellerSuspended === true;
  const purchaseDisabled = soldOut || sellerSuspended;
  const formattedAgreedPrice = hasAgreedPrice
    ? `${new Intl.NumberFormat('vi-VN').format(product.agreedPrice!)} ₫`
    : null;

  // Tin bán nhiều món: Người mua chọn số món khi mua ngay (giá thỏa thuận chỉ áp cho 1 món).
  const availableQuantity = Math.max(0, product.quantityAvailable ?? 1);
  const isMultiItem = availableQuantity > 1;
  const [buyQuantity, setBuyQuantity] = useState(1);
  const clampQuantity = (value: number) => Math.min(Math.max(1, Math.floor(value) || 1), Math.max(1, availableQuantity));

  const handleBuyNow = (useOffer = true) => {
    requireAuth('Mua ngay và Thanh toán Ký quỹ', () => {
      if (useOffer && hasAgreedPrice && product.acceptedOfferId) {
        navigate(`/checkout?productId=${product.productId}&offerId=${product.acceptedOfferId}`);
      } else {
        const qty = clampQuantity(buyQuantity);
        navigate(`/checkout?productId=${product.productId}${qty > 1 ? `&quantity=${qty}` : ''}`);
      }
    });
  };

  const handleAddToCart = () => {
    requireAuth('Thêm sản phẩm vào giỏ hàng', () => {
      if (isAddingToCart) return;
      setCartSuccessMsg(null);
      setIsAddingToCart(true);
      void addToCart({
        productId: product.productId,
        title: product.title,
        price: product.listedPrice,
        thumbnailUrl: product.thumbnailUrl || (product.media[0]?.mediaUrl ?? null),
        condition: product.condition,
        sellerId: product.seller.sellerId,
        sellerName: product.seller.displayName,
        location: product.location,
        returnAllowed: product.returnAllowed ?? undefined,
        maxQuantity: product.quantityAvailable ?? undefined,
      })
        .then((result) => {
          setCartSuccessMsg(result.success ? result.message : null);
          if (result.success) setTimeout(() => setCartSuccessMsg(null), 4000);
        })
        .finally(() => {
          setIsAddingToCart(false);
        });
    });
  };

  const handleChat = () => {
    requireAuth('Nhắn tin trao đổi với người bán', () => {
      if (chat?.enabled) chat.open({ productId: product.productId }); else navigate(`/messages?productId=${product.productId}`);
    });
  };

  const handleOpenOffer = () => {
    requireAuth('Gửi đề xuất Trả giá món đồ này', () => {
      if (chat?.enabled) chat.open({ productId: product.productId, offer: true }); else navigate(`/messages?productId=${product.productId}&offer=1`);
    });
  };

  return (
    <article className="og-product-detail">
      {/* 1. Breadcrumb (Oreka style) */}
      <nav aria-label="Breadcrumb" className="og-product-detail__breadcrumb">
        <Link to="/">Trang chủ</Link>
        <span className="og-product-detail__breadcrumb-sep">&gt;</span>
        <Link to="/marketplace">Đồ cũ</Link>
        <span className="og-product-detail__breadcrumb-sep">&gt;</span>
        <Link to={`/marketplace?categoryId=${product.category.categoryId}`}>
          {product.category.categoryName}
        </Link>
        <span className="og-product-detail__breadcrumb-sep">&gt;</span>
        <span className="og-product-detail__breadcrumb-current" aria-current="page">
          {product.title}
        </span>
      </nav>

      {/* Notifications / Feedback Toasts */}
      {mutationError && (
        <div role="alert" data-testid="add-to-cart-error" className="og-alert og-alert--danger" style={{ marginBottom: 16 }}>
          <p>{mutationError}</p>
          {canRetryMutation && (
            <button type="button" className="og-button og-button--outline og-button--sm" disabled={isAddingToCart} onClick={() => {
              setIsAddingToCart(true);
              void retryLastMutation().then(result => setCartSuccessMsg(result.success ? result.message : null))
                .finally(() => setIsAddingToCart(false));
            }}>Thử lại thao tác thêm giỏ</button>
          )}
          <Link to="/marketplace" className="og-button og-button--outline og-button--sm">Tìm mặt hàng khác</Link>
        </div>
      )}
      {cartSuccessMsg && (
        <div
          data-testid="add-to-cart-success"
          style={{
            padding: '12px 20px',
            background: 'var(--og-color-success-bg, #ecfdf5)',
            border: '1px solid var(--og-color-success-border, var(--og-color-border))',
            color: 'var(--og-color-success, #065f46)',
            borderRadius: '8px',
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span>{cartSuccessMsg}</span>
          <Link to="/cart" style={{ fontWeight: 700, color: '#065f46', textDecoration: 'none' }}>
            Xem giỏ hàng →
          </Link>
        </div>
      )}

      {/* 2. Main Top Card: Gallery & Product Info (Oreka Layout) */}
      <div className="og-product-detail__main-card">
        {/* Left: Gallery & Photos */}
        <section className="og-product-detail__gallery" aria-label="Hình ảnh sản phẩm">
          <div className="og-product-detail__main-image-wrap">
            {isCurrentVideo && currentMedia ? (
              <video
                src={currentMedia.mediaUrl}
                controls
                className="og-product-detail__main-video"
                style={{ width: '100%', height: '100%', maxHeight: '420px', objectFit: 'contain', background: '#000', borderRadius: '8px' }}
              />
            ) : currentMediaUrl ? (
              <img
                src={currentMediaUrl}
                alt={product.title}
                className="og-product-detail__main-image"
              />
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                  color: 'var(--og-color-text-muted)',
                }}
                aria-hidden="true"
              >
                <span style={{ fontSize: '2.5rem' }}><Icon name="package" /></span>
                <span>Chưa có ảnh cho sản phẩm này</span>
              </div>
            )}

            {product.media.length > 0 && (
              <span className="og-product-detail__image-badge">
                {isCurrentVideo ? '1 Video cận cảnh' : `${activeMediaIndex + 1} / ${product.media.length} media`}
              </span>
            )}
          </div>

          {/* Thumbnails Row */}
          {product.media.length > 1 && (
            <div className="og-product-detail__thumbnails" role="tablist" aria-label="Danh sách ảnh & video">
              {product.media.map((media, idx) => (
                <button
                  key={media.mediaId}
                  type="button"
                  role="tab"
                  aria-selected={idx === activeMediaIndex}
                  aria-label={media.mediaType === 'VIDEO' ? 'Video cận cảnh' : `Ảnh ${idx + 1}`}
                  className={`og-product-detail__thumb-btn ${idx === activeMediaIndex ? 'og-product-detail__thumb-btn--active' : ''}`}
                  onClick={() => setActiveMediaIndex(idx)}
                  style={{ position: 'relative' }}
                >
                  {media.mediaType === 'VIDEO' ? (
                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--og-color-text-primary)', color: '#fff', fontSize: '1.2rem' }}>

                    </div>
                  ) : (
                    <img src={media.mediaUrl} alt={`Ảnh nhỏ ${idx + 1}`} />
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Utility Action Bar under Gallery (Oreka style with outline icons) */}
          <div className="og-product-detail__gallery-actions">
            <div>
              <Link
                to="/seller/listings/new"
                className="og-product-detail__action-link"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="16" />
                  <line x1="8" y1="12" x2="16" y2="12" />
                </svg>
                <span>Đăng bán đồ tương tự</span>
              </Link>
            </div>
            <div className="og-product-detail__action-buttons">
              <button
                type="button"
                className="og-product-detail__icon-btn"
                title="Báo cáo tin đăng vi phạm"
                onClick={() => alert('Đã ghi nhận yêu cầu báo cáo tin đăng vi phạm.')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                  <line x1="4" y1="22" x2="4" y2="15" />
                </svg>
                <span>Báo cáo</span>
              </button>
              <button
                type="button"
                className="og-product-detail__icon-btn"
                title="Chia sẻ tin này"
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href);
                  alert('Đã sao chép liên kết sản phẩm vào bộ nhớ tạm!');
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="18" cy="5" r="3" />
                  <circle cx="6" cy="12" r="3" />
                  <circle cx="18" cy="19" r="3" />
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                </svg>
                <span>Chia sẻ</span>
              </button>
              <button
                type="button"
                className="og-product-detail__icon-btn"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  color: isFavorited ? '#ef4444' : undefined,
                }}
                title="Lưu tin yêu thích"
                onClick={() => setIsFavorited(!isFavorited)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill={isFavorited ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
                <span>{isFavorited ? 'Đã lưu' : 'Lưu tin'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right: Info & Actions */}
        <section className="og-product-detail__info" aria-label="Thông tin sản phẩm">
          {/* Badge row */}
          <div className="og-product-detail__badge-row" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {productCategories.map((category) => (
              <Link key={category.categoryId} className="og-badge og-badge--neutral" to={`/marketplace?categoryId=${category.categoryId}`}>
                {category.categoryName}
              </Link>
            ))}
            <ConditionBadge condition={product.condition} />
            {soldOut && <span className="og-badge og-badge--sold" data-testid="product-detail-sold-out">Hết hàng</span>}
            {product.requiresBuyerEkyc && (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  padding: '3px 10px',
                  borderRadius: '12px',
                  background: 'rgba(59, 130, 246, 0.12)',
                  color: 'var(--og-color-primary, #2563eb)',
                  border: '1px solid rgba(59, 130, 246, 0.35)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title="Sản phẩm giá trị cao yêu cầu Người mua phải hoàn tất định danh eKYC trước khi đặt mua"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
                <span>Yêu cầu Người mua eKYC</span>
              </span>
            )}
          </div>

          {/* Title */}
          <h1 className="og-product-detail__title">{product.title}</h1>

          {/* Price */}
          <div className={`og-product-detail__price-card${hasAgreedPrice ? ' og-product-detail__price-card--agreed' : ''}`}>
            {hasAgreedPrice ? (
              <div className="og-product-detail__agreed-box">
                <div className="og-product-detail__agreed-header">
                  <div className="og-product-detail__price-value og-product-detail__price-value--agreed">
                    {formattedAgreedPrice}
                  </div>
                  <span className="og-product-detail__agreed-badge">
                    Giá đã thỏa thuận
                  </span>
                </div>
                <div className="og-product-detail__agreed-original-row">
                  <span className="og-product-detail__agreed-original-label">Giá niêm yết:</span>
                  <del className="og-product-detail__agreed-original-val">{formattedPrice}</del>
                </div>
                <div className="og-product-detail__price-note og-product-detail__price-note--agreed">
                  Đề xuất trả giá #{product.acceptedOfferId} đã được người bán chấp thuận. Mức giá này chỉ áp dụng riêng cho tài khoản của bạn.
                </div>
              </div>
            ) : (
              <>
                <div className="og-product-detail__price-value">{formattedPrice}</div>
                <div className="og-product-detail__price-note">
                  Giá niêm yết do Người bán đưa ra (được bảo vệ bởi cơ chế Giữ tiền Escrow của O.G Shop).
                </div>
              </>
            )}
          </div>

          {soldOut && (
            <div role="status" className="og-alert og-alert--info" style={{ marginTop: 12 }}>
              <p>Sản phẩm này đã hết hàng. Bạn vẫn có thể xem thông tin hoặc nhắn tin với người bán.</p>
            </div>
          )}

          {/* Shipping Info (Oreka style) */}
          <div className="og-product-detail__shipping-box">
            <div className="og-product-detail__shipping-row">
              <span className="og-product-detail__shipping-label">Vận chuyển:</span>
              <span className="og-product-detail__shipping-val">
                Từ {product.location ? product.location.split(',').pop()?.trim() || product.location : 'Toàn quốc'} đến vị trí của bạn
              </span>
            </div>
            <div className="og-product-detail__shipping-row">
              <span className="og-product-detail__shipping-label">Phí ship:</span>
              <span style={{ color: 'var(--og-color-primary)', fontWeight: 600 }}>
                30.000 ₫ (Hỗ trợ đồng kiểm tận nơi trước khi thanh toán)
              </span>
            </div>
            <div className="og-product-detail__shipping-row">
              <span className="og-product-detail__shipping-label">Số lượng:</span>
              {isMultiItem ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="number"
                    className="og-input"
                    aria-label="Số món muốn mua"
                    min={1}
                    max={availableQuantity}
                    step={1}
                    value={buyQuantity}
                    onChange={(e) => setBuyQuantity(clampQuantity(Number(e.target.value)))}
                    style={{ width: '84px', height: '34px' }}
                  />
                  <span>Còn {availableQuantity} món</span>
                  {hasAgreedPrice && (
                    <span style={{ color: 'var(--og-color-text-muted)', fontSize: '0.85rem' }}>
                      Giá thỏa thuận chỉ áp dụng cho 1 món.
                    </span>
                  )}
                </span>
              ) : (
                <span>1 sản phẩm duy nhất (Đồ sưu tầm / Đồ cũ)</span>
              )}
            </div>
          </div>

          {/* Escrow Guarantee Banner (Oreka green guarantee) */}
          <div className="og-product-detail__guarantee-box">
            <span style={{ fontSize: '1.3rem', flexShrink: 0 }}><Icon name="shield" /></span>
            <div>
              <strong>Old but Gold cam kết:</strong> Nhận sản phẩm chuẩn như mô tả hoặc nhận hoàn tiền 100%. Tiền mua của bạn được bảo mật và tạm giữ an toàn trong suốt 72 giờ kiểm tra hàng.
            </div>
          </div>

          {product.sellerSuspended && (
            <div
              role="status"
              style={{
                marginTop: '16px',
                padding: '12px 14px',
                borderRadius: '10px',
                border: '1px solid var(--og-color-border)',
                background: 'var(--og-color-surface-subtle)',
                color: 'var(--og-color-text-secondary)',
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
              }}
            >
              <Icon name="info" />
              <span>
                Người bán đang tạm ngưng bán để xác thực lại danh tính. Bạn chưa thể mua hoặc thêm món này vào giỏ lúc này.
              </span>
            </div>
          )}

          {/* Compact Action Buttons Grid: 2 Rows (Thao tác mua hàng & Trao đổi) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '16px' }}>
            {/* Hàng 1: Nút Mua hàng chính (Thêm vào giỏ 38% + Mua ngay 62%) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(130px, 38%) 1fr', gap: '10px' }}>
              <button
                type="button"
                className="og-btn-add-cart"
                onClick={handleAddToCart}
                disabled={isAddingToCart || purchaseDisabled}
                style={{
                  ...(purchaseDisabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  height: '46px',
                  borderRadius: '10px',
                  fontSize: '0.94rem',
                  fontWeight: 600,
                  padding: '0 12px',
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="9" cy="21" r="1" />
                  <circle cx="20" cy="21" r="1" />
                  <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                </svg>
                <span>Thêm vào giỏ</span>
              </button>

              <button
                type="button"
                className={`og-btn-buy-now${hasAgreedPrice ? ' og-btn-buy-now--agreed' : ''}`}
                onClick={() => handleBuyNow(true)}
                disabled={purchaseDisabled}
                style={{
                  ...(purchaseDisabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  height: '46px',
                  borderRadius: '10px',
                  fontSize: '1rem',
                  fontWeight: 700,
                  padding: '0 16px',
                }}
                title={hasAgreedPrice ? `Mua ngay với giá thỏa thuận ${formattedAgreedPrice}` : 'Mua ngay'}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                </svg>
                <span>{hasAgreedPrice ? `Mua ngay (${formattedAgreedPrice})` : 'Mua ngay'}</span>
              </button>
            </div>

            {/* Hàng 2: Trao đổi & Thương lượng (Nhắn tin 50% + Trả giá 50%) */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                className="og-btn-quick-chat"
                onClick={handleChat}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  height: '42px',
                  borderRadius: '10px',
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  padding: '0 10px',
                  width: '100%',
                }}
                aria-label="Nhắn tin bảo mật với người bán"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                <span>Nhắn tin với shop</span>
              </button>

              <button
                type="button"
                className="og-btn-make-offer"
                onClick={handleOpenOffer}
                disabled={soldOut}
                style={{
                  ...(soldOut ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  height: '42px',
                  borderRadius: '10px',
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  padding: '0 10px',
                  margin: 0,
                  width: '100%',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                  <circle cx="7" cy="7" r="1" fill="currentColor" />
                </svg>
                <span>{hasAgreedPrice ? 'Xem đề xuất trả giá' : 'Đề xuất Trả giá'}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* 3. Middle Section: Seller Profile (Oreka Style) */}
      <section className="og-seller-section" aria-label="Thông tin người bán">
        <div className="og-seller-left">
          <Link to={`/sellers/${product.seller.sellerId}`} className="og-seller-avatar-wrap" style={{ textDecoration: 'none', overflow: 'hidden' }}>
            {publicSeller?.avatarUrl ? (
              <img
                src={resolveReturnMediaUrl(publicSeller.avatarUrl)}
                alt={publicSeller.displayName || product.seller.displayName}
                style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }}
              />
            ) : (
              <span>{(publicSeller?.displayName || product.seller.displayName).charAt(0).toUpperCase()}</span>
            )}
            {product.seller.trustLabel === 'Đã xác minh eKYC' && (
              <span className="og-seller-avatar-badge" title="Đã xác thực eKYC">Đã eKYC</span>
            )}
          </Link>
          <div className="og-seller-info">
            <div className="og-seller-name-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <Link
                to={`/sellers/${product.seller.sellerId}`}
                className="og-seller-name"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                {publicSeller?.displayName || product.seller.displayName}
              </Link>
              {product.seller.trustLabel === 'Đã xác minh eKYC' ? (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: '#059669',
                    backgroundColor: 'rgba(16, 185, 129, 0.1)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    padding: '2px 8px',
                    borderRadius: '12px',
                  }}
                  title="Người bán đã hoàn tất xác thực danh tính căn cước công dân (eKYC)"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <polyline points="9 12 11 14 15 10" />
                  </svg>
                  <span>Đã xác minh eKYC</span>
                </span>
              ) : (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '0.78rem',
                    color: 'var(--og-color-text-secondary)',
                    backgroundColor: 'var(--og-color-surface-subtle)',
                    border: '1px solid var(--og-color-border)',
                    padding: '2px 8px',
                    borderRadius: '12px',
                  }}
                >
                  <span>Chưa xác minh eKYC</span>
                </span>
              )}
            </div>
            <div className="og-seller-stats">
              <span>
                <Icon name="star" size={15} />{' '}
                {publicSeller
                  ? publicSeller.stats.averageRating !== null
                    ? `${publicSeller.stats.averageRating.toFixed(1)} (${publicSeller.stats.totalReviews} đánh giá)`
                    : 'Chưa có đánh giá'
                  : 'Đang tải đánh giá...'}
              </span>
              <span>•</span>
              <span>
                {publicSeller
                  ? `${publicSeller.stats.activeProductsCount} sản phẩm đang bán`
                  : '— sản phẩm đang bán'}
              </span>
              <span>•</span>
              <span>
                {publicSeller
                  ? `${publicSeller.stats.completedTransactionsCount} giao dịch hoàn tất`
                  : '— giao dịch hoàn tất'}
              </span>
              <span>•</span>
              <Link
                to={`/sellers/${product.seller.sellerId}`}
                style={{ color: 'var(--og-color-primary)', fontWeight: 600, textDecoration: 'none' }}
              >
                Xem hồ sơ gian hàng &rarr;
              </Link>
            </div>
          </div>
        </div>

        {/* Trust statistics row */}
        <div className="og-seller-trust-grid">
          <div className="og-seller-trust-item">
            <span className="og-seller-trust-icon"><Icon name="shield" /></span>
            <span className="og-seller-trust-text">Đáng tin cậy</span>
            <span>Xác thực CCCD</span>
          </div>
          <div className="og-seller-trust-item">
            <span className="og-seller-trust-icon"><Icon name="clock" /></span>
            <span className="og-seller-trust-text">Thành viên từ</span>
            <span>Năm 2024</span>
          </div>
          <div className="og-seller-trust-item">
            <span className="og-seller-trust-icon"><Icon name="message" /></span>
            <span className="og-seller-trust-text">Phản hồi nhanh</span>
            <span>100% trong 5 phút</span>
          </div>
          <div className="og-seller-trust-item">
            <span className="og-seller-trust-icon"><Icon name="truck" /></span>
            <span className="og-seller-trust-text">Giao hàng nhanh</span>
            <span>Gửi bưu cục 24h</span>
          </div>
        </div>
      </section>

      {/* 4. Specifications Card (Thông tin nổi bật - Oreka style) */}
      <section className="og-specs-card" aria-label="Thông tin chi tiết đồ cũ">
        <h2 className="og-specs-title">Thông tin nổi bật</h2>
        <div className="og-specs-table">
          <div className="og-specs-row">
            <span className="og-specs-label">Danh mục</span>
            <span className="og-specs-value">{productCategories.map((category) => category.categoryName).join(' · ')}</span>
          </div>
          <div className="og-specs-row">
            <span className="og-specs-label">Phí vận chuyển</span>
            <span className="og-specs-value">Người mua trả (hỗ trợ đồng kiểm tận tay)</span>
          </div>
          <div className="og-specs-row">
            <span className="og-specs-label">Tình trạng món đồ</span>
            <span className="og-specs-value" style={{ fontWeight: 600, color: '#e25b29' }}>
              {conditionText}
            </span>
          </div>
          {product.usageDuration && (
            <div className="og-specs-row">
              <span className="og-specs-label">Thời gian đã sử dụng</span>
              <span className="og-specs-value">{product.usageDuration}</span>
            </div>
          )}
          {product.defects && (
            <div className="og-specs-row">
              <span className="og-specs-label">Khuyết điểm / Hao mòn</span>
              <span className="og-specs-value" style={{ color: '#b91c1c' }}>
                {product.defects}
              </span>
            </div>
          )}
          {product.repairHistory && (
            <div className="og-specs-row">
              <span className="og-specs-label">Lịch sử sửa chữa</span>
              <span className="og-specs-value">{product.repairHistory}</span>
            </div>
          )}
          {product.includedAccessories && (
            <div className="og-specs-row">
              <span className="og-specs-label">Phụ kiện kèm theo</span>
              <span className="og-specs-value">{product.includedAccessories}</span>
            </div>
          )}
          {product.location && (
            <div className="og-specs-row">
              <span className="og-specs-label">Khu vực đăng bán</span>
              <span className="og-specs-value">{product.location}</span>
            </div>
          )}
          <div className="og-specs-row">
            <span className="og-specs-label">Ngày đăng bán</span>
            <span className="og-specs-value">{formattedDate}</span>
          </div>
        </div>
      </section>

      {/* 5. Description Card */}
      <section className="og-desc-card" aria-label="Mô tả sản phẩm">
        <h2>Mô tả sản phẩm</h2>
        <div className="og-desc-text">
          {product.description}
        </div>
      </section>

      {/* 6. Buyer Reviews Section */}
      {(() => {
        const displayedReviews = onlyThisProductReviews
          ? sellerReviews.filter((rev) => rev.productId === product.productId)
          : sellerReviews;
        const productMatchedCount = sellerReviews.filter((rev) => rev.productId === product.productId).length;
        return (
          <section id="product-reviews" className="og-desc-card" aria-label="Đánh giá từ người mua">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: '0 0 4px' }}>Đánh giá từ người mua</h2>
                <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
                  {publicSeller?.stats.averageRating != null
                    ? `★ ${publicSeller.stats.averageRating.toFixed(1)} / 5 (${publicSeller.stats.totalReviews} đánh giá của gian hàng)`
                    : `${reviewsTotal} đánh giá của gian hàng`}
                </div>
              </div>
              <Link
                to={`/sellers/${product.seller.sellerId}?tab=reviews`}
                style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--og-color-primary)', textDecoration: 'none' }}
              >
                Xem tất cả đánh giá shop &rarr;
              </Link>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              <button
                type="button"
                onClick={() => {
                  setOnlyThisProductReviews(false);
                  setReviewRatingFilter(null);
                  setReviewsPage(0);
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: 16,
                  border: '1px solid var(--og-color-border)',
                  background: !onlyThisProductReviews && reviewRatingFilter === null ? 'var(--og-color-primary)' : 'transparent',
                  color: !onlyThisProductReviews && reviewRatingFilter === null ? '#fff' : 'var(--og-color-text-primary)',
                  cursor: 'pointer',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                }}
              >
                Tất cả ({publicSeller?.stats.totalReviews ?? reviewsTotal})
              </button>
              <button
                type="button"
                onClick={() => setOnlyThisProductReviews((prev) => !prev)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 16,
                  border: '1px solid var(--og-color-border)',
                  background: onlyThisProductReviews ? 'var(--og-color-primary)' : 'transparent',
                  color: onlyThisProductReviews ? '#fff' : 'var(--og-color-text-primary)',
                  cursor: 'pointer',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                }}
              >
                Sản phẩm này ({productMatchedCount})
              </button>
              {[5, 4, 3, 2, 1].map((star) => {
                const count = publicSeller?.stats.ratingDistribution?.[String(star)] ?? 0;
                const active = reviewRatingFilter === star;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => {
                      setReviewRatingFilter(star);
                      setReviewsPage(0);
                    }}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 16,
                      border: '1px solid var(--og-color-border)',
                      background: active ? 'var(--og-color-primary)' : 'transparent',
                      color: active ? '#fff' : 'var(--og-color-text-primary)',
                      cursor: 'pointer',
                      fontSize: '0.84rem',
                    }}
                  >
                    {star} ★ ({count})
                  </button>
                );
              })}
            </div>

            {loadingReviews ? (
              <div style={{ padding: '20px 0', color: 'var(--og-color-text-secondary)', fontSize: '0.9rem' }}>
                Đang tải đánh giá từ người mua...
              </div>
            ) : displayedReviews.length === 0 ? (
              <div
                style={{
                  padding: '24px 16px',
                  borderRadius: 10,
                  background: 'var(--og-color-surface-subtle, #f8fafc)',
                  border: '1px solid var(--og-color-border)',
                  color: 'var(--og-color-text-secondary)',
                  fontSize: '0.9rem',
                  textAlign: 'center',
                }}
              >
                {onlyThisProductReviews
                  ? 'Chưa có đánh giá nào gắn trực tiếp với sản phẩm này.'
                  : reviewRatingFilter
                    ? `Chưa có đánh giá ${reviewRatingFilter} sao nào.`
                    : 'Người bán hiện chưa có đánh giá nào từ người mua.'}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {displayedReviews.map((rev) => {
                  const isThisProduct = rev.productId === product.productId;
                  return (
                    <div
                      key={rev.reviewId}
                      style={{
                        padding: 14,
                        borderRadius: 10,
                        border: '1px solid var(--og-color-border)',
                        background: 'var(--og-color-surface-subtle, #f8fafc)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.9rem', color: 'var(--og-color-text-primary)' }}>
                            {rev.reviewerDisplayName}
                          </strong>
                          <span style={{ color: '#d97706', fontWeight: 700, fontSize: '0.88rem' }}>
                            {'★'.repeat(rev.rating)}{'☆'.repeat(Math.max(0, 5 - rev.rating))}
                          </span>
                          {isThisProduct && (
                            <span
                              style={{
                                fontSize: '0.74rem',
                                fontWeight: 600,
                                color: '#059669',
                                background: 'rgba(16, 185, 129, 0.12)',
                                border: '1px solid rgba(16, 185, 129, 0.3)',
                                padding: '2px 8px',
                                borderRadius: 10,
                              }}
                            >
                              ✓ Đánh giá của sản phẩm này
                            </span>
                          )}
                        </div>
                        <span style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)' }}>
                          {new Date(rev.createdAt).toLocaleDateString('vi-VN')}
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--og-color-text-primary)', lineHeight: 1.5 }}>
                        {rev.comment || 'Người mua không để lại nhận xét chi tiết.'}
                      </p>
                      {!isThisProduct && (rev.productId || rev.productTitle) && (
                        <div style={{ marginTop: 8, fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>
                          Sản phẩm đã mua:{' '}
                          {rev.productId ? (
                            <Link to={`/products/${rev.productId}`} style={{ color: 'var(--og-color-primary)', fontWeight: 600, textDecoration: 'none' }}>
                              {rev.productTitle || `Sản phẩm #${rev.productId}`}
                            </Link>
                          ) : (
                            <span>{rev.productTitle}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {reviewsTotalPages > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 6 }}>
                    <button
                      type="button"
                      className="og-button og-button--outline og-button--sm"
                      disabled={reviewsPage <= 0}
                      onClick={() => setReviewsPage((p) => Math.max(0, p - 1))}
                    >
                      Trước
                    </button>
                    <span style={{ fontSize: '0.84rem', color: 'var(--og-color-text-secondary)' }}>
                      Trang {reviewsPage + 1} / {reviewsTotalPages}
                    </span>
                    <button
                      type="button"
                      className="og-button og-button--outline og-button--sm"
                      disabled={reviewsPage + 1 >= reviewsTotalPages}
                      onClick={() => setReviewsPage((p) => p + 1)}
                    >
                      Sau
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })()}

      {/* 6. Guest Auth Guard Modal */}
      {showAuthModal && (
        <div
          className="og-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowAuthModal(false)}
        >
          <div className="og-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="og-modal-dialog__header">
              <h3 className="og-modal-dialog__title">Đăng nhập để tiếp tục</h3>
            </div>
            <div className="og-modal-dialog__body">
              <p style={{ margin: '0 0 12px' }}>
                Bạn đang duyệt sàn dưới tư cách <strong>Khách</strong>. Để <strong>{authActionName}</strong>, vui lòng đăng nhập tài khoản Old but Gold.
              </p>
              <div
                style={{
                  background: 'var(--og-color-surface-subtle, #f8fafc)',
                  padding: '12px',
                  borderRadius: '8px',
                  fontSize: '0.86rem',
                  color: 'var(--og-color-text-secondary)',
                }}
              >
                <strong>Lợi ích khi đăng nhập:</strong> Mọi giao dịch được bảo vệ bởi thanh toán giữ tiền Escrow, trò chuyện trực tiếp và mở khiếu nại nếu hàng không đúng mô tả.
              </div>
            </div>
            <div className="og-modal-dialog__footer" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="og-button og-button--ghost og-button--sm"
                onClick={() => setShowAuthModal(false)}
              >
                Để sau
              </button>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="og-button og-button--outline og-button--sm"
                  onClick={() => navigate('/register')}
                >
                  Đăng ký
                </button>
                <button
                  type="button"
                  className="og-button og-button--primary og-button--sm"
                  onClick={() => navigate(`/login?redirect=/products/${product.productId}`)}
                >
                  Đăng nhập ngay →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </article>
  );
};
