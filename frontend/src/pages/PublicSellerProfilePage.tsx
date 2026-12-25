import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  publicSellerApi,
  type PublicSellerProfile,
  type PublicSellerProductSummary,
  type PublicSellerReviewItem,
} from '../features/seller/publicSellerApi';
import { useAuth } from '../features/auth';
import { resolveReturnMediaUrl } from '../features/disputes/mediaUrl';
import { ProductCard, ProductGridSkeleton, SORT_OPTIONS } from '../features/marketplace';
import { Alert, Button, EmptyState, ErrorState, Rating, Select } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import { formatNumber } from '../shared/utils/currency';
import './storefront.css';

const PAGE_SIZE = 12;
const formatDate = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

function Pager({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (page: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <nav className="og-pager" aria-label="Phân trang">
      <Button variant="outline" size="sm" disabled={page <= 0} onClick={() => onChange(page - 1)}>Trước</Button>
      <span>Trang {page + 1} / {totalPages}</span>
      <Button variant="outline" size="sm" disabled={page + 1 >= totalPages} onClick={() => onChange(page + 1)}>Sau</Button>
    </nav>
  );
}

export function PublicSellerProfilePage() {
  const { sellerId } = useParams<{ sellerId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();

  const activeTab: 'products' | 'reviews' =
    searchParams.get('tab') === 'reviews' ? 'reviews' : 'products';

  const [profile, setProfile] = useState<PublicSellerProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Products tab state
  const [products, setProducts] = useState<PublicSellerProductSummary[]>([]);
  const [productsPage, setProductsPage] = useState(0);
  const [productsTotalPages, setProductsTotalPages] = useState(0);
  const [productsSort, setProductsSort] = useState<'newest' | 'price_asc' | 'price_desc'>('newest');
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [productsError, setProductsError] = useState<string | null>(null);

  // Reviews tab state
  const [reviews, setReviews] = useState<PublicSellerReviewItem[]>([]);
  const [reviewsPage, setReviewsPage] = useState(0);
  const [reviewsTotalPages, setReviewsTotalPages] = useState(0);
  const [ratingFilter, setRatingFilter] = useState<number | null>(null);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);

  useEffect(() => {
    if (!sellerId) return;
    let ignore = false;
    setLoadingProfile(true);
    setNotFound(false);
    setProfileError(null);
    setProductsPage(0);
    setReviewsPage(0);
    setRatingFilter(null);

    publicSellerApi
      .getPublicProfile(sellerId)
      .then((data) => {
        if (!ignore) {
          setProfile(data);
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          if (err instanceof Error && err.message === 'SELLER_PROFILE_NOT_FOUND') {
            setNotFound(true);
          } else {
            setProfileError(err instanceof Error ? err.message : 'Không thể tải hồ sơ người bán.');
          }
        }
      })
      .finally(() => {
        if (!ignore) setLoadingProfile(false);
      });

    return () => {
      ignore = true;
    };
  }, [sellerId]);

  useEffect(() => {
    if (!sellerId || !profile || activeTab !== 'products') return;
    let ignore = false;
    setLoadingProducts(true);
    setProductsError(null);

    publicSellerApi
      .getPublicProducts(sellerId, productsPage, PAGE_SIZE, productsSort)
      .then((res) => {
        if (!ignore) {
          setProducts(res.content || []);
          setProductsTotalPages(res.totalPages || 0);
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setProductsError(err instanceof Error ? err.message : 'Không thể tải danh sách sản phẩm.');
        }
      })
      .finally(() => {
        if (!ignore) setLoadingProducts(false);
      });

    return () => {
      ignore = true;
    };
  }, [sellerId, profile, activeTab, productsPage, productsSort]);

  useEffect(() => {
    if (!sellerId || !profile || activeTab !== 'reviews') return;
    let ignore = false;
    setLoadingReviews(true);
    setReviewsError(null);

    publicSellerApi
      .getPublicReviews(sellerId, reviewsPage, 10, ratingFilter)
      .then((res) => {
        if (!ignore) {
          setReviews(res.content || []);
          setReviewsTotalPages(res.totalPages || 0);
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setReviewsError(err instanceof Error ? err.message : 'Không thể tải danh sách đánh giá.');
        }
      })
      .finally(() => {
        if (!ignore) setLoadingReviews(false);
      });

    return () => {
      ignore = true;
    };
  }, [sellerId, profile, activeTab, reviewsPage, ratingFilter]);

  const switchTab = (tab: 'products' | 'reviews') => setSearchParams(tab === 'reviews' ? { tab: 'reviews' } : {});
  const filterRating = (rating: number | null) => { setRatingFilter(rating); setReviewsPage(0); };

  if (loadingProfile) {
    return <div className="og-store og-store--center" role="status"><span className="og-spinner" aria-hidden="true" /><p>Đang tải cửa hàng…</p></div>;
  }
  if (notFound) {
    return (
      <div className="og-store og-store--center">
        <Icon name="store" size={40} />
        <h1 className="og-title-l">Không tìm thấy cửa hàng</h1>
        <p>Cửa hàng này không tồn tại hoặc đang không công khai.</p>
        <div className="og-store__actions"><Link to="/marketplace" className="og-button og-button--primary">Xem món đồ</Link></div>
      </div>
    );
  }
  if (profileError || !profile) {
    return <div className="og-store"><ErrorState title="Chưa tải được cửa hàng" message={profileError ?? 'Không thể tải hồ sơ người bán.'} /></div>;
  }

  const { stats } = profile;
  const since = profile.joinedAt ? `tham gia từ ${formatDate(profile.joinedAt)}` : '';
  const status = [profile.ekycVerified ? 'Đã xác minh danh tính' : '', since].filter(Boolean).join(', ');

  return (
    <div className="og-store">
      {user && Number(user.userId) === profile.sellerId && (
        <p className="og-notice og-seller-preview"><Icon name="eye" /><span>Đây là cửa hàng của bạn, như người mua nhìn thấy.</span><Link to="/seller/settings" className="og-button og-button--outline og-button--sm">Sửa cửa hàng</Link></p>
      )}

      <section className="og-seller-banner" aria-label="Thông tin người bán">
        {profile.avatarUrl
          ? <img className="og-seller-banner__avatar" data-testid="public-seller-avatar-img" src={resolveReturnMediaUrl(profile.avatarUrl)} alt={profile.displayName} />
          : <span className="og-seller-banner__avatar" data-testid="public-seller-avatar-monogram" aria-hidden="true">{(profile.displayName || '?').trim().charAt(0).toUpperCase()}</span>}
        <div className="og-seller-banner__name">
          <h1 className="og-title-l">{profile.displayName}</h1>
          {status && <p>{profile.ekycVerified && <Icon name="shield" size={18} />}<span>{status.charAt(0).toUpperCase() + status.slice(1)}</span></p>}
        </div>
        <dl>
          <div><dt>{formatNumber(stats.totalReviews)} đánh giá</dt><dd data-testid="seller-stat-rating">{stats.averageRating?.toFixed(1) ?? '0'}</dd></div>
          <div><dt>giao dịch xong</dt><dd data-testid="seller-stat-completed-tx">{formatNumber(stats.completedTransactionsCount)}</dd></div>
          <div><dt>đang bán</dt><dd data-testid="seller-stat-active-products">{formatNumber(stats.activeProductsCount)}</dd></div>
        </dl>
      </section>

      <div className="og-seller-bar">
        <div className="og-tabs" role="tablist" aria-label="Nội dung cửa hàng">
          <button type="button" role="tab" id="tab-products" aria-controls="panel-seller" aria-selected={activeTab === 'products'} onClick={() => switchTab('products')}>Món đang bán</button>
          <button type="button" role="tab" id="tab-reviews" aria-controls="panel-seller" aria-selected={activeTab === 'reviews'} onClick={() => switchTab('reviews')}>Đánh giá</button>
        </div>
        {activeTab === 'products' && (
          <Select label="Sắp xếp" hideLabel size="sm" value={productsSort} options={SORT_OPTIONS} onChange={(sort) => { setProductsSort(sort as typeof productsSort); setProductsPage(0); }} />
        )}
      </div>

      <div role="tabpanel" id="panel-seller" aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'products' ? (
          <>
            {productsError ? <Alert type="danger">{productsError}</Alert>
              : loadingProducts ? <ProductGridSkeleton count={4} />
                : products.length === 0 ? <EmptyState title="Cửa hàng chưa có món nào đang bán" />
                  : <div className="og-items">{products.map((product) => <ProductCard key={product.productId} product={{ ...product, thumbnailUrl: product.thumbnailUrl && resolveReturnMediaUrl(product.thumbnailUrl), soldOut: product.quantityAvailable === 0 }} />)}</div>}
            <Pager page={productsPage} totalPages={productsTotalPages} onChange={setProductsPage} />
          </>
        ) : (
          <>
            <div className="og-chips" role="group" aria-label="Lọc theo số sao">
              <button type="button" className="og-chip" aria-pressed={ratingFilter === null} onClick={() => filterRating(null)}>Tất cả ({formatNumber(stats.totalReviews)})</button>
              {[5, 4, 3, 2, 1].map((star) => (
                <button key={star} type="button" className="og-chip" aria-pressed={ratingFilter === star} onClick={() => filterRating(star)}>{star} sao ({formatNumber(stats.ratingDistribution?.[String(star)] ?? 0)})</button>
              ))}
            </div>
            {reviewsError ? <Alert type="danger">{reviewsError}</Alert>
              : loadingReviews ? <p role="status">Đang tải đánh giá…</p>
                : reviews.length === 0 ? <EmptyState icon={<Icon name="star" size={28} />} title={ratingFilter ? `Chưa có đánh giá ${ratingFilter} sao` : 'Chưa có đánh giá nào'} />
                  : (
                    <ul className="og-reviews og-panel">
                      {reviews.map((review) => (
                        <li key={review.reviewId}>
                          <div className="og-reviews__who"><strong>{review.reviewerDisplayName}</strong><Rating value={review.rating} /><time dateTime={review.createdAt}>{formatDate(review.createdAt)}</time></div>
                          {review.comment && <p>{review.comment}</p>}
                          {(review.productId || review.productTitle) && (
                            <div className="og-reviews__item" data-testid={`review-product-${review.reviewId}`}>
                              {review.productThumbnailUrl && <img src={resolveReturnMediaUrl(review.productThumbnailUrl)} alt="" />}
                              <span>{review.productTitle}</span>
                              {review.productId && <Link to={`/products/${review.productId}`}>Xem món</Link>}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
            <Pager page={reviewsPage} totalPages={reviewsTotalPages} onChange={setReviewsPage} />
          </>
        )}
      </div>
    </div>
  );
}
