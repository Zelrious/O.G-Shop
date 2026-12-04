import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AuthContext } from '../../features/auth/context';
import {
  cartApi,
  createCartCommandKey,
  type CartApiError,
  type ImportItemOutcome,
  type ServerCartResponse,
} from '../../features/cart/cartApi';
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
  itemVersion?: number;
}

export type CartItemLiveStatus =
  | 'UNCHECKED'
  | 'OK'
  | 'PRICE_CHANGED'
  | 'INSUFFICIENT_STOCK'
  | 'OUT_OF_STOCK'
  | 'BLOCKED'
  | 'UNAVAILABLE';

export interface CartItemLiveSnapshot {
  productId: number;
  status: CartItemLiveStatus;
  livePrice: number | null;
  quantityAvailable: number;
  returnAllowed?: boolean | null;
  returnPolicyChanged?: boolean;
  availabilityMessage?: string | null;
  title?: string;
  checkedAt: string;
}

export interface CartImportNotice {
  importKey: string;
  replayed: boolean;
  importedCount: number;
  adjustedCount: number;
  rejectedCount: number;
  outcomes: ImportItemOutcome[];
}

export interface CartMutationResult {
  success: boolean;
  message: string;
}

type PendingRetryState =
  | { type: 'ADD'; item: Omit<CartItem, 'addedAt'>; commandKey: string }
  | { type: 'QTY'; productId: number; quantity: number; expectedItemVersion: number | null | undefined; commandKey: string }
  | { type: 'DEL'; productId: number; commandKey: string }
  | { type: 'CLEAR'; commandKey: string };

interface CartContextValue {
  items: CartItem[];
  totalCount: number;
  totalAmount: number;
  ownerKey: string;
  cartVersion: number;
  isCartReady: boolean;
  isSyncing: boolean;
  liveByProductId: Record<number, CartItemLiveSnapshot>;
  refreshStatus: 'idle' | 'loading' | 'ready' | 'error';
  refreshError: string | null;
  mutationError: string | null;
  canRetryMutation: boolean;
  importNotice: CartImportNotice | null;
  dismissImportNotice: () => void;
  clearMutationError: () => void;
  retryLastMutation: () => Promise<CartMutationResult>;
  addToCart: (item: Omit<CartItem, 'addedAt'>) => Promise<CartMutationResult>;
  updateQuantity: (productId: number, quantity: number) => Promise<CartMutationResult>;
  removeFromCart: (productId: number) => Promise<CartMutationResult>;
  removeItems: (productIds: number[]) => Promise<void>;
  clearCart: () => Promise<CartMutationResult>;
  isInCart: (productId: number) => boolean;
  refreshCartItems: () => Promise<void>;
  acknowledgePriceChange: (productId: number) => void;
  syncQuantityToStock: (productId: number) => Promise<CartMutationResult>;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

export const LEGACY_CART_STORAGE_KEY = 'og_cart_items';
export const CART_STORAGE_PREFIX = 'og_cart_items:';
export const CART_IMPORTED_PREFIX = 'og_cart_imported:user:';
export const CART_IMPORT_KEY_PREFIX = 'og_cart_import_key:user:';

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
 * Reads owner-verified local items for one-time import into the DB cart.
 * NEVER reads unowned legacy arrays (`og_cart_items` without matching `ownerUserId`)
 * and NEVER reads another user's `og_cart_items:user:{otherId}`.
 */
function readOwnedLocalItemsForImport(userId: number | string): { items: CartItem[]; fromLegacy: boolean } {
  const storageKey = buildCartStorageKey(userId);
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) {
      const parsed = parseCartItemsArray(JSON.parse(stored));
      if (parsed.length > 0) {
        return { items: parsed, fromLegacy: false };
      }
    }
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
        if (migrated.length > 0) {
          return { items: migrated, fromLegacy: true };
        }
      }
    }
  } catch (err) {
    console.warn('Lỗi khi đọc giỏ hàng local cũ:', err);
  }
  return { items: [], fromLegacy: false };
}

function getOrCreateImportKey(userId: number | string): string {
  const keySlot = `${CART_IMPORT_KEY_PREFIX}${userId}`;
  try {
    const existing = localStorage.getItem(keySlot);
    if (existing && existing.trim() !== '') {
      return existing.trim();
    }
    const created = createCartCommandKey(`IMPORT-U${userId}`);
    localStorage.setItem(keySlot, created);
    return created;
  } catch {
    return createCartCommandKey(`IMPORT-U${userId}`);
  }
}

function readGuestCart(): CartItem[] {
  try {
    const stored = localStorage.getItem(buildCartStorageKey(null));
    if (stored) return parseCartItemsArray(JSON.parse(stored));
  } catch {
    // ignore storage errors
  }
  return [];
}

function writeGuestCart(items: CartItem[]): void {
  try {
    localStorage.setItem(buildCartStorageKey(null), JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

function canUseServerCart(roles: string[] | undefined): boolean {
  if (!roles || roles.length === 0) return false;
  return roles.some((r) => r === 'BUYER' || r === 'SELLER');
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authContext = useContext(AuthContext);
  const authLoading = authContext?.isLoading ?? false;
  const user = authContext?.user ?? null;
  const userId = user?.userId ?? null;
  const isAuthenticatedBuyer = Boolean(!authLoading && userId !== null && canUseServerCart(user?.roles));
  const ownerKey = authLoading ? 'loading' : userId !== null ? `user:${userId}` : 'guest';
  const isCartReady = !authLoading;

  const [items, setItems] = useState<CartItem[]>(() =>
    authLoading ? [] : userId === null ? readGuestCart() : []
  );
  const [cartVersion, setCartVersion] = useState<number>(0);
  const [liveByProductId, setLiveByProductId] = useState<Record<number, CartItemLiveSnapshot>>({});
  const [refreshStatus, setRefreshStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<PendingRetryState | null>(null);
  const [importNotice, setImportNotice] = useState<CartImportNotice | null>(null);

  const sessionOwnerRef = useRef<string>(ownerKey);
  const itemsRef = useRef<CartItem[]>(items);
  const refreshSeqRef = useRef<number>(0);
  const inFlightRefreshRef = useRef<{ owner: string; promise: Promise<void> } | null>(null);
  const lastFocusRefreshRef = useRef<number>(0);
  // Tracks the first-seen price & returnAllowed in the current browser session so live changes before checkout trigger reconfirmation.
  const baselineSnapshotRef = useRef<Record<number, { price: number; returnAllowed: boolean | null }>>({});

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const applyServerCart = useCallback((serverCart: ServerCartResponse) => {
    const nowIso = new Date().toISOString();
    const nextItems: CartItem[] = [];
    const nextLive: Record<number, CartItemLiveSnapshot> = {};

    for (const sItem of serverCart.items) {
      const livePrice = Number(sItem.listedPrice ?? 0);
      const baseline = baselineSnapshotRef.current[sItem.productId];
      if (!baseline) {
        baselineSnapshotRef.current[sItem.productId] = {
          price: livePrice,
          returnAllowed: sItem.returnAllowed ?? null,
        };
      }
      const basePrice = baseline ? baseline.price : livePrice;
      const baseReturn = baseline ? baseline.returnAllowed : (sItem.returnAllowed ?? null);
      const priceChanged = baseline !== undefined && livePrice !== basePrice;
      const returnPolicyChanged = baseline !== undefined && (sItem.returnAllowed ?? null) !== baseReturn;

      let status: CartItemLiveStatus = sItem.availabilityStatus;
      if (status === 'OK' && priceChanged) {
        status = 'PRICE_CHANGED';
      }

      nextItems.push({
        productId: sItem.productId,
        title: sItem.title,
        price: basePrice,
        quantity: sItem.quantity,
        maxQuantity: sItem.quantityAvailable > 0 ? sItem.quantityAvailable : undefined,
        returnAllowed: sItem.returnAllowed ?? undefined,
        thumbnailUrl: sItem.thumbnailUrl,
        condition: sItem.condition,
        sellerId: sItem.sellerId,
        sellerName: sItem.sellerName,
        location: sItem.location,
        addedAt: sItem.addedAt,
        itemVersion: sItem.itemVersion,
      });

      nextLive[sItem.productId] = {
        productId: sItem.productId,
        status,
        livePrice: status === 'UNAVAILABLE' ? null : livePrice,
        quantityAvailable: sItem.quantityAvailable,
        returnAllowed: sItem.returnAllowed ?? null,
        returnPolicyChanged,
        availabilityMessage: sItem.availabilityMessage,
        title: sItem.title,
        checkedAt: nowIso,
      };
    }

    itemsRef.current = nextItems;
    setItems(nextItems);
    setCartVersion(serverCart.cartVersion);
    setLiveByProductId(nextLive);
    setRefreshStatus('ready');
    setRefreshError(null);
  }, []);

  const refreshCartItems = useCallback(async () => {
    const startedOwner = sessionOwnerRef.current;
    if (startedOwner === 'loading') return;
    if (inFlightRefreshRef.current && inFlightRefreshRef.current.owner === startedOwner) {
      return inFlightRefreshRef.current.promise;
    }

    const seq = ++refreshSeqRef.current;
    setRefreshStatus('loading');
    setRefreshError(null);

    const run = (async () => {
      if (isAuthenticatedBuyer && userId !== null) {
        try {
          // One-time owner-verified local cart import before reading DB cart
          const importedMarker = localStorage.getItem(`${CART_IMPORTED_PREFIX}${userId}`);
          if (!importedMarker) {
            const { items: localItems, fromLegacy } = readOwnedLocalItemsForImport(userId);
            if (localItems.length > 0) {
              const importKey = getOrCreateImportKey(userId);
              const importRes = await cartApi.importLocalCart({
                importKey,
                items: localItems.map((i) => ({
                  productId: i.productId,
                  quantity: Math.max(1, Math.floor(i.quantity ?? 1)),
                })),
              });
              if (sessionOwnerRef.current !== startedOwner || refreshSeqRef.current !== seq) {
                return;
              }
              // Mark local as imported ONLY after backend confirms success
              try {
                localStorage.setItem(`${CART_IMPORTED_PREFIX}${userId}`, importKey);
                localStorage.removeItem(buildCartStorageKey(userId));
                localStorage.removeItem(`${CART_IMPORT_KEY_PREFIX}${userId}`);
                if (fromLegacy) {
                  localStorage.removeItem(LEGACY_CART_STORAGE_KEY);
                }
              } catch {
                // ignore storage cleanup errors
              }
              if (!importRes.replayed && (importRes.importedCount > 0 || importRes.adjustedCount > 0 || importRes.rejectedCount > 0)) {
                setImportNotice({
                  importKey: importRes.importKey,
                  replayed: importRes.replayed,
                  importedCount: importRes.importedCount,
                  adjustedCount: importRes.adjustedCount,
                  rejectedCount: importRes.rejectedCount,
                  outcomes: importRes.outcomes,
                });
              }
              applyServerCart(importRes.cart);
              return;
            }
          }

          const serverCart = await cartApi.getCart();
          if (sessionOwnerRef.current !== startedOwner || refreshSeqRef.current !== seq) {
            return;
          }
          applyServerCart(serverCart);
        } catch (err) {
          if (sessionOwnerRef.current !== startedOwner || refreshSeqRef.current !== seq) {
            return;
          }
          setRefreshStatus('error');
          setRefreshError(
            err instanceof Error
              ? err.message
              : 'Chưa thể đồng bộ giỏ hàng từ máy chủ. Vui lòng thử lại.'
          );
        }
        return;
      }

      // Guest or non-buyer role fallback: check live product status for local guest cart
      const currentItems = itemsRef.current;
      if (currentItems.length === 0) {
        setLiveByProductId({});
        setRefreshStatus('ready');
        setRefreshError(null);
        return;
      }
      try {
        const results = await Promise.all(
          currentItems.map(async (item) => {
            const res = await marketplaceApi.fetchLiveProductStatus(item.productId);
            return { item, res };
          })
        );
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
          if (qtyAvail <= 0) status = 'OUT_OF_STOCK';
          else if (currentQty > qtyAvail) status = 'INSUFFICIENT_STOCK';
          else if (livePrice !== item.price) status = 'PRICE_CHANGED';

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
    })().finally(() => {
      if (inFlightRefreshRef.current?.promise === run) {
        inFlightRefreshRef.current = null;
      }
    });

    inFlightRefreshRef.current = { owner: startedOwner, promise: run };
    return run;
  }, [applyServerCart, isAuthenticatedBuyer, userId]);

  // Immediately clear old account's cart & invalidate any in-flight responses when auth owner changes.
  useEffect(() => {
    const ownerChanged = sessionOwnerRef.current !== ownerKey;
    sessionOwnerRef.current = ownerKey;
    if (ownerChanged) {
      refreshSeqRef.current += 1;
      inFlightRefreshRef.current = null;
      baselineSnapshotRef.current = {};
      setLiveByProductId({});
      setCartVersion(0);
      setRefreshStatus('idle');
      setRefreshError(null);
      setMutationError(null);
      setPendingRetry(null);
      setImportNotice(null);
      setIsSyncing(false);

      if (authLoading) {
        itemsRef.current = [];
        setItems([]);
        return;
      }
      if (userId === null) {
        const guest = readGuestCart();
        itemsRef.current = guest;
        setItems(guest);
        return;
      }
      itemsRef.current = [];
      setItems([]);
    }

    if (!authLoading && isAuthenticatedBuyer) {
      void refreshCartItems();
    }
  }, [authLoading, isAuthenticatedBuyer, ownerKey, refreshCartItems, userId]);

  // Refresh DB cart when returning to the tab / window focus so multi-device changes appear promptly.
  useEffect(() => {
    if (!isAuthenticatedBuyer) return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 1200) return;
      lastFocusRefreshRef.current = now;
      void refreshCartItems();
    };
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    window.addEventListener('focus', handleFocusOrVisible);
    return () => {
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      window.removeEventListener('focus', handleFocusOrVisible);
    };
  }, [isAuthenticatedBuyer, refreshCartItems]);

  const isInCart = useCallback(
    (productId: number) => items.some((item) => item.productId === productId),
    [items]
  );

  const executeAddToCart = useCallback(
    async (item: Omit<CartItem, 'addedAt'>, commandKey: string): Promise<CartMutationResult> => {
      if (authLoading) {
        return {
          success: false,
          message: 'Đang xác thực phiên đăng nhập, vui lòng thử lại sau giây lát.',
        };
      }
      const qty = Math.max(1, Math.floor(item.quantity ?? 1));

      if (!isAuthenticatedBuyer) {
        const existing = itemsRef.current.find((i) => i.productId === item.productId);
        const nextItems = existing
          ? itemsRef.current.map((i) =>
              i.productId === item.productId ? { ...i, quantity: Math.max(1, i.quantity ?? 1) + qty } : i
            )
          : [{ ...item, quantity: qty, addedAt: new Date().toISOString() }, ...itemsRef.current];
        itemsRef.current = nextItems;
        setItems(nextItems);
        writeGuestCart(nextItems);
        return { success: true, message: 'Đã thêm món đồ vào giỏ hàng thành công!' };
      }

      const startedOwner = sessionOwnerRef.current;
      setIsSyncing(true);
      setMutationError(null);
      setPendingRetry(null);
      try {
        const updated = await cartApi.addItem({
          productId: item.productId,
          quantity: qty,
          commandKey,
        });
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        applyServerCart(updated);
        return {
          success: true,
          message: 'Đã thêm món đồ vào giỏ hàng thành công!',
        };
      } catch (err) {
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const apiErr = err as CartApiError;
        const msg = apiErr?.message || 'Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại.';
        setMutationError(msg);
        if (!apiErr?.status || apiErr.status >= 500) {
          setPendingRetry({ type: 'ADD', item, commandKey });
        }
        return { success: false, message: msg };
      } finally {
        if (sessionOwnerRef.current === startedOwner) {
          setIsSyncing(false);
        }
      }
    },
    [applyServerCart, authLoading, isAuthenticatedBuyer]
  );

  const addToCart = useCallback(
    (item: Omit<CartItem, 'addedAt'>) => executeAddToCart(item, createCartCommandKey('ADD', item.productId)),
    [executeAddToCart]
  );

  const executeUpdateQuantity = useCallback(
    async (
      productId: number,
      quantity: number,
      expectedItemVersion: number | null | undefined,
      commandKey: string
    ): Promise<CartMutationResult> => {
      const safeQty = Math.max(1, Math.floor(quantity));
      if (!isAuthenticatedBuyer) {
        const nextItems = itemsRef.current.map((item) =>
          item.productId === productId ? { ...item, quantity: safeQty } : item
        );
        itemsRef.current = nextItems;
        setItems(nextItems);
        writeGuestCart(nextItems);
        return { success: true, message: 'Đã cập nhật số lượng.' };
      }

      const startedOwner = sessionOwnerRef.current;
      setIsSyncing(true);
      setMutationError(null);
      setPendingRetry(null);
      try {
        const updated = await cartApi.updateItemQuantity(productId, {
          quantity: safeQty,
          expectedItemVersion,
          commandKey,
        });
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        applyServerCart(updated);
        return { success: true, message: 'Đã cập nhật số lượng.' };
      } catch (err) {
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const apiErr = err as CartApiError;
        const msg = apiErr?.message || 'Không thể cập nhật số lượng. Vui lòng thử lại.';
        setMutationError(msg);
        if (apiErr?.status === 409) {
          // Reload authoritative DB cart when conflict / stock change occurs
          void refreshCartItems();
        } else if (!apiErr?.status || apiErr.status >= 500) {
          setPendingRetry({
            type: 'QTY',
            productId,
            quantity: safeQty,
            expectedItemVersion,
            commandKey,
          });
        }
        return { success: false, message: msg };
      } finally {
        if (sessionOwnerRef.current === startedOwner) {
          setIsSyncing(false);
        }
      }
    },
    [applyServerCart, isAuthenticatedBuyer, refreshCartItems]
  );

  const updateQuantity = useCallback(
    (productId: number, quantity: number) => {
      const existing = itemsRef.current.find((i) => i.productId === productId);
      return executeUpdateQuantity(
        productId,
        quantity,
        existing?.itemVersion ?? null,
        createCartCommandKey('QTY', productId)
      );
    },
    [executeUpdateQuantity]
  );

  const executeRemoveItem = useCallback(
    async (productId: number, commandKey: string): Promise<CartMutationResult> => {
      if (!isAuthenticatedBuyer) {
        const nextItems = itemsRef.current.filter((item) => item.productId !== productId);
        itemsRef.current = nextItems;
        setItems(nextItems);
        writeGuestCart(nextItems);
        setLiveByProductId((prev) => {
          const next = { ...prev };
          delete next[productId];
          return next;
        });
        return { success: true, message: 'Đã xóa khỏi giỏ hàng.' };
      }

      const startedOwner = sessionOwnerRef.current;
      setIsSyncing(true);
      setMutationError(null);
      setPendingRetry(null);
      try {
        const updated = await cartApi.removeItem(productId, commandKey);
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        delete baselineSnapshotRef.current[productId];
        applyServerCart(updated);
        return { success: true, message: 'Đã xóa khỏi giỏ hàng.' };
      } catch (err) {
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const apiErr = err as CartApiError;
        const msg = apiErr?.message || 'Không thể xóa sản phẩm khỏi giỏ hàng.';
        setMutationError(msg);
        if (!apiErr?.status || apiErr.status >= 500) {
          setPendingRetry({ type: 'DEL', productId, commandKey });
        }
        return { success: false, message: msg };
      } finally {
        if (sessionOwnerRef.current === startedOwner) {
          setIsSyncing(false);
        }
      }
    },
    [applyServerCart, isAuthenticatedBuyer]
  );

  const removeFromCart = useCallback(
    (productId: number) => executeRemoveItem(productId, createCartCommandKey('DEL', productId)),
    [executeRemoveItem]
  );

  const removeItems = useCallback(
    async (productIds: number[]) => {
      if (!productIds || productIds.length === 0) return;
      if (!isAuthenticatedBuyer) {
        const toRemove = new Set(productIds);
        const nextItems = itemsRef.current.filter((item) => !toRemove.has(item.productId));
        itemsRef.current = nextItems;
        setItems(nextItems);
        writeGuestCart(nextItems);
        return;
      }
      for (const productId of productIds) {
        await removeFromCart(productId);
      }
    },
    [isAuthenticatedBuyer, removeFromCart]
  );

  const executeClearCart = useCallback(
    async (commandKey: string): Promise<CartMutationResult> => {
      if (!isAuthenticatedBuyer) {
        itemsRef.current = [];
        setItems([]);
        writeGuestCart([]);
        setLiveByProductId({});
        return { success: true, message: 'Đã xóa toàn bộ giỏ hàng.' };
      }
      const startedOwner = sessionOwnerRef.current;
      setIsSyncing(true);
      setMutationError(null);
      setPendingRetry(null);
      try {
        const updated = await cartApi.clearCart(commandKey);
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        baselineSnapshotRef.current = {};
        applyServerCart(updated);
        return { success: true, message: 'Đã xóa toàn bộ giỏ hàng.' };
      } catch (err) {
        if (sessionOwnerRef.current !== startedOwner) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const msg = err instanceof Error ? err.message : 'Không thể xóa giỏ hàng.';
        setMutationError(msg);
        setPendingRetry({ type: 'CLEAR', commandKey });
        return { success: false, message: msg };
      } finally {
        if (sessionOwnerRef.current === startedOwner) {
          setIsSyncing(false);
        }
      }
    },
    [applyServerCart, isAuthenticatedBuyer]
  );

  const clearCart = useCallback(
    () => executeClearCart(createCartCommandKey('CLEAR')),
    [executeClearCart]
  );

  const retryLastMutation = useCallback(async (): Promise<CartMutationResult> => {
    if (!pendingRetry) {
      await refreshCartItems();
      return { success: true, message: 'Đã tải lại giỏ hàng.' };
    }
    switch (pendingRetry.type) {
      case 'ADD':
        return executeAddToCart(pendingRetry.item, pendingRetry.commandKey);
      case 'QTY':
        return executeUpdateQuantity(
          pendingRetry.productId,
          pendingRetry.quantity,
          pendingRetry.expectedItemVersion,
          pendingRetry.commandKey
        );
      case 'DEL':
        return executeRemoveItem(pendingRetry.productId, pendingRetry.commandKey);
      case 'CLEAR':
        return executeClearCart(pendingRetry.commandKey);
    }
  }, [executeAddToCart, executeClearCart, executeRemoveItem, executeUpdateQuantity, pendingRetry, refreshCartItems]);

  const acknowledgePriceChange = useCallback(
    (productId: number) => {
      const snap = liveByProductId[productId];
      if (!snap || snap.livePrice === null) return;
      baselineSnapshotRef.current[productId] = {
        price: snap.livePrice,
        returnAllowed: snap.returnAllowed ?? null,
      };
      setItems((prev) => {
        const next = prev.map((item) =>
          item.productId === productId
            ? {
                ...item,
                price: snap.livePrice!,
                maxQuantity: snap.quantityAvailable > 0 ? snap.quantityAvailable : item.maxQuantity,
                returnAllowed: snap.returnAllowed ?? item.returnAllowed,
                title: snap.title || item.title,
              }
            : item
        );
        itemsRef.current = next;
        if (!isAuthenticatedBuyer) writeGuestCart(next);
        return next;
      });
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
        return { ...prev, [productId]: { ...cur, status: nextStatus, returnPolicyChanged: false } };
      });
    },
    [isAuthenticatedBuyer, liveByProductId]
  );

  const syncQuantityToStock = useCallback(
    async (productId: number): Promise<CartMutationResult> => {
      const snap = liveByProductId[productId];
      if (!snap || snap.quantityAvailable <= 0) {
        return { success: false, message: 'Sản phẩm không còn tồn khả dụng.' };
      }
      return updateQuantity(productId, snap.quantityAvailable);
    },
    [liveByProductId, updateQuantity]
  );

  const totalCount = items.length;
  const totalAmount = items.reduce((sum, item) => {
    const snap = liveByProductId[item.productId];
    if (snap && (snap.status === 'UNAVAILABLE' || snap.status === 'OUT_OF_STOCK' || snap.status === 'BLOCKED')) {
      return sum;
    }
    const effectivePrice =
      snap?.livePrice !== null && snap?.livePrice !== undefined ? snap.livePrice : item.price || 0;
    return sum + effectivePrice * Math.max(1, item.quantity ?? 1);
  }, 0);

  return (
    <CartContext.Provider
      value={{
        items,
        totalCount,
        totalAmount,
        ownerKey,
        cartVersion,
        isCartReady,
        isSyncing,
        liveByProductId,
        refreshStatus,
        refreshError,
        mutationError,
        canRetryMutation: Boolean(pendingRetry),
        importNotice,
        dismissImportNotice: () => setImportNotice(null),
        clearMutationError: () => {
          setMutationError(null);
          setPendingRetry(null);
        },
        retryLastMutation,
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
      cartVersion: 0,
      isCartReady: true,
      isSyncing: false,
      liveByProductId: {},
      refreshStatus: 'idle',
      refreshError: null,
      mutationError: null,
      canRetryMutation: false,
      importNotice: null,
      dismissImportNotice: () => {},
      clearMutationError: () => {},
      retryLastMutation: async () => ({ success: false, message: 'CartProvider missing' }),
      addToCart: async () => ({ success: false, message: 'CartProvider missing' }),
      updateQuantity: async () => ({ success: false, message: 'CartProvider missing' }),
      removeFromCart: async () => ({ success: false, message: 'CartProvider missing' }),
      removeItems: async () => {},
      clearCart: async () => ({ success: false, message: 'CartProvider missing' }),
      isInCart: () => false,
      refreshCartItems: async () => {},
      acknowledgePriceChange: () => {},
      syncQuantityToStock: async () => ({ success: false, message: 'CartProvider missing' }),
    };
  }
  return context;
};
