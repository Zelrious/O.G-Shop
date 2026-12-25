import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth';
import {
  listingApi,
  ListingModerationModal,
  SellerListingItem,
  SellerProductSummary,
} from '../features/listing';
import { SellerUpgradePrompt } from '../features/listing/components/SellerUpgradePrompt';
import { ListingFeeDialog } from '../features/listing/components/ListingFeeDialog';
import { Alert, Button, ConfirmDialog, Select } from '../shared/components';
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

const TABS: Array<{ key: FilterTabKey; label: string }> = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'APPROVED_AWAITING_FEE', label: 'Đã duyệt, chờ phí' },
  { key: 'ACTIVE', label: 'Đang bán' },
  { key: 'PENDING', label: 'Chờ duyệt' },
  { key: 'DRAFT', label: 'Nháp và ẩn' },
  { key: 'SOLD', label: 'Đã bán' },
  { key: 'REJECTED', label: 'Bị từ chối' },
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
      setSuccessMessage('Tin đã lên chợ trở lại.');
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
      setSuccessMessage('Đã ẩn tin.');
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
      setSuccessMessage('Đã gửi tin đi duyệt.');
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

  if (!isSeller) return <SellerUpgradePrompt />;

  return (
    <>
      <div className="og-page-head">
        <h1 className="og-title-l">Tin đăng</h1>
        <Button onClick={() => navigate('/seller/listings/new')}><Icon name="plus" size={18} />Đăng bán</Button>
      </div>

      <EkycExpiryNotice status={ekycStatus} onRenew={() => navigate('/seller-verification')} />
      {successMessage && <Alert type="success">{successMessage}</Alert>}
      {error && (
        <Alert type="danger">{error}{' '}
          {products.length === 0 && <button type="button" className="og-link-button" onClick={() => { setIsLoading(true); setRefreshKey((k) => k + 1); }}>Thử lại</button>}
        </Alert>
      )}

      {products.length > 0 && <>
        <div className="og-tabs" role="tablist" aria-label="Lọc theo trạng thái tin">
          {TABS.map(({ key, label }) => (
            <button key={key} type="button" role="tab" aria-selected={activeTab === key} onClick={() => setActiveTab(key)}>
              {label} {tabCounts[key]}
            </button>
          ))}
        </div>
        <div className="og-listing-tools">
          <div className="og-listing-search">
            <Icon name="search" size={18} />
            <input type="text" className="og-input" placeholder="Tìm theo tên món hoặc nơi bán" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} aria-label="Tìm kiếm tin đăng" />
            {searchTerm && <button type="button" className="og-icon-button" aria-label="Xóa từ khóa tìm kiếm" onClick={() => setSearchTerm('')}><Icon name="close" size={16} /></button>}
          </div>
          <div className="og-listing-tools__sort">
            <Select label="Sắp xếp tin đăng" hideLabel value={sortBy} onChange={(val) => setSortBy(val as SortOption)} options={SORT_OPTIONS} />
          </div>
        </div>
      </>}

      {isLoading ? (
        <div className="og-loading" aria-busy="true" role="status"><div className="og-spinner" /><p>Đang tải tin đăng…</p></div>
      ) : products.length === 0 ? !error && (
        <div className="og-empty">
          <Icon name="tag" size={32} />
          <h2 className="og-title-s">Bạn chưa có tin đăng nào</h2>
          <p>Chụp vài tấm ảnh, quay một đoạn video ngắn là đăng được.</p>
          <Button onClick={() => navigate('/seller/listings/new')}>Đăng món đầu tiên</Button>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="og-empty">
          <Icon name="search" size={32} />
          <h2 className="og-title-s">Không có tin nào khớp</h2>
          <Button variant="outline" onClick={() => { setActiveTab('ALL'); setSearchTerm(''); }}>Xem tất cả tin</Button>
        </div>
      ) : (
        <div className="og-listing-list">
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
        title="Ẩn tin này?"
        message={
          hideConfirmTarget
            ? `Người mua sẽ không thấy "${hideConfirmTarget.title}" cho tới khi bạn đăng lại.`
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
            setSuccessMessage('Đã trả phí. Tin đang bán trên chợ.');
            setRefreshKey((n) => n + 1);
          }}
        />
      )}
    </>
  );
};
