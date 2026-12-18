import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth';
import {
  listingApi,
  ListingModerationModal,
  SellerListingItem,
  SellerProductSummary,
} from '../features/listing';
import { ListingFeeDialog } from '../features/listing/components/ListingFeeDialog';
import { Alert, ConfirmDialog, Select } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import { ekycApi, type EkycStatus } from '../features/verification/ekycApi';
import { EkycExpiryNotice } from '../features/verification/components/EkycExpiryNotice';

type FilterTabKey = 'ALL' | 'ACTIVE' | 'PENDING' | 'APPROVED_AWAITING_FEE' | 'DRAFT' | 'SOLD' | 'REJECTED';
type SortOption = 'newest' | 'oldest' | 'priceAsc' | 'priceDesc';

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'newest', label: 'Mới nhất' },
  { value: 'oldest', label: 'Cũ nhất' },
  { value: 'priceAsc', label: 'Giá tăng dần' },
  { value: 'priceDesc', label: 'Giá giảm dần' },
];

export const SellerListingsPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const isSeller = user?.roles.includes('SELLER') ?? false;

  const [products, setProducts] = useState<SellerProductSummary[]>([]);
  const [isLoading, setIsLoading] = useState(isSeller);
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [feeProductId, setFeeProductId] = useState<number | null>(null);
  const [moderationProduct, setModerationProduct] = useState<SellerProductSummary | null>(null);
  const [hideConfirmTarget, setHideConfirmTarget] = useState<SellerProductSummary | null>(null);

  // Filter & Search states
  const [activeTab, setActiveTab] = useState<FilterTabKey>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  // Hạn eKYC: hết hạn thì tin tạm ngưng bán; sắp hết hạn thì nhắc làm lại.
  const [ekycStatus, setEkycStatus] = useState<EkycStatus | null>(null);

  useEffect(() => {
    if (!isSeller) return;
    let ignore = false;
    ekycApi
      .getStatus()
      .then((data) => {
        if (!ignore) setEkycStatus(data);
      })
      .catch(() => {
        // Không chặn trang tin đăng nếu không tải được trạng thái eKYC.
      });
    return () => {
      ignore = true;
    };
  }, [isSeller]);

  useEffect(() => {
    if (!isSeller) {
      return;
    }
    let ignore = false;
    listingApi
      .getSellerProducts(0, 50)
      .then((data) => {
        if (!ignore) {
          setProducts(data.items);
          setError(null);
          setIsLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setError(err instanceof Error ? err.message : 'Không thể tải danh sách tin đăng.');
          setIsLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [isSeller, refreshKey]);

  const handlePublish = async (productId: number) => {
    setActionLoadingId(productId);
    setError(null);
    setSuccessMessage(null);
    try {
      await listingApi.publishProduct(productId);
      setSuccessMessage('Đăng bán sản phẩm thành công! Tin hiện đã hiển thị trên chợ.');
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể đăng bán sản phẩm.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleConfirmHide = async () => {
    if (!hideConfirmTarget) return;
    const targetId = hideConfirmTarget.productId;
    setActionLoadingId(targetId);
    setError(null);
    setSuccessMessage(null);
    try {
      await listingApi.hideProduct(targetId);
      setSuccessMessage('Đã ẩn tin đăng thành công.');
      setHideConfirmTarget(null);
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể ẩn tin đăng.');
      setHideConfirmTarget(null);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSubmitForReview = async (productId: number) => {
    setActionLoadingId(productId);
    setError(null);
    setSuccessMessage(null);
    try {
      await listingApi.submitProduct(productId);
      setSuccessMessage('Đã gửi tin đăng cho KTV kiểm duyệt thành công!');
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể gửi duyệt tin đăng. Hãy chắc chắn tin có đủ ít nhất 1 ảnh và 1 video.'
      );
    } finally {
      setActionLoadingId(null);
    }
  };

  // Status counts for filter tabs
  const tabCounts = useMemo(() => {
    return {
      ALL: products.length,
      ACTIVE: products.filter((p) => p.status === 'ACTIVE').length,
      PENDING: products.filter((p) => p.status === 'PENDING').length,
      APPROVED_AWAITING_FEE: products.filter((p) => p.status === 'APPROVED_AWAITING_FEE').length,
      DRAFT: products.filter((p) => p.status === 'DRAFT' || p.status === 'HIDDEN').length,
      SOLD: products.filter((p) => p.status === 'SOLD').length,
      REJECTED: products.filter((p) => p.status === 'REJECTED').length,
    };
  }, [products]);

  // Filtered & sorted products list
  const filteredProducts = useMemo(() => {
    let result = [...products];

    if (activeTab === 'ACTIVE') {
      result = result.filter((p) => p.status === 'ACTIVE');
    } else if (activeTab === 'APPROVED_AWAITING_FEE') {
      result = result.filter((p) => p.status === 'APPROVED_AWAITING_FEE');
    } else if (activeTab === 'PENDING') {
      result = result.filter((p) => p.status === 'PENDING');
    } else if (activeTab === 'DRAFT') {
      result = result.filter((p) => p.status === 'DRAFT' || p.status === 'HIDDEN');
    } else if (activeTab === 'SOLD') {
      result = result.filter((p) => p.status === 'SOLD');
    } else if (activeTab === 'REJECTED') {
      result = result.filter((p) => p.status === 'REJECTED');
    }

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase().trim();
      result = result.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          (p.location && p.location.toLowerCase().includes(q))
      );
    }

    result.sort((a, b) => {
      if (sortBy === 'newest') return b.productId - a.productId;
      if (sortBy === 'oldest') return a.productId - b.productId;
      if (sortBy === 'priceAsc') return a.listedPrice - b.listedPrice;
      if (sortBy === 'priceDesc') return b.listedPrice - a.listedPrice;
      return 0;
    });

    return result;
  }, [products, activeTab, searchTerm, sortBy]);

  // If user does not have SELLER role
  if (!isSeller) {
    return (
      <div className="og-seller-upgrade-prompt">
        <div className="og-seller-upgrade-prompt__icon">
          <Icon name="store" style={{ width: '1em', height: '1em' }} />
        </div>
        <h1 className="og-seller-upgrade-prompt__title">Kích hoạt quyền Người bán</h1>
        <p className="og-seller-upgrade-prompt__desc">
          Tài khoản của bạn hiện là Người mua (Buyer). Để đăng bán món đồ cũ và quản lý tin đăng trên O.G Shop,
          bạn cần kích hoạt quyền Người bán.
        </p>
        <Link to="/seller-verification" className="og-button og-button--primary">
          Kích hoạt quyền Người bán ngay
        </Link>
      </div>
    );
  }

  return (
    <div className="og-seller-listings-page">
      {/* 1. Page Header */}
      <div className="og-seller-listings-page__header">
        <div>
          <h1 className="og-seller-listings-page__title">Tin đăng của tôi</h1>
          <p className="og-seller-listings-page__subtitle">
            Bấm trực tiếp vào tin để xem chi tiết hoặc kiểm tra kết quả xét duyệt.
          </p>
        </div>
        <button
          type="button"
          className="og-button og-button--primary og-seller-btn-primary-cta"
          onClick={() => navigate('/seller/listings/new')}
        >
          <span aria-hidden="true">
            <Icon name="plus" size={16} />
          </span>
          <span>Đăng tin mới</span>
        </button>
      </div>

      <EkycExpiryNotice status={ekycStatus} onRenew={() => navigate('/seller-verification')} />

      {successMessage && (
        <div style={{ marginBottom: '12px' }}>
          <Alert type="success">{successMessage}</Alert>
        </div>
      )}

      {error && (
        <div style={{ marginBottom: '12px' }}>
          <Alert type="danger">{error}</Alert>
        </div>
      )}

      {/* 2. Filter Tabs Strip */}
      <div className="og-seller-filter-tabs" role="tablist" aria-label="Lọc theo trạng thái tin">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ALL'}
          className={`og-seller-tab-btn ${activeTab === 'ALL' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('ALL')}
        >
          <span>Tất cả</span>
          <span className="og-seller-tab-count">{tabCounts.ALL}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'APPROVED_AWAITING_FEE'}
          className={`og-seller-tab-btn ${activeTab === 'APPROVED_AWAITING_FEE' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('APPROVED_AWAITING_FEE')}
        >
          <span>Đã duyệt, chờ phí</span>
          <span className="og-seller-tab-count">{tabCounts.APPROVED_AWAITING_FEE}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ACTIVE'}
          className={`og-seller-tab-btn ${activeTab === 'ACTIVE' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('ACTIVE')}
        >
          <span>Đang bán</span>
          <span className="og-seller-tab-count">{tabCounts.ACTIVE}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'PENDING'}
          className={`og-seller-tab-btn ${activeTab === 'PENDING' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('PENDING')}
        >
          <span>Chờ duyệt</span>
          <span className="og-seller-tab-count">{tabCounts.PENDING}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'DRAFT'}
          className={`og-seller-tab-btn ${activeTab === 'DRAFT' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('DRAFT')}
        >
          <span>Bản nháp &amp; Ẩn</span>
          <span className="og-seller-tab-count">{tabCounts.DRAFT}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'SOLD'}
          className={`og-seller-tab-btn ${activeTab === 'SOLD' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('SOLD')}
        >
          <span>Đã bán</span>
          <span className="og-seller-tab-count">{tabCounts.SOLD}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'REJECTED'}
          className={`og-seller-tab-btn ${activeTab === 'REJECTED' ? 'og-seller-tab-btn--active' : ''}`}
          onClick={() => setActiveTab('REJECTED')}
        >
          <span>Bị từ chối</span>
          <span className="og-seller-tab-count">{tabCounts.REJECTED}</span>
        </button>
      </div>

      {/* 3. Search & Sort Toolbar */}
      {products.length > 0 && (
        <div className="og-seller-toolbar">
          <div className="og-seller-search-box">
            <span className="og-seller-search-icon" aria-hidden="true">
              <Icon name="search" size={16} />
            </span>
            <input
              type="text"
              className="og-seller-search-input"
              placeholder="Tìm kiếm theo tên sản phẩm hoặc địa điểm..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Tìm kiếm tin đăng"
            />
            {searchTerm && (
              <button
                type="button"
                className="og-seller-search-clear"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setSearchTerm('')}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>

          <div className="og-seller-sort-wrap">
            <span className="og-seller-sort-label">Sắp xếp:</span>
            <div className="og-seller-sort-control">
              <Select
                label="Sắp xếp tin đăng"
                hideLabel
                size="md"
                value={sortBy}
                onChange={(val) => setSortBy(val as SortOption)}
                options={SORT_OPTIONS}
              />
            </div>
          </div>
        </div>
      )}

      {/* 4. Product Listings List / Empty State */}
      {isLoading ? (
        <div className="og-detail-loading" aria-busy="true">
          <div className="og-spinner" />
          <p>Đang tải danh sách tin đăng...</p>
        </div>
      ) : products.length === 0 ? (
        <div className="og-empty-state">
          <div className="og-empty-state__icon">
            <Icon name="file" style={{ width: '1em', height: '1em' }} />
          </div>
          <h2 className="og-empty-state__title">Bạn chưa có tin đăng nào</h2>
          <p className="og-empty-state__desc">
            Hãy bắt đầu đăng bán những món đồ bạn không còn dùng tới để kết nối với người mua trên O.G Shop!
          </p>
          <button
            type="button"
            className="og-button og-button--primary og-seller-btn-primary-cta"
            onClick={() => navigate('/seller/listings/new')}
          >
            <span aria-hidden="true">
              <Icon name="plus" size={15} />
            </span>
            <span>Đăng tin đầu tiên</span>
          </button>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="og-empty-state" style={{ padding: '40px 20px' }}>
          <div className="og-empty-state__icon" style={{ fontSize: '2.2rem' }}>
            <Icon name="search" style={{ width: '1em', height: '1em' }} />
          </div>
          <h2 className="og-empty-state__title" style={{ fontSize: '1.05rem' }}>
            Không tìm thấy tin đăng phù hợp
          </h2>
          <p className="og-empty-state__desc">
            Thử thay đổi từ khóa tìm kiếm hoặc chọn tab trạng thái khác.
          </p>
          <button
            type="button"
            className="og-button og-button--secondary og-button--sm"
            onClick={() => {
              setActiveTab('ALL');
              setSearchTerm('');
            }}
          >
            Xem tất cả tin đăng
          </button>
        </div>
      ) : (
        <div className="og-seller-listings-list">
          {filteredProducts.map((p) => (
            <SellerListingItem
              key={p.productId}
              product={p}
              onPayFee={setFeeProductId}
              onOpenModeration={setModerationProduct}
              onPublish={handlePublish}
              onHide={(productId) => {
                const found = products.find((item) => item.productId === productId) ?? null;
                setHideConfirmTarget(found);
              }}
              onSubmitForReview={handleSubmitForReview}
              isActionLoading={actionLoadingId === p.productId}
            />
          ))}
        </div>
      )}

      {moderationProduct && (
        <ListingModerationModal
          product={moderationProduct}
          isActionLoading={actionLoadingId === moderationProduct.productId}
          onClose={() => setModerationProduct(null)}
          onEdit={(productId) => {
            setModerationProduct(null);
            navigate(`/seller/listings/${productId}/edit`);
          }}
          onViewLive={(productId) => {
            setModerationProduct(null);
            navigate(`/products/${productId}`);
          }}
          onPayFee={setFeeProductId}
          onSubmitForReview={handleSubmitForReview}
          onPublish={handlePublish}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(hideConfirmTarget)}
        title="Ẩn tin đăng khỏi chợ"
        message={
          hideConfirmTarget
            ? `Bạn có chắc chắn muốn ẩn tin đăng "${hideConfirmTarget.title}"? Người mua sẽ không còn thấy tin này trên chợ cho tới khi bạn đăng lại.`
            : ''
        }
        confirmText="Ẩn tin đăng"
        cancelText="Hủy"
        variant="danger"
        isLoading={Boolean(hideConfirmTarget && actionLoadingId === hideConfirmTarget.productId)}
        onConfirm={() => void handleConfirmHide()}
        onCancel={() => {
          if (actionLoadingId === null) setHideConfirmTarget(null);
        }}
      />

      {feeProductId !== null && (
        <ListingFeeDialog
          productId={feeProductId}
          onClose={() => setFeeProductId(null)}
          onPaid={() => {
            setFeeProductId(null);
            setSuccessMessage('Đã xác nhận phí mô phỏng. Tin đăng đã mở bán.');
            setRefreshKey((n) => n + 1);
          }}
        />
      )}
    </div>
  );
};
