import { Icon } from '../shared/components/Icon/Icon';
import React, { useState, useEffect, useMemo, useContext } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCart, type CartItemLiveSnapshot } from '../shared/context';
import { AuthContext } from '../features/auth/context';

const CONDITION_MAP: Record<string, string> = {
  LIKE_NEW: 'Như mới',
  GOOD: 'Khá tốt',
  FAIR: 'Chấp nhận được',
  POOR: 'Có hao mòn',
  FOR_PARTS: 'Lấy linh kiện',
};

export const CART_CHECKOUT_SELECTION_KEY = 'og_cart_checkout_selection';

function isItemUnavailable(snap?: CartItemLiveSnapshot): boolean {
  return snap?.status === 'OUT_OF_STOCK' || snap?.status === 'UNAVAILABLE' || snap?.status === 'BLOCKED';
}

export const CartPage: React.FC = () => {
  const {
    items,
    totalCount,
    ownerKey,
    isCartReady,
    isSyncing,
    liveByProductId,
    refreshStatus,
    refreshError,
    mutationError,
    canRetryMutation,
    importNotice,
    dismissImportNotice,
    clearMutationError,
    retryLastMutation,
    updateQuantity,
    removeFromCart,
    clearCart,
    refreshCartItems,
    acknowledgePriceChange,
    syncQuantityToStock,
  } = useCart();
  const authContext = useContext(AuthContext);
  const currentAccountId = authContext?.user?.userId ?? 'guest';
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const highlightedProductId = useMemo(() => {
    const raw = searchParams.get('highlightProductId');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [searchParams]);

  // State: các sản phẩm được chọn (reset ngay khi đổi tài khoản / đăng xuất)
  const [selectedProductIds, setSelectedProductIds] = useState<Set<number>>(
    () => new Set(items.map((i) => i.productId))
  );

  // Reset lựa chọn mỗi khi đổi chủ sở hữu giỏ hàng (ownerKey)
  useEffect(() => {
    setSelectedProductIds(new Set(items.map((i) => i.productId)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey]);

  // Tự động tải lại giỏ hàng từ DB và kiểm tra giá/tồn khi mở trang giỏ hoặc khi đổi tài khoản
  useEffect(() => {
    if (!isCartReady) return;
    void refreshCartItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCartReady, ownerKey]);

  // Đồng bộ lựa chọn khi danh sách món hoặc trạng thái khả dụng thay đổi (bỏ chọn món hết hàng/ngừng bán nhưng giữ trong giỏ)
  useEffect(() => {
    setSelectedProductIds((prev) => {
      const next = new Set<number>();
      const availableItems = items.filter((item) => !isItemUnavailable(liveByProductId[item.productId]));
      for (const item of availableItems) {
        if (prev.has(item.productId) || prev.size === 0) {
          next.add(item.productId);
        }
      }
      return next;
    });
  }, [items, liveByProductId]);

  const selectableItems = useMemo(
    () => items.filter((item) => !isItemUnavailable(liveByProductId[item.productId])),
    [items, liveByProductId]
  );

  const selectedItems = useMemo(
    () => selectableItems.filter((item) => selectedProductIds.has(item.productId)),
    [selectableItems, selectedProductIds]
  );

  const selectedCount = selectedItems.length;

  const getEffectiveUnitPrice = (productId: number, fallbackPrice: number): number => {
    const snap = liveByProductId[productId];
    return snap && snap.livePrice !== null ? snap.livePrice : fallbackPrice || 0;
  };

  const selectedAmount = useMemo(
    () =>
      selectedItems.reduce(
        (sum, item) => sum + getEffectiveUnitPrice(item.productId, item.price) * Math.max(1, item.quantity ?? 1),
        0
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedItems, liveByProductId]
  );

  const affectedSelectedIssues = useMemo(() => {
    const insufficient: number[] = [];
    const priceChanged: number[] = [];
    for (const item of selectedItems) {
      const snap = liveByProductId[item.productId];
      if (!snap || isItemUnavailable(snap)) continue;
      const qty = Math.max(1, item.quantity ?? 1);
      if (snap.quantityAvailable > 0 && qty > snap.quantityAvailable) {
        insufficient.push(item.productId);
      } else if ((snap.livePrice !== null && snap.livePrice !== item.price) || snap.returnPolicyChanged) {
        priceChanged.push(item.productId);
      }
    }
    return { insufficient, priceChanged };
  }, [selectedItems, liveByProductId]);

  const unavailableItems = useMemo(
    () => items.filter((item) => isItemUnavailable(liveByProductId[item.productId])),
    [items, liveByProductId]
  );

  const hasBlockingCheckoutIssue =
    selectedCount === 0 ||
    isSyncing ||
    refreshStatus === 'loading' ||
    refreshStatus === 'error' ||
    affectedSelectedIssues.insufficient.length > 0 ||
    affectedSelectedIssues.priceChanged.length > 0;

  const isAllSelected = selectableItems.length > 0 && selectedCount === selectableItems.length;

  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedProductIds(new Set());
    } else {
      setSelectedProductIds(new Set(selectableItems.map((i) => i.productId)));
    }
  };

  const handleToggleItem = (productId: number) => {
    if (isItemUnavailable(liveByProductId[productId])) return;
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const handleDeleteSelected = () => {
    if (selectedCount === 0) return;
    if (window.confirm(`Bạn có chắc muốn xóa ${selectedCount} món đồ đã chọn khỏi giỏ hàng?`)) {
      void (async () => {
        for (const i of selectedItems) {
          await removeFromCart(i.productId);
        }
        setSelectedProductIds(new Set());
      })();
    }
  };

  const handleCheckoutSelected = () => {
    if (hasBlockingCheckoutIssue) return;
    if (selectedCount === 1 && Math.max(1, selectedItems[0].quantity ?? 1) === 1) {
      navigate(`/checkout?productId=${selectedItems[0].productId}`);
      return;
    }
    const selectionPayload = selectedItems.map((item) => {
      const snap = liveByProductId[item.productId];
      return {
        productId: item.productId,
        quantity: Math.max(1, item.quantity ?? 1),
        expectedUnitPrice: getEffectiveUnitPrice(item.productId, item.price),
        expectedReturnAllowed: snap?.returnAllowed ?? item.returnAllowed ?? null,
        title: snap?.title || item.title,
      };
    });
    try {
      sessionStorage.setItem(
        CART_CHECKOUT_SELECTION_KEY,
        JSON.stringify({ accountId: currentAccountId, items: selectionPayload })
      );
    } catch {
      // ignore storage errors
    }
    navigate('/checkout?mode=cart', { state: { cartSelection: selectionPayload } });
  };

  const formatPrice = (price: number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(price);

  return (
    <div className="og-cart-page" style={{ maxWidth: '1140px', margin: '0 auto', padding: '24px 16px 60px' }}>
      {/* Breadcrumb & Navigation */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem', color: 'var(--og-color-text-muted)', marginBottom: '16px' }}>
        <Link to="/" style={{ color: 'var(--og-color-text-secondary)', textDecoration: 'none' }}>
          Trang chủ
        </Link>
        <span>/</span>
        <span style={{ color: 'var(--og-color-text-primary)', fontWeight: 600 }}>Giỏ hàng</span>
      </div>

      {/* Page Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 800, margin: '0 0 6px', color: 'var(--og-color-text-primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span>Giỏ Hàng Của Bạn</span>
            {totalCount > 0 && (
              <span style={{ fontSize: '0.9rem', fontWeight: 700, padding: '2px 10px', borderRadius: '12px', background: 'var(--og-color-primary-light)', color: 'var(--og-color-primary)' }}>
                {totalCount} món
              </span>
            )}
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Giỏ hàng gắn riêng theo tài khoản của bạn. Thêm vào giỏ chưa giữ hàng hay cố định giá; hệ thống tự kiểm lại giá và tồn kho khi mở giỏ.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {totalCount > 0 && (
            <button
              type="button"
              className="og-button og-button--outline og-button--sm"
              onClick={() => void refreshCartItems()}
              disabled={refreshStatus === 'loading'}
            >
              {refreshStatus === 'loading' ? 'Đang kiểm tra giá & tồn…' : 'Kiểm tra lại giá & tồn'}
            </button>
          )}
          <Link
            to="/orders"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 16px',
              borderRadius: 'var(--og-radius-md)',
              border: '1px solid var(--og-color-border)',
              background: 'var(--og-color-surface)',
              color: 'var(--og-color-text-primary)',
              fontSize: '0.88rem',
              fontWeight: 600,
              textDecoration: 'none',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            <span><Icon name="package" style={{ width: '1em', height: '1em' }} /></span>
            <span>Xem các đơn đã mua</span>
          </Link>
        </div>
      </div>

      {/* Syncing Status Banner */}
      {isSyncing && (
        <div
          role="status"
          data-testid="cart-syncing-banner"
          style={{
            padding: '10px 16px',
            marginBottom: '14px',
            borderRadius: 'var(--og-radius-md)',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            color: '#1e40af',
            fontSize: '0.88rem',
            fontWeight: 600,
          }}
        >
          Đang đồng bộ thay đổi giỏ hàng với máy chủ…
        </div>
      )}

      {/* Mutation Error Banner with Idempotent Retry */}
      {mutationError && (
        <div
          role="alert"
          data-testid="cart-mutation-error"
          style={{
            padding: '14px 18px',
            marginBottom: '16px',
            borderRadius: 'var(--og-radius-md)',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong>Chưa đồng bộ được thao tác giỏ hàng:</strong> {mutationError}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {canRetryMutation && (
              <button
                type="button"
                className="og-button og-button--primary og-button--sm"
                data-testid="cart-retry-mutation-btn"
                onClick={() => void retryLastMutation()}
                disabled={isSyncing}
              >
                Thử lại
              </button>
            )}
            <button
              type="button"
              className="og-button og-button--outline og-button--sm"
              onClick={clearMutationError}
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* Local Cart One-Time Import Summary */}
      {importNotice && (
        <div
          role="status"
          data-testid="cart-import-notice"
          style={{
            padding: '14px 18px',
            marginBottom: '16px',
            borderRadius: 'var(--og-radius-md)',
            background: '#f0fdf4',
            border: '1px solid #bbf7d0',
            color: '#166534',
            fontSize: '0.88rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <strong>Đã đồng bộ giỏ hàng lưu cục bộ vào tài khoản:</strong>{' '}
              {importNotice.importedCount > 0 && `${importNotice.importedCount} món đã nhập. `}
              {importNotice.adjustedCount > 0 && `${importNotice.adjustedCount} món đã điều chỉnh số lượng theo tồn kho. `}
              {importNotice.rejectedCount > 0 && `${importNotice.rejectedCount} món bị từ chối do không còn đủ điều kiện mua.`}
            </div>
            <button
              type="button"
              className="og-button og-button--outline og-button--sm"
              onClick={dismissImportNotice}
            >
              Đã hiểu
            </button>
          </div>
          {importNotice.outcomes.some((o) => o.status !== 'IMPORTED') && (
            <ul style={{ margin: '8px 0 0 18px', padding: 0 }}>
              {importNotice.outcomes
                .filter((o) => o.status !== 'IMPORTED')
                .map((o) => (
                  <li key={o.productId}>
                    Sản phẩm #{o.productId}: {o.message}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {/* API Error Banner */}
      {refreshStatus === 'error' && refreshError && (
        <div
          role="alert"
          data-testid="cart-refresh-error"
          style={{
            padding: '14px 18px',
            marginBottom: '18px',
            borderRadius: 'var(--og-radius-md)',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong>Chưa kiểm tra được giá và tồn kho hiện tại:</strong> {refreshError}
          </div>
          <button
            type="button"
            className="og-button og-button--outline og-button--sm"
            onClick={() => void refreshCartItems()}
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Summary Notice for Changed/Unavailable Items */}
      {refreshStatus === 'ready' &&
        (unavailableItems.length > 0 ||
          affectedSelectedIssues.insufficient.length > 0 ||
          affectedSelectedIssues.priceChanged.length > 0) && (
          <div
            role="status"
            data-testid="cart-validation-summary"
            style={{
              padding: '12px 16px',
              marginBottom: '18px',
              borderRadius: 'var(--og-radius-md)',
              background: '#fffbeb',
              border: '1px solid #fde68a',
              color: '#92400e',
              fontSize: '0.88rem',
              lineHeight: 1.5,
            }}
          >
            <strong>Một số sản phẩm trong giỏ vừa có thay đổi:</strong>{' '}
            {affectedSelectedIssues.priceChanged.length > 0 &&
              `${affectedSelectedIssues.priceChanged.length} món thay đổi giá. `}
            {affectedSelectedIssues.insufficient.length > 0 &&
              `${affectedSelectedIssues.insufficient.length} món có tồn kho thấp hơn số lượng bạn chọn. `}
            {unavailableItems.length > 0 &&
              `${unavailableItems.length} món đã hết hàng hoặc không còn mở bán (vẫn được giữ trong giỏ để bạn xem và gỡ).`}
          </div>
        )}

      {/* Escrow Guarantee Banner */}
      <div
        style={{
          background: 'linear-gradient(135deg, rgba(29, 77, 56, 0.08) 0%, rgba(212, 160, 23, 0.08) 100%)',
          border: '1px solid rgba(29, 77, 56, 0.2)',
          borderRadius: 'var(--og-radius-md)',
          padding: '14px 18px',
          marginBottom: '24px',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <span style={{ fontSize: '1.5rem' }}><Icon name="shield" style={{ width: '1em', height: '1em' }} /></span>
        <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-primary)', lineHeight: 1.45 }}>
          <strong>Bảo vệ ký quỹ 100% O.G Escrow:</strong> Tiền của bạn chỉ được chuyển cho người bán sau khi bạn đã nhận hàng và xác nhận món đồ đúng mô tả.
        </div>
      </div>

      {!isCartReady ? (
        <div role="status" style={{ padding: 40, textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
          Đang tải giỏ hàng theo phiên đăng nhập…
        </div>
      ) : totalCount === 0 ? (
        /* Empty State */
        <div
          data-testid="cart-empty-state"
          style={{
            textAlign: 'center',
            padding: '80px 20px',
            background: 'var(--og-color-surface)',
            borderRadius: 'var(--og-radius-lg)',
            border: '1px dashed var(--og-color-border)',
          }}
        >
          <div style={{ fontSize: '4rem', marginBottom: '16px' }}><Icon name="cart" style={{ width: '1em', height: '1em' }} /></div>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 700, margin: '0 0 8px', color: 'var(--og-color-text-primary)' }}>
            Giỏ hàng của bạn đang trống
          </h2>
          <p style={{ margin: '0 0 24px', color: 'var(--og-color-text-secondary)', fontSize: '0.95rem', maxWidth: '480px', marginLeft: 'auto', marginRight: 'auto' }}>
            Bạn chưa thêm món đồ nào vào giỏ. Hãy ghé qua Chợ Đồ Cũ để tìm kiếm những món đồ chất lượng với giá tốt!
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <Link
              to="/marketplace"
              className="og-button og-button--primary"
              style={{ textDecoration: 'none', padding: '10px 24px' }}
            >
              Khám phá Chợ Đồ Cũ
            </Link>
            <Link
              to="/orders"
              className="og-button og-button--ghost"
              style={{ textDecoration: 'none', padding: '10px 20px' }}
            >
              Xem đơn hàng đã mua
            </Link>
          </div>
        </div>
      ) : (
        /* Cart Contents */
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: '24px', alignItems: 'start' }}>
            {/* Items Column */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Select All & Batch Actions Bar */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  background: 'var(--og-color-surface)',
                  borderRadius: 'var(--og-radius-md)',
                  border: '1px solid var(--og-color-border)',
                }}
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontSize: '0.92rem', fontWeight: 600, color: 'var(--og-color-text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    disabled={selectableItems.length === 0}
                    onChange={handleToggleSelectAll}
                    style={{ width: '18px', height: '18px', accentColor: 'var(--og-color-primary)', cursor: selectableItems.length === 0 ? 'not-allowed' : 'pointer' }}
                  />
                  <span>Chọn tất cả khả dụng ({selectableItems.length} / {totalCount} món)</span>
                </label>

                {selectedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#ef4444',
                      fontSize: '0.85rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <span>Xóa các món đã chọn ({selectedCount})</span>
                  </button>
                )}
              </div>

              {items.map((item) => {
                const snap = liveByProductId[item.productId];
                const unavailable = isItemUnavailable(snap);
                const isHighlighted = highlightedProductId === item.productId;
                const qty = Math.max(1, item.quantity ?? 1);
                const livePrice = getEffectiveUnitPrice(item.productId, item.price);
                const priceChanged = Boolean(snap && snap.livePrice !== null && snap.livePrice !== item.price);
                const insufficientStock = Boolean(
                  snap && !unavailable && snap.quantityAvailable > 0 && qty > snap.quantityAvailable
                );
                const effectiveMaxQty =
                  snap && snap.quantityAvailable > 0
                    ? snap.quantityAvailable
                    : item.maxQuantity ?? null;

                return (
                  <div
                    key={item.productId}
                    data-testid={`cart-item-${item.productId}`}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                      padding: '16px',
                      background: unavailable ? '#f8fafc' : 'var(--og-color-surface)',
                      opacity: unavailable ? 0.85 : 1,
                      borderRadius: 'var(--og-radius-md)',
                      border: isHighlighted
                        ? '2px solid #d97706'
                        : unavailable || insufficientStock
                          ? '1px solid #f87171'
                          : priceChanged
                            ? '1px solid #f59e0b'
                            : selectedProductIds.has(item.productId)
                              ? '1px solid var(--og-color-primary)'
                              : '1px solid var(--og-color-border)',
                      boxShadow: isHighlighted
                        ? '0 0 0 3px rgba(217, 119, 6, 0.18)'
                        : '0 2px 8px rgba(0,0,0,0.03)',
                      transition: 'border-color 0.15s ease',
                    }}
                  >
                    {/* Item Selection Checkbox */}
                    <label style={{ display: 'flex', alignItems: 'center', cursor: unavailable ? 'not-allowed' : 'pointer', flexShrink: 0 }}>
                      <input
                        type="checkbox"
                        checked={!unavailable && selectedProductIds.has(item.productId)}
                        disabled={unavailable}
                        onChange={() => handleToggleItem(item.productId)}
                        aria-label={`Chọn sản phẩm ${item.title}`}
                        style={{ width: '18px', height: '18px', accentColor: 'var(--og-color-primary)', cursor: unavailable ? 'not-allowed' : 'pointer' }}
                      />
                    </label>

                    {/* Thumbnail */}
                    <Link
                      to={`/products/${item.productId}`}
                      style={{
                        width: '90px',
                        height: '90px',
                        borderRadius: 'var(--og-radius-sm)',
                        overflow: 'hidden',
                        flexShrink: 0,
                        background: 'var(--og-color-bg-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <span style={{ fontSize: '2rem' }}><Icon name="package" style={{ width: '1em', height: '1em' }} /></span>
                      )}
                    </Link>

                    {/* Details */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: 'var(--og-color-primary-light)',
                            color: 'var(--og-color-primary)',
                            fontWeight: 600,
                          }}
                        >
                          {CONDITION_MAP[item.condition] || item.condition}
                        </span>
                        {snap && !unavailable && (
                          <span style={{ fontSize: '0.76rem', color: 'var(--og-color-text-secondary)' }}>
                            Còn <strong>{snap.quantityAvailable}</strong> sản phẩm
                          </span>
                        )}
                        {item.location && (
                          <span style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>
                            {item.location}
                          </span>
                        )}
                      </div>

                      <Link
                        to={`/products/${item.productId}`}
                        style={{
                          fontSize: '1rem',
                          fontWeight: 700,
                          color: 'var(--og-color-text-primary)',
                          textDecoration: 'none',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                          marginBottom: '6px',
                        }}
                      >
                        {snap?.title || item.title}
                      </Link>

                      {item.sellerName && (
                        <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)', marginBottom: '8px' }}>
                          Người bán: <strong>{item.sellerName}</strong>
                        </div>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                          <div style={{ fontSize: '1.15rem', fontWeight: 800, color: unavailable ? '#64748b' : 'var(--og-color-primary)' }}>
                            {formatPrice(livePrice * qty)}
                          </div>
                          {priceChanged && (
                            <span style={{ fontSize: '0.84rem', color: '#94a3b8', textDecoration: 'line-through' }}>
                              {formatPrice(item.price * qty)}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '1px solid var(--og-color-border)', borderRadius: '8px', padding: '2px 6px' }}>
                          <button
                            type="button"
                            aria-label={`Giảm số lượng ${item.title}`}
                            disabled={unavailable || qty <= 1}
                            onClick={() => updateQuantity(item.productId, Math.max(1, qty - 1))}
                            style={{ border: 'none', background: 'none', cursor: unavailable || qty <= 1 ? 'not-allowed' : 'pointer', fontWeight: 700, padding: '0 4px', opacity: unavailable || qty <= 1 ? 0.4 : 1 }}
                          >
                            −
                          </button>
                          <span data-testid={`cart-qty-${item.productId}`} style={{ fontSize: '0.88rem', fontWeight: 700, minWidth: '20px', textAlign: 'center' }}>
                            {qty}
                          </span>
                          <button
                            type="button"
                            aria-label={`Tăng số lượng ${item.title}`}
                            disabled={unavailable || (effectiveMaxQty !== null && qty >= effectiveMaxQty)}
                            onClick={() => updateQuantity(item.productId, qty + 1)}
                            style={{ border: 'none', background: 'none', cursor: unavailable || (effectiveMaxQty !== null && qty >= effectiveMaxQty) ? 'not-allowed' : 'pointer', fontWeight: 700, padding: '0 4px', opacity: unavailable || (effectiveMaxQty !== null && qty >= effectiveMaxQty) ? 0.4 : 1 }}
                          >
                            +
                          </button>
                        </div>

                        {(snap?.returnAllowed ?? item.returnAllowed) !== undefined && (
                          <span style={{ fontSize: '0.75rem', fontWeight: 600, padding: '2px 8px', borderRadius: '999px', background: (snap?.returnAllowed ?? item.returnAllowed) ? 'rgba(22,163,74,0.12)' : 'rgba(234,88,12,0.12)', color: (snap?.returnAllowed ?? item.returnAllowed) ? '#15803d' : '#c2410c' }}>
                            {(snap?.returnAllowed ?? item.returnAllowed) ? 'Cho phép trả hàng' : 'Không cho trả hàng'}
                          </span>
                        )}
                      </div>

                      {/* Per-item Live Validation Banners */}
                      {unavailable && (
                        <div
                          data-testid={`cart-issue-${item.productId}`}
                          style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: '#fee2e2', color: '#991b1b', fontSize: '0.82rem', fontWeight: 600 }}
                        >
                          {snap?.status === 'OUT_OF_STOCK'
                            ? 'Sản phẩm đã hết hàng. Bạn có thể gỡ khỏi giỏ.'
                            : 'Tin đăng không còn mở bán (đã ẩn, đã bán hoặc bị gỡ). Bạn có thể xem và gỡ khỏi giỏ.'}
                        </div>
                      )}

                      {insufficientStock && snap && (
                        <div
                          data-testid={`cart-issue-${item.productId}`}
                          style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: '#fee2e2', color: '#991b1b', fontSize: '0.82rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}
                        >
                          <span>
                            <strong>Tồn kho giảm:</strong> Chỉ còn <strong>{snap.quantityAvailable}</strong> sản phẩm (đang chọn {qty}).
                          </span>
                          <button
                            type="button"
                            className="og-button og-button--outline og-button--sm"
                            onClick={() => syncQuantityToStock(item.productId)}
                          >
                            Giảm về {snap.quantityAvailable}
                          </button>
                        </div>
                      )}

                      {priceChanged && !unavailable && snap && snap.livePrice !== null && (
                        <div
                          data-testid={`cart-price-changed-${item.productId}`}
                          style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: '#fef3c7', color: '#92400e', fontSize: '0.82rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}
                        >
                          <span>
                            <strong>Giá đã thay đổi:</strong> {formatPrice(item.price)} → <strong>{formatPrice(snap.livePrice)}</strong> / món.
                          </span>
                          <button
                            type="button"
                            className="og-button og-button--outline og-button--sm"
                            onClick={() => acknowledgePriceChange(item.productId)}
                          >
                            Xác nhận giá mới
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Item Actions */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flexShrink: 0 }}>
                      <button
                        type="button"
                        className="og-button og-button--primary og-button--sm"
                        disabled={unavailable || insufficientStock || priceChanged || refreshStatus === 'error'}
                        onClick={() => navigate(`/checkout?productId=${item.productId}`)}
                        style={{ whiteSpace: 'nowrap', opacity: unavailable || insufficientStock || priceChanged || refreshStatus === 'error' ? 0.5 : 1 }}
                      >
                        Mua ngay
                      </button>
                      <button
                        type="button"
                        className="og-button og-button--ghost og-button--sm"
                        onClick={() => removeFromCart(item.productId)}
                        style={{ color: '#ef4444', borderColor: 'transparent' }}
                        title="Xóa khỏi giỏ hàng"
                      >
                        ✕ Bỏ món này
                      </button>
                    </div>
                  </div>
                );
              })}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                <Link
                  to="/marketplace"
                  style={{ fontSize: '0.88rem', color: 'var(--og-color-primary)', textDecoration: 'none', fontWeight: 600 }}
                >
                  ← Tiếp tục tìm kiếm đồ cũ
                </Link>
                <button
                  type="button"
                  onClick={clearCart}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--og-color-text-muted)',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  Xóa tất cả ({totalCount})
                </button>
              </div>
            </div>

            {/* Cart Summary Card */}
            <div
              style={{
                background: 'var(--og-color-surface)',
                borderRadius: 'var(--og-radius-lg)',
                border: '1px solid var(--og-color-border)',
                padding: '20px',
                boxShadow: '0 4px 14px rgba(0,0,0,0.04)',
                position: 'sticky',
                top: '90px',
              }}
            >
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: '0 0 16px', color: 'var(--og-color-text-primary)' }}>
                Tóm tắt giỏ hàng
              </h2>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px', fontSize: '0.9rem', color: 'var(--og-color-text-secondary)' }}>
                <span>Đã chọn:</span>
                <span style={{ fontWeight: 700, color: selectedCount > 0 ? 'var(--og-color-primary)' : 'var(--og-color-text-muted)' }}>
                  {selectedCount} / {totalCount} món đồ
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '16px', fontSize: '0.9rem', color: 'var(--og-color-text-secondary)' }}>
                <span>Phí vận chuyển:</span>
                <span style={{ color: 'var(--og-color-text-muted)' }}>Tính khi thanh toán</span>
              </div>

              <div
                style={{
                  borderTop: '1px solid var(--og-color-border)',
                  paddingTop: '14px',
                  marginBottom: '20px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                }}
              >
                <span style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--og-color-text-primary)' }}>Tổng tiền tham khảo:</span>
                <span data-testid="cart-reference-total" style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--og-color-primary)' }}>
                  {formatPrice(selectedAmount)}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <button
                  type="button"
                  data-testid="cart-checkout-btn"
                  className="og-button og-button--primary"
                  disabled={hasBlockingCheckoutIssue}
                  onClick={handleCheckoutSelected}
                  style={{
                    width: '100%',
                    height: '46px',
                    fontSize: '1rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    boxShadow: !hasBlockingCheckoutIssue ? '0 4px 12px rgba(0,0,0,0.15)' : 'none',
                    cursor: !hasBlockingCheckoutIssue ? 'pointer' : 'not-allowed',
                    opacity: !hasBlockingCheckoutIssue ? 1 : 0.6,
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                  </svg>
                  <span>Mua hàng ({selectedCount} món đã chọn)</span>
                </button>

                {affectedSelectedIssues.insufficient.length > 0 && (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: '#b91c1c', fontWeight: 600 }}>
                    Vui lòng giảm số lượng về mức tồn kho còn lại trước khi đặt hàng.
                  </p>
                )}
                {affectedSelectedIssues.priceChanged.length > 0 && (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: '#92400e', fontWeight: 600 }}>
                    Vui lòng xác nhận giá mới của sản phẩm trước khi chuyển sang đặt hàng.
                  </p>
                )}

                <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--og-color-text-muted)', lineHeight: 1.4 }}>
                  Hệ thống tự động gom các món cùng người bán &amp; cùng chính sách trả thành một đơn, và gom các đơn đủ điều kiện vào cùng nhóm thanh toán.
                </p>
                <Link
                  to="/marketplace"
                  className="og-button og-button--outline"
                  style={{ textDecoration: 'none', textAlign: 'center', width: '100%', boxSizing: 'border-box' }}
                >
                  Mua thêm đồ khác
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CartPage;
