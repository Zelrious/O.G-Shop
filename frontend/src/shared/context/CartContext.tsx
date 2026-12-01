import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AuthContext } from '../../features/auth/context';
import { marketplaceApi } from '../../features/marketplace/marketplaceApi';

export interface CartItem {
  productId: number;
  title: string;
  price: number;
  quantity?: number;
  maxQuantity?: number;
  returnAllowed?: boolean;
  thumbnailUrl?: string | null;
  condition: string;
  sellerId?: number;
  sellerName?: string;
  location?: string | null;
  addedAt: string;
}

export type CartItemLiveStatus =
  | 'UNCHECKED'
  | 'OK'
  | 'PRICE_CHANGED'
  | 'INSUFFICIENT_STOCK'
  | 'OUT_OF_STOCK'
  | 'UNAVAILABLE';

export interface CartItemLiveSnapshot {
  productId: number;
  status: CartItemLiveStatus;
  livePrice: number | null;
  quantityAvailable: number;
  returnAllowed?: boolean | null;
  title?: string;
  checkedAt: string;
}

interface CartContextValue {
  items: CartItem[];
  totalCount: number;
  totalAmount: number;
  ownerKey: string;
  isCartReady: boolean;
  liveByProductId: Record<number, CartItemLiveSnapshot>;
  refreshStatus: 'idle' | 'loading' | 'ready' | 'error';
  refreshError: string | null;
  addToCart: (item: Omit<CartItem, 'addedAt'>) => { success: boolean; message: string };
  updateQuantity: (productId: number, quantity: number) => void;
  removeFromCart: (productId: number) => void;
  removeItems: (productIds: number[]) => void;
  clearCart: () => void;
  isInCart: (productId: number) => boolean;
  refreshCartItems: () => Promise<void>;
  acknowledgePriceChange: (productId: number) => void;
  syncQuantityToStock: (productId: number) => void;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

export const LEGACY_CART_STORAGE_KEY = 'og_cart_items';
export const CART_STORAGE_PREFIX = 'og_cart_items:';

// eslint-disable-next-line react-refresh/only-export-components
export function buildCartStorageKey(userId: number | string | null | undefined): string {
  if (userId !== null && userId !== undefined && String(userId).trim() !== '') {
    return `${CART_STORAGE_PREFIX}user:${userId}`;
  }
  return `${CART_STORAGE_PREFIX}guest`;
}

function parseCartItemsArray(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is CartItem =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as CartItem).productId === 'number' &&
      typeof (entry as CartItem).title === 'string'
  );
}

/**
 * Loads the cart strictly for the given owner.
 * Legacy shared key (`og_cart_items`) is ONLY migrated if it carries explicit owner proof
 * (`{ ownerUserId, items }`) matching `userId`; unowned legacy arrays are never leaked into a Buyer's cart.
 */
function readCartForOwner(userId: number | string | null | undefined): CartItem[] {
  const storageKey = buildCartStorageKey(userId);
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) {
      return parseCartItemsArray(JSON.parse(stored));
    }
    if (userId !== null && userId !== undefined) {
      const legacyRaw = localStorage.getItem(LEGACY_CART_STORAGE_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as unknown;
        if (
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          'ownerUserId' in parsed &&
          'items' in parsed &&
          String((parsed as { ownerUserId: unknown }).ownerUserId) === String(userId)
        ) {
          const migrated = parseCartItemsArray((parsed as { items: unknown }).items);
          localStorage.setItem(storageKey, JSON.stringify(migrated));
          localStorage.removeItem(LEGACY_CART_STORAGE_KEY);
          return migrated;
        }
      }
    }
  } catch (err) {
    console.warn('Lỗi khi đọc giỏ hàng từ localStorage:', err);
  }
  return [];
}

function writeCartForOwner(userId: number | string | null | undefined, items: CartItem[]): void {
  const storageKey = buildCartStorageKey(userId);
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch (err) {
    console.warn('Lỗi khi lưu giỏ hàng vào localStorage:', err);
  }
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authContext = useContext(AuthContext);
  const authLoading = authContext?.isLoading ?? false;
  const userId = authContext?.user?.userId ?? null;
  const ownerKey = authLoading ? 'loading' : userId !== null ? `user:${userId}` : 'guest';
  const isCartReady = !authLoading;

  const [items, setItems] = useState<CartItem[]>(() => (authLoading ? [] : readCartForOwner(userId)));
  const [liveByProductId, setLiveByProductId] = useState<Record<number, CartItemLiveSnapshot>>({});
  const [refreshStatus, setRefreshStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const sessionOwnerRef = useRef<string>(ownerKey);
  const itemsRef = useRef<CartItem[]>(items);
  const refreshSeqRef = useRef<number>(0);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Immediately drop previous account's cart & invalidate any in-flight refresh ONLY when auth state / user actually changes.
  useEffect(() => {
    if (sessionOwnerRef.current === ownerKey) {
      return;
    }
    sessionOwnerRef.current = ownerKey;
    refreshSeqRef.current += 1;
    setLiveByProductId({});
    setRefreshStatus('idle');
    setRefreshError(null);

    if (authLoading) {
      itemsRef.current = [];
      setItems([]);
      return;
    }

    const loaded = readCartForOwner(userId);
    itemsRef.current = loaded;
    setItems(loaded);
  }, [authLoading, userId, ownerKey]);

  const persistItems = useCallback(
    (updater: (prev: CartItem[]) => CartItem[]) => {
      if (authLoading) return;
      setItems((prev) => {
        const next = updater(prev);
        itemsRef.current = next;
        writeCartForOwner(userId, next);
        return next;
      });
    },
    [authLoading, userId]
  );

  const isInCart = useCallback(
    (productId: number) => items.some((item) => item.productId === productId),
    [items]
  );

  const addToCart = useCallback(
    (item: Omit<CartItem, 'addedAt'>) => {
      if (authLoading) {
        return {
          success: false,
          message: 'Đang xác thực phiên đăng nhập, vui lòng thử lại sau giây lát.',
        };
      }
      if (itemsRef.current.some((existing) => existing.productId === item.productId)) {
        return {
          success: false,
          message: 'Món đồ này đã có trong giỏ hàng của bạn.',
        };
      }

      const qty = Math.max(1, Math.floor(item.quantity ?? 1));
      const newItem: CartItem = {
        ...item,
        quantity: qty,
        addedAt: new Date().toISOString(),
      };

      persistItems((prev) => [newItem, ...prev]);
      return {
        success: true,
        message: 'Đã thêm món đồ vào giỏ hàng thành công!',
      };
    },
    [authLoading, persistItems]
  );

  const updateQuantity = useCallback(
    (productId: number, quantity: number) => {
      const safeQty = Math.max(1, Math.floor(quantity));
      persistItems((prev) =>
        prev.map((item) => {
          if (item.productId !== productId) return item;
          const live = liveByProductId[productId];
          const maxQty =
            live && live.quantityAvailable > 0
              ? live.quantityAvailable
              : item.maxQuantity && item.maxQuantity > 0
                ? item.maxQuantity
                : null;
          const clamped = maxQty !== null ? Math.min(safeQty, maxQty) : safeQty;
          return { ...item, quantity: clamped };
        })
      );
      setLiveByProductId((prev) => {
        const snap = prev[productId];
        if (!snap) return prev;
        if (snap.status === 'INSUFFICIENT_STOCK' && snap.quantityAvailable > 0 && safeQty <= snap.quantityAvailable) {
          const item = itemsRef.current.find((i) => i.productId === productId);
          const priceChanged = item && snap.livePrice !== null && snap.livePrice !== item.price;
          return {
            ...prev,
            [productId]: {
              ...snap,
              status: priceChanged ? 'PRICE_CHANGED' : 'OK',
            },
          };
        }
        return prev;
      });
    },
    [persistItems, liveByProductId]
  );

  const removeFromCart = useCallback(
    (productId: number) => {
      persistItems((prev) => prev.filter((item) => item.productId !== productId));
      setLiveByProductId((prev) => {
        if (!(productId in prev)) return prev;
        const next = { ...prev };
        delete next[productId];
        return next;
      });
    },
    [persistItems]
  );

  const removeItems = useCallback(
    (productIds: number[]) => {
      if (!productIds || productIds.length === 0) return;
      const toRemove = new Set(productIds);
      persistItems((prev) => prev.filter((item) => !toRemove.has(item.productId)));
      setLiveByProductId((prev) => {
        const next = { ...prev };
        for (const id of productIds) delete next[id];
        return next;
      });
    },
    [persistItems]
  );

  const clearCart = useCallback(() => {
    persistItems(() => []);
    setLiveByProductId({});
    setRefreshStatus('idle');
    setRefreshError(null);
  }, [persistItems]);

  const refreshCartItems = useCallback(async () => {
    const startedOwner = sessionOwnerRef.current;
    if (startedOwner === 'loading') return;
    const currentItems = itemsRef.current;
    if (currentItems.length === 0) {
      setLiveByProductId({});
      setRefreshStatus('ready');
      setRefreshError(null);
      return;
    }

    const seq = ++refreshSeqRef.current;
    setRefreshStatus('loading');
    setRefreshError(null);

    try {
      const results = await Promise.all(
        currentItems.map(async (item) => {
          const res = await marketplaceApi.fetchLiveProductStatus(item.productId);
          return { item, res };
        })
      );

      // Guard against account switch / logout / newer refresh while request was in flight
      if (sessionOwnerRef.current !== startedOwner || refreshSeqRef.current !== seq) {
        return;
      }

      const nowIso = new Date().toISOString();
      const nextLive: Record<number, CartItemLiveSnapshot> = {};

      for (const { item, res } of results) {
        if (res.state === 'UNAVAILABLE') {
          nextLive[item.productId] = {
            productId: item.productId,
            status: 'UNAVAILABLE',
            livePrice: null,
            quantityAvailable: 0,
            checkedAt: nowIso,
          };
          continue;
        }
        const product = res.product;
        const livePrice = Number(product.agreedPrice ?? product.listedPrice ?? item.price);
        const qtyAvail = typeof product.quantityAvailable === 'number' ? product.quantityAvailable : 1;
        const currentQty = Math.max(1, item.quantity ?? 1);

        let status: CartItemLiveStatus = 'OK';
        if (qtyAvail <= 0) {
          status = 'OUT_OF_STOCK';
        } else if (currentQty > qtyAvail) {
          status = 'INSUFFICIENT_STOCK';
        } else if (livePrice !== item.price) {
          status = 'PRICE_CHANGED';
        }

        nextLive[item.productId] = {
          productId: item.productId,
          status,
          livePrice,
          quantityAvailable: qtyAvail,
          returnAllowed: product.returnAllowed ?? item.returnAllowed ?? null,
          title: product.title || item.title,
          checkedAt: nowIso,
        };
      }

      setLiveByProductId(nextLive);
      setRefreshStatus('ready');
      setRefreshError(null);
    } catch (err) {
      if (sessionOwnerRef.current !== startedOwner || refreshSeqRef.current !== seq) {
        return;
      }
      setRefreshStatus('error');
      setRefreshError(
        err instanceof Error
          ? err.message
          : 'Chưa kiểm tra được giá và tồn kho hiện tại. Vui lòng thử lại.'
      );
    }
  }, []);

  const acknowledgePriceChange = useCallback(
    (productId: number) => {
      const snap = liveByProductId[productId];
      if (!snap || snap.livePrice === null) return;
      persistItems((prev) =>
        prev.map((item) =>
          item.productId === productId
            ? {
                ...item,
                price: snap.livePrice!,
                maxQuantity: snap.quantityAvailable > 0 ? snap.quantityAvailable : item.maxQuantity,
                returnAllowed: snap.returnAllowed ?? item.returnAllowed,
                title: snap.title || item.title,
              }
            : item
        )
      );
      setLiveByProductId((prev) => {
        const cur = prev[productId];
        if (!cur) return prev;
        const item = itemsRef.current.find((i) => i.productId === productId);
        const qty = Math.max(1, item?.quantity ?? 1);
        const nextStatus: CartItemLiveStatus =
          cur.quantityAvailable <= 0
            ? 'OUT_OF_STOCK'
            : qty > cur.quantityAvailable
              ? 'INSUFFICIENT_STOCK'
              : 'OK';
        return { ...prev, [productId]: { ...cur, status: nextStatus } };
      });
    },
    [liveByProductId, persistItems]
  );

  const syncQuantityToStock = useCallback(
    (productId: number) => {
      const snap = liveByProductId[productId];
      if (!snap || snap.quantityAvailable <= 0) return;
      persistItems((prev) =>
        prev.map((item) =>
          item.productId === productId
            ? { ...item, quantity: snap.quantityAvailable, maxQuantity: snap.quantityAvailable }
            : item
        )
      );
      setLiveByProductId((prev) => {
        const cur = prev[productId];
        if (!cur) return prev;
        const item = itemsRef.current.find((i) => i.productId === productId);
        const priceChanged = item && cur.livePrice !== null && cur.livePrice !== item.price;
        return {
          ...prev,
          [productId]: {
            ...cur,
            status: priceChanged ? 'PRICE_CHANGED' : 'OK',
          },
        };
      });
    },
    [liveByProductId, persistItems]
  );

  const totalCount = items.length;
  const totalAmount = items.reduce((sum, item) => {
    const snap = liveByProductId[item.productId];
    const effectivePrice = snap?.livePrice !== null && snap?.livePrice !== undefined ? snap.livePrice : item.price || 0;
    return sum + effectivePrice * Math.max(1, item.quantity ?? 1);
  }, 0);

  return (
    <CartContext.Provider
      value={{
        items,
        totalCount,
        totalAmount,
        ownerKey,
        isCartReady,
        liveByProductId,
        refreshStatus,
        refreshError,
        addToCart,
        updateQuantity,
        removeFromCart,
        removeItems,
        clearCart,
        isInCart,
        refreshCartItems,
        acknowledgePriceChange,
        syncQuantityToStock,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useCart = (): CartContextValue => {
  const context = useContext(CartContext);
  if (!context) {
    return {
      items: [],
      totalCount: 0,
      totalAmount: 0,
      ownerKey: 'guest',
      isCartReady: true,
      liveByProductId: {},
      refreshStatus: 'idle',
      refreshError: null,
      addToCart: () => ({ success: false, message: 'CartProvider missing' }),
      updateQuantity: () => {},
      removeFromCart: () => {},
      removeItems: () => {},
      clearCart: () => {},
      isInCart: () => false,
      refreshCartItems: async () => {},
      acknowledgePriceChange: () => {},
      syncQuantityToStock: () => {},
    };
  }
  return context;
};
