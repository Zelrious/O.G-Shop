import { useState, useEffect, useMemo, useContext } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCart, type CartItem, type CartItemLiveSnapshot } from '../shared/context';
import { appliedOffer } from '../shared/context/CartContext';
import { AuthContext } from '../features/auth/context';
import { CONDITION_LABELS, ProductCard, type ProductSummary, marketplaceApi } from '../features/marketplace';
import { Button, ConfirmDialog, QuantityStepper } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import { formatNumber, formatVnd } from '../shared/utils/currency';
import './storefront.css';
import './cart.css';

export const CART_CHECKOUT_SELECTION_KEY = 'og_cart_checkout_selection';

function isItemUnavailable(snap?: CartItemLiveSnapshot): boolean {
  return snap?.status === 'OUT_OF_STOCK' || snap?.status === 'UNAVAILABLE' || snap?.status === 'BLOCKED';
}

interface CartGroup { key: string; sellerName: string; items: CartItem[] }

function groupBySeller(items: CartItem[]): CartGroup[] {
  const groups = new Map<string, CartGroup>();
  for (const item of items) {
    const key = String(item.sellerId ?? item.sellerName ?? '');
    const group = groups.get(key) ?? { key, sellerName: item.sellerName || 'Người bán', items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Vài món mới để giỏ trống không phải ngõ cụt; không tải được thì ẩn. */
function LatestProducts() {
  const [items, setItems] = useState<ProductSummary[]>([]);
  useEffect(() => {
    let ignore = false;
    marketplaceApi.getProducts({ sort: 'newest', size: 4 })
      .then((page) => { if (!ignore) setItems(page.items); })
      .catch(() => { /* Chỉ là gợi ý thêm. */ });
    return () => { ignore = true; };
  }, []);
  if (items.length === 0) return null;
  return (
    <section className="og-cart__latest" aria-labelledby="cart-latest">
      <h2 id="cart-latest" className="og-title-m">Mới lên chợ</h2>
      <div className="og-items">{items.map((product) => <ProductCard key={product.productId} product={product} />)}</div>
    </section>
  );
}

export function CartPage() {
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

  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const getListedUnitPrice = (item: CartItem): number => liveByProductId[item.productId]?.livePrice ?? (item.price || 0);
  const getEffectiveUnitPrice = (item: CartItem): number => appliedOffer(item)?.price ?? getListedUnitPrice(item);

  const selectedAmount = useMemo(
    () =>
      selectedItems.reduce(
        (sum, item) => sum + getEffectiveUnitPrice(item) * Math.max(1, item.quantity ?? 1),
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
      } else if ((!appliedOffer(item) && snap.livePrice !== null && snap.livePrice !== item.price) || snap.returnPolicyChanged) {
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

  const deleteSelected = async () => {
    setConfirmDelete(false);
    for (const item of selectedItems) await removeFromCart(item.productId);
  };

  const toggleGroup = (group: CartGroup) => {
    const ids = group.items.map((item) => item.productId).filter((id) => !isItemUnavailable(liveByProductId[id]));
    const allSelected = ids.every((id) => selectedProductIds.has(id));
    setSelectedProductIds((previous) => {
      const next = new Set(previous);
      ids.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
      return next;
    });
  };

  const handleCheckoutSelected = () => {
    if (hasBlockingCheckoutIssue) return;
    if (selectedCount === 1 && Math.max(1, selectedItems[0].quantity ?? 1) === 1) {
      const offer = appliedOffer(selectedItems[0]);
      navigate(`/checkout?productId=${selectedItems[0].productId}${offer ? `&offerId=${offer.offerId}` : ''}`);
      return;
    }
    const selectionPayload = selectedItems.map((item) => {
      const snap = liveByProductId[item.productId];
      return {
        productId: item.productId,
        quantity: Math.max(1, item.quantity ?? 1),
        expectedUnitPrice: getEffectiveUnitPrice(item),
        acceptedOfferId: appliedOffer(item)?.offerId ?? null,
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

  const changes = [
    affectedSelectedIssues.priceChanged.length > 0 && `${affectedSelectedIssues.priceChanged.length} món đổi giá hoặc chính sách trả`,
    affectedSelectedIssues.insufficient.length > 0 && `${affectedSelectedIssues.insufficient.length} món không còn đủ số lượng`,
    unavailableItems.length > 0 && `${unavailableItems.length} món đã hết hàng hoặc ngừng bán`,
  ].filter(Boolean).join(', ');

  if (!isCartReady) {
    return <div className="og-store og-store--center" role="status"><span className="og-spinner" aria-hidden="true" /><p>Đang tải giỏ hàng…</p></div>;
  }

  const notices = (
    <>
      {isSyncing && <p role="status" data-testid="cart-syncing-banner" className="og-sr-only">Đang lưu thay đổi giỏ hàng…</p>}
      {mutationError && (
        <div role="alert" data-testid="cart-mutation-error" className="og-notice og-notice--danger">
          <Icon name="alert" /><p>{mutationError}</p>
          {canRetryMutation && <Button size="sm" data-testid="cart-retry-mutation-btn" disabled={isSyncing} onClick={() => void retryLastMutation()}>Thử lại</Button>}
          <Button variant="outline" size="sm" onClick={clearMutationError}>Đóng</Button>
        </div>
      )}
      {importNotice && (
        <div role="status" data-testid="cart-import-notice" className="og-notice og-notice--success">
          <Icon name="check" />
          <div>
            <p>
              Giỏ hàng trên máy này đã chuyển vào tài khoản.{' '}
              {importNotice.importedCount > 0 && `${importNotice.importedCount} món đã nhập. `}
              {importNotice.adjustedCount > 0 && `${importNotice.adjustedCount} món đổi số lượng theo hàng còn lại. `}
              {importNotice.rejectedCount > 0 && `${importNotice.rejectedCount} món bị từ chối vì không còn mua được.`}
            </p>
            {importNotice.outcomes.some((outcome) => outcome.status !== 'IMPORTED') && (
              <ul>{importNotice.outcomes.filter((outcome) => outcome.status !== 'IMPORTED').map((outcome) => <li key={outcome.productId}>Món #{outcome.productId}: {outcome.message}</li>)}</ul>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={dismissImportNotice}>Đã hiểu</Button>
        </div>
      )}
      {refreshStatus === 'error' && refreshError && (
        <div role="alert" data-testid="cart-refresh-error" className="og-notice og-notice--danger">
          <Icon name="alert" /><p>Chưa kiểm tra được giá và số lượng hiện tại: {refreshError}</p>
          <Button variant="outline" size="sm" onClick={() => void refreshCartItems()}>Thử lại</Button>
        </div>
      )}
    </>
  );

  if (totalCount === 0) {
    return (
      <div className="og-store og-cart">
        <h1 className="og-title-l">Giỏ hàng</h1>
        {notices}
        <section className="og-panel og-cart__empty" data-testid="cart-empty-state">
          <span><Icon name="cart" size={26} /></span>
          <h2 className="og-title-m">Giỏ hàng đang trống</h2>
          <p>Thêm món bạn thích để thanh toán cùng lúc.</p>
          <Link to="/marketplace" className="og-button og-button--primary">Xem món đồ</Link>
        </section>
        <LatestProducts />
      </div>
    );
  }

  const renderItem = (item: CartItem) => {
    const snap = liveByProductId[item.productId];
    const unavailable = isItemUnavailable(snap);
    const quantity = Math.max(1, item.quantity ?? 1);
    const offer = appliedOffer(item);
    const price = getEffectiveUnitPrice(item);
    const priceChanged = Boolean(!unavailable && !offer && snap && snap.livePrice !== null && snap.livePrice !== item.price);
    const policyChanged = Boolean(!unavailable && !priceChanged && snap?.returnPolicyChanged);
    const insufficient = Boolean(snap && !unavailable && snap.quantityAvailable > 0 && quantity > snap.quantityAvailable);
    const maxQuantity = snap && snap.quantityAvailable > 0 ? snap.quantityAvailable : item.maxQuantity ?? null;
    const returnAllowed = snap?.returnAllowed ?? item.returnAllowed;
    const title = snap?.title || item.title;
    const meta = [
      CONDITION_LABELS[item.condition] ?? item.condition,
      returnAllowed === undefined || returnAllowed === null ? '' : returnAllowed ? 'nhận trả hàng' : 'không nhận trả',
      snap && !unavailable && snap.quantityAvailable > 1 ? `còn ${formatNumber(snap.quantityAvailable)} món` : '',
    ].filter(Boolean).join(', ');

    return (
      <li key={item.productId} className={`og-cart__item${unavailable ? ' is-off' : ''}`} data-testid={`cart-item-${item.productId}`} data-highlighted={highlightedProductId === item.productId || undefined}>
        <input type="checkbox" className="og-check" aria-label={`Chọn ${title}`} checked={!unavailable && selectedProductIds.has(item.productId)} disabled={unavailable} onChange={() => handleToggleItem(item.productId)} />
        <Link to={`/products/${item.productId}`} className="og-cart__photo" tabIndex={-1} aria-hidden="true">
          {item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" /> : <Icon name="image" />}
        </Link>
        <div className="og-cart__name"><Link to={`/products/${item.productId}`}>{title}</Link><small>{meta}</small>
          {offer && !unavailable && <span className="og-item__chip og-item__chip--agreed">Giá của bạn</span>}
        </div>
        <strong className="og-cart__price">
          {formatVnd(price * quantity)}
          {offer && !unavailable && <del>{formatVnd(getListedUnitPrice(item))}</del>}
        </strong>
        <QuantityStepper itemLabel={title} value={quantity} max={maxQuantity} disabled={unavailable} valueTestId={`cart-qty-${item.productId}`} onChange={(next) => updateQuantity(item.productId, next)} />
        <button type="button" className="og-icon-button" aria-label={`Bỏ ${title} khỏi giỏ`} title="Bỏ khỏi giỏ" onClick={() => removeFromCart(item.productId)}><Icon name="trash" /></button>
        {unavailable && (
          <p className="og-cart__issue og-cart__issue--danger" data-testid={`cart-issue-${item.productId}`}>{snap?.status === 'OUT_OF_STOCK' ? 'Món này đã hết hàng.' : 'Tin này không còn mở bán.'}</p>
        )}
        {insufficient && snap && (
          <div className="og-cart__issue og-cart__issue--danger" data-testid={`cart-issue-${item.productId}`}>
            <span>Chỉ còn {formatNumber(snap.quantityAvailable)} món.</span>
            <Button variant="outline" size="sm" onClick={() => syncQuantityToStock(item.productId)}>Giảm về {formatNumber(snap.quantityAvailable)}</Button>
          </div>
        )}
        {!unavailable && !offer && item.agreedPrice != null && (
          <div className="og-cart__issue" data-testid={`cart-offer-single-${item.productId}`}>
            <span>Giá đã chốt {formatVnd(item.agreedPrice)} chỉ áp dụng khi mua 1 món.</span>
            <Button variant="outline" size="sm" onClick={() => updateQuantity(item.productId, 1)}>Giảm về 1</Button>
          </div>
        )}
        {(priceChanged || policyChanged) && (
          <div className="og-cart__issue" data-testid={`cart-price-changed-${item.productId}`}>
            <span>{priceChanged ? `Giá đã thay đổi từ ${formatVnd(item.price)}` : returnAllowed ? 'Người bán đã đổi sang nhận trả hàng.' : 'Người bán đã đổi sang không nhận trả hàng.'}</span>
            <Button variant="outline" size="sm" onClick={() => acknowledgePriceChange(item.productId)}>{priceChanged ? 'Đồng ý giá mới' : 'Đồng ý'}</Button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="og-store og-cart">
      <h1 className="og-title-l">Giỏ hàng</h1>
      <div className="og-cart__layout">
        <div className="og-cart__list">
          {notices}
          {refreshStatus === 'ready' && changes && (
            <p role="status" data-testid="cart-validation-summary" className="og-notice og-notice--warning"><Icon name="clock" /><span>{changes}. Xem lại trước khi đặt hàng.</span></p>
          )}
          <div className="og-cart__tools">
            <label><input type="checkbox" className="og-check" checked={isAllSelected} disabled={selectableItems.length === 0} onChange={handleToggleSelectAll} />Chọn tất cả</label>
            {selectedCount > 0 && <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>Xóa món đã chọn</Button>}
          </div>
          {groupBySeller(items).map((group) => {
            const available = group.items.filter((item) => !isItemUnavailable(liveByProductId[item.productId]));
            return (
              <section key={group.key} className="og-panel" aria-label={`Món của ${group.sellerName}`}>
                <label className="og-cart__seller">
                  <input type="checkbox" className="og-check" disabled={available.length === 0} checked={available.length > 0 && available.every((item) => selectedProductIds.has(item.productId))} onChange={() => toggleGroup(group)} />
                  {group.sellerName}
                </label>
                <ul>{group.items.map(renderItem)}</ul>
              </section>
            );
          })}
        </div>

        <aside className="og-panel og-cart__summary" aria-labelledby="cart-summary">
          <h2 id="cart-summary" className="og-title-s">Tóm tắt</h2>
          <dl>
            <div><dt>Đã chọn</dt><dd>{formatNumber(selectedCount)} món</dd></div>
            <div><dt>Phí giao</dt><dd>Tính khi đặt hàng</dd></div>
            <div className="og-cart__total"><dt>Tạm tính</dt><dd data-testid="cart-reference-total">{formatVnd(selectedAmount)}</dd></div>
          </dl>
          <Button fullWidth data-testid="cart-checkout-btn" disabled={hasBlockingCheckoutIssue} onClick={handleCheckoutSelected}>Đặt hàng</Button>
          {affectedSelectedIssues.insufficient.length > 0 && <p>Giảm số lượng về mức còn lại trước khi đặt hàng.</p>}
          {affectedSelectedIssues.priceChanged.length > 0 && <p>Đồng ý thay đổi của từng món trước khi đặt hàng.</p>}
          {!authContext?.isAuthenticated && <p>Đăng nhập để đặt hàng. Giỏ này sẽ được giữ lại.</p>}
        </aside>
      </div>

      <ConfirmDialog
        isOpen={confirmDelete}
        title="Xóa món đã chọn?"
        message={`${selectedCount} món sẽ được bỏ khỏi giỏ hàng.`}
        confirmText="Xóa"
        cancelText="Giữ lại"
        variant="danger"
        onConfirm={() => void deleteSelected()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}

export default CartPage;
