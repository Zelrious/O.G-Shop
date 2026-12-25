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
  /** Giá niêm yết Người mua đã thấy; giá đã chốt nằm riêng ở agreedPrice. */
  price: number;
  agreedPrice?: number | null;
  acceptedOfferId?: number | null;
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

/** Giá đã chốt đang áp cho dòng này; chỉ áp khi mua đúng 1 món. */
export function appliedOffer(item: CartItem): { price: number; offerId: number } | null {
  return item.agreedPrice != null && item.acceptedOfferId != null && Math.max(1, item.quantity ?? 1) === 1
    ? { price: item.agreedPrice, offerId: item.acceptedOfferId }
    : null;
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
  | { type: 'ADD'; item: Omit<CartItem, 'addedAt'>; commandKey: string; ownerKey: string; sessionEpoch: number }
  | {
      type: 'QTY';
      productId: number;
      quantity: number;
      expectedItemVersion: number | null | undefined;
      commandKey: string;
      ownerKey: string;
      sessionEpoch: number;
    }
  | { type: 'DEL'; productId: number; commandKey: string; ownerKey: string; sessionEpoch: number }
  | { type: 'CLEAR'; commandKey: string; ownerKey: string; sessionEpoch: number };

interface OwnedCartState {
  ownerKey: string;
  items: CartItem[];
  cartVersion: number;
  liveByProductId: Record<number, CartItemLiveSnapshot>;
  refreshStatus: 'idle' | 'loading' | 'ready' | 'error';
  refreshError: string | null;
  isSyncing: boolean;
  mutationError: string | null;
  pendingRetry: PendingRetryState | null;
  importNotice: CartImportNotice | null;
}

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

const EMPTY_ITEMS: CartItem[] = [];
const EMPTY_LIVE: Record<number, CartItemLiveSnapshot> = {};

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

function createEmptyOwnedState(
  ownerKey: string,
  initialItems: CartItem[] = [],
  refreshStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle'
): OwnedCartState {
  return {
    ownerKey,
    items: initialItems,
    cartVersion: 0,
    liveByProductId: {},
    refreshStatus,
    refreshError: null,
    isSyncing: false,
    mutationError: null,
    pendingRetry: null,
    importNotice: null,
  };
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authContext = useContext(AuthContext);
  const authLoading = authContext?.isLoading ?? false;
  const user = authContext?.user ?? null;
  const userId = user?.userId ?? null;
  const isAuthenticatedBuyer = Boolean(!authLoading && userId !== null && canUseServerCart(user?.roles));
  const ownerKey = authLoading ? 'loading' : userId !== null ? `user:${userId}` : 'guest';
  const isCartReady = !authLoading;

  const [cartState, setCartState] = useState<OwnedCartState>(() =>
    createEmptyOwnedState(
      ownerKey,
      authLoading ? [] : userId === null ? readGuestCart() : [],
      !authLoading && isAuthenticatedBuyer ? 'loading' : 'idle'
    )
  );

  // Authoritative session refs for async staleness & A -> B -> A epoch isolation.
  const sessionOwnerRef = useRef<string>(ownerKey);
  const sessionEpochRef = useRef<number>(1);
  const appliedCartVersionRef = useRef<number>(0);
  const mutationSeqRef = useRef<number>(0);
  const itemsRef = useRef<CartItem[]>(cartState.items);
  const refreshSeqRef = useRef<number>(0);
  const inFlightRefreshRef = useRef<{ owner: string; epoch: number; promise: Promise<void> } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastFocusRefreshRef = useRef<number>(0);
  // Tracks the first-seen price & returnAllowed in the current browser session so live changes before checkout trigger reconfirmation.
  const baselineSnapshotRef = useRef<Record<number, { price: number; returnAllowed: boolean | null }>>({});

  // Synchronously derive owner-matched view state BEFORE useEffect runs so switching A -> B
  // never flashes A's cart items, totals, notices, or errors.
  const stateMatchesOwner = cartState.ownerKey === ownerKey;
  const items = stateMatchesOwner ? cartState.items : EMPTY_ITEMS;
  const cartVersion = stateMatchesOwner ? cartState.cartVersion : 0;
  const liveByProductId = stateMatchesOwner ? cartState.liveByProductId : EMPTY_LIVE;
  const refreshStatus = stateMatchesOwner
    ? cartState.refreshStatus
    : isAuthenticatedBuyer
      ? 'loading'
      : 'idle';
  const refreshError = stateMatchesOwner ? cartState.refreshError : null;
  const isSyncing = stateMatchesOwner ? cartState.isSyncing : false;
  const mutationError = stateMatchesOwner ? cartState.mutationError : null;
  const pendingRetry = stateMatchesOwner ? cartState.pendingRetry : null;
  const importNotice = stateMatchesOwner ? cartState.importNotice : null;

  useEffect(() => {
    if (cartState.ownerKey === sessionOwnerRef.current) {
      itemsRef.current = cartState.items;
    }
  }, [cartState.items, cartState.ownerKey]);

  const isCurrentSession = useCallback(
    (startedOwner: string, startedEpoch: number) =>
      sessionOwnerRef.current === startedOwner && sessionEpochRef.current === startedEpoch,
    []
  );

  const applyServerCart = useCallback(
    (
      serverCart: ServerCartResponse,
      options: {
        source: 'GET' | 'MUTATION';
        startedOwner: string;
        startedEpoch: number;
        startedMutationSeq?: number;
      }
    ): boolean => {
      if (!isCurrentSession(options.startedOwner, options.startedEpoch)) {
        return false;
      }
      if (
        serverCart.ownerUserId !== null &&
        serverCart.ownerUserId !== undefined &&
        `user:${serverCart.ownerUserId}` !== options.startedOwner
      ) {
        return false;
      }

      const incomingVersion = Number(serverCart.cartVersion ?? 0);
      const currentVersion = appliedCartVersionRef.current;

      // Reject any response carrying an older cartVersion than what is already applied
      // (protects against delayed GETs and out-of-order mutation responses).
      if (incomingVersion < currentVersion) {
        return false;
      }

      // If a GET was already in-flight when a mutation committed, ignore the stale GET
      // unless the GET actually carries a strictly newer server cartVersion.
      if (
        options.source === 'GET' &&
        options.startedMutationSeq !== undefined &&
        mutationSeqRef.current !== options.startedMutationSeq &&
        incomingVersion <= currentVersion
      ) {
        return false;
      }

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
          agreedPrice: sItem.agreedPrice != null ? Number(sItem.agreedPrice) : null,
          acceptedOfferId: sItem.acceptedOfferId ?? null,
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

      appliedCartVersionRef.current = Math.max(currentVersion, incomingVersion);
      if (options.source === 'MUTATION') {
        mutationSeqRef.current += 1;
      }
      itemsRef.current = nextItems;
      setCartState((prev) => ({
        ...(prev.ownerKey === options.startedOwner ? prev : createEmptyOwnedState(options.startedOwner)),
        ownerKey: options.startedOwner,
        items: nextItems,
        cartVersion: appliedCartVersionRef.current,
        liveByProductId: nextLive,
        refreshStatus: 'ready',
        refreshError: null,
      }));
      return true;
    },
    [isCurrentSession]
  );

  const refreshCartItems = useCallback(async () => {
    const startedOwner = sessionOwnerRef.current;
    const startedEpoch = sessionEpochRef.current;
    if (startedOwner === 'loading') return;
    if (
      inFlightRefreshRef.current &&
      inFlightRefreshRef.current.owner === startedOwner &&
      inFlightRefreshRef.current.epoch === startedEpoch
    ) {
      return inFlightRefreshRef.current.promise;
    }

    const seq = ++refreshSeqRef.current;
    const startedMutationSeq = mutationSeqRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setCartState((prev) => ({
      ...(prev.ownerKey === startedOwner ? prev : createEmptyOwnedState(startedOwner)),
      ownerKey: startedOwner,
      refreshStatus: 'loading',
      refreshError: null,
    }));

    const run = (async () => {
      if (isAuthenticatedBuyer && userId !== null) {
        try {
          // One-time owner-verified local cart import before reading DB cart
          const importedMarker = localStorage.getItem(`${CART_IMPORTED_PREFIX}${userId}`);
          if (!importedMarker) {
            const { items: localItems, fromLegacy } = readOwnedLocalItemsForImport(userId);
            if (localItems.length > 0) {
              const importKey = getOrCreateImportKey(userId);
              const importRes = await cartApi.importLocalCart(
                {
                  importKey,
                  items: localItems.map((i) => ({
                    productId: i.productId,
                    quantity: Math.max(1, Math.floor(i.quantity ?? 1)),
                  })),
                },
                controller.signal
              );
              if (!isCurrentSession(startedOwner, startedEpoch) || refreshSeqRef.current !== seq) {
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
              const applied = applyServerCart(importRes.cart, {
                source: 'MUTATION',
                startedOwner,
                startedEpoch,
              });
              if (
                applied &&
                !importRes.replayed &&
                (importRes.importedCount > 0 || importRes.adjustedCount > 0 || importRes.rejectedCount > 0)
              ) {
                setCartState((prev) =>
                  prev.ownerKey === startedOwner
                    ? {
                        ...prev,
                        importNotice: {
                          importKey: importRes.importKey,
                          replayed: importRes.replayed,
                          importedCount: importRes.importedCount,
                          adjustedCount: importRes.adjustedCount,
                          rejectedCount: importRes.rejectedCount,
                          outcomes: importRes.outcomes,
                        },
                      }
                    : prev
                );
              }
              return;
            }
          }

          const serverCart = await cartApi.getCart(controller.signal);
          if (!isCurrentSession(startedOwner, startedEpoch) || refreshSeqRef.current !== seq) {
            return;
          }
          applyServerCart(serverCart, {
            source: 'GET',
            startedOwner,
            startedEpoch,
            startedMutationSeq,
          });
        } catch (err) {
          if (
            (err instanceof Error && err.name === 'AbortError') ||
            !isCurrentSession(startedOwner, startedEpoch) ||
            refreshSeqRef.current !== seq
          ) {
            return;
          }
          setCartState((prev) =>
            prev.ownerKey === startedOwner
              ? {
                  ...prev,
                  refreshStatus: 'error',
                  refreshError:
                    err instanceof Error
                      ? err.message
                      : 'Chưa thể đồng bộ giỏ hàng từ máy chủ. Vui lòng thử lại.',
                }
              : prev
          );
        }
        return;
      }

      // Guest or non-buyer role fallback: check live product status for local guest cart
      const currentItems = itemsRef.current;
      if (currentItems.length === 0) {
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? { ...prev, liveByProductId: {}, refreshStatus: 'ready', refreshError: null }
            : prev
        );
        return;
      }
      try {
        const results = await Promise.all(
          currentItems.map(async (item) => {
            const res = await marketplaceApi.fetchLiveProductStatus(item.productId);
            return { item, res };
          })
        );
        if (!isCurrentSession(startedOwner, startedEpoch) || refreshSeqRef.current !== seq) {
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
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? { ...prev, liveByProductId: nextLive, refreshStatus: 'ready', refreshError: null }
            : prev
        );
      } catch (err) {
        if (!isCurrentSession(startedOwner, startedEpoch) || refreshSeqRef.current !== seq) {
          return;
        }
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? {
                ...prev,
                refreshStatus: 'error',
                refreshError:
                  err instanceof Error
                    ? err.message
                    : 'Chưa kiểm tra được giá và tồn kho hiện tại. Vui lòng thử lại.',
              }
            : prev
        );
      }
    })().finally(() => {
      if (inFlightRefreshRef.current?.promise === run) {
        inFlightRefreshRef.current = null;
      }
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    });

    inFlightRefreshRef.current = { owner: startedOwner, epoch: startedEpoch, promise: run };
    return run;
  }, [applyServerCart, isAuthenticatedBuyer, isCurrentSession, userId]);

  // Immediately invalidate & abort previous session on every ownerKey change (including A -> B -> A).
  useEffect(() => {
    const ownerChanged = sessionOwnerRef.current !== ownerKey;
    if (ownerChanged) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      sessionOwnerRef.current = ownerKey;
      sessionEpochRef.current += 1;
      appliedCartVersionRef.current = 0;
      mutationSeqRef.current = 0;
      refreshSeqRef.current += 1;
      inFlightRefreshRef.current = null;
      baselineSnapshotRef.current = {};

      if (authLoading) {
        itemsRef.current = [];
        setCartState(createEmptyOwnedState(ownerKey, [], 'idle'));
        return;
      }
      if (userId === null) {
        const guest = readGuestCart();
        itemsRef.current = guest;
        setCartState(createEmptyOwnedState(ownerKey, guest, 'idle'));
        return;
      }
      itemsRef.current = [];
      setCartState(createEmptyOwnedState(ownerKey, [], isAuthenticatedBuyer ? 'loading' : 'idle'));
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
        setCartState((prev) => ({ ...prev, ownerKey, items: nextItems }));
        writeGuestCart(nextItems);
        return { success: true, message: 'Đã thêm món đồ vào giỏ hàng thành công!' };
      }

      const startedOwner = sessionOwnerRef.current;
      const startedEpoch = sessionEpochRef.current;
      setCartState((prev) =>
        prev.ownerKey === startedOwner
          ? { ...prev, isSyncing: true, mutationError: null, pendingRetry: null }
          : prev
      );
      try {
        const updated = await cartApi.addItem({
          productId: item.productId,
          quantity: qty,
          commandKey,
        });
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        applyServerCart(updated, { source: 'MUTATION', startedOwner, startedEpoch });
        return {
          success: true,
          message: 'Đã thêm món đồ vào giỏ hàng thành công!',
        };
      } catch (err) {
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const apiErr = err as CartApiError;
        const msg = !apiErr?.status
          ? 'Chưa thể xác nhận kết quả thêm giỏ do mất kết nối. Vui lòng thử lại.'
          : apiErr.message || 'Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại.';
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? {
                ...prev,
                mutationError: msg,
                pendingRetry:
                  !apiErr?.status || apiErr.status >= 500
                    ? { type: 'ADD', item, commandKey, ownerKey: startedOwner, sessionEpoch: startedEpoch }
                    : prev.pendingRetry,
              }
            : prev
        );
        return { success: false, message: msg };
      } finally {
        if (isCurrentSession(startedOwner, startedEpoch)) {
          setCartState((prev) => (prev.ownerKey === startedOwner ? { ...prev, isSyncing: false } : prev));
        }
      }
    },
    [applyServerCart, authLoading, isAuthenticatedBuyer, isCurrentSession, ownerKey]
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
        setCartState((prev) => ({ ...prev, ownerKey, items: nextItems }));
        writeGuestCart(nextItems);
        return { success: true, message: 'Đã cập nhật số lượng.' };
      }

      const startedOwner = sessionOwnerRef.current;
      const startedEpoch = sessionEpochRef.current;
      setCartState((prev) =>
        prev.ownerKey === startedOwner
          ? { ...prev, isSyncing: true, mutationError: null, pendingRetry: null }
          : prev
      );
      try {
        const updated = await cartApi.updateItemQuantity(productId, {
          quantity: safeQty,
          expectedItemVersion,
          commandKey,
        });
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        applyServerCart(updated, { source: 'MUTATION', startedOwner, startedEpoch });
        return { success: true, message: 'Đã cập nhật số lượng.' };
      } catch (err) {
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const apiErr = err as CartApiError;
        const msg = apiErr?.message || 'Không thể cập nhật số lượng. Vui lòng thử lại.';
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? {
                ...prev,
                mutationError: msg,
                pendingRetry:
                  !apiErr?.status || apiErr.status >= 500
                    ? {
                        type: 'QTY',
                        productId,
                        quantity: safeQty,
                        expectedItemVersion,
                        commandKey,
                        ownerKey: startedOwner,
                        sessionEpoch: startedEpoch,
                      }
                    : null,
              }
            : prev
        );
        if (apiErr?.status === 409) {
          // Reload authoritative DB cart when conflict / stock change occurs
          void refreshCartItems();
        }
        return { success: false, message: msg };
      } finally {
        if (isCurrentSession(startedOwner, startedEpoch)) {
          setCartState((prev) => (prev.ownerKey === startedOwner ? { ...prev, isSyncing: false } : prev));
        }
      }
    },
    [applyServerCart, isAuthenticatedBuyer, isCurrentSession, ownerKey, refreshCartItems]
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
        setCartState((prev) => {
          const nextLive = { ...prev.liveByProductId };
          delete nextLive[productId];
          return { ...prev, ownerKey, items: nextItems, liveByProductId: nextLive };
        });
        writeGuestCart(nextItems);
        return { success: true, message: 'Đã xóa khỏi giỏ hàng.' };
      }

      const startedOwner = sessionOwnerRef.current;
      const startedEpoch = sessionEpochRef.current;
      setCartState((prev) =>
        prev.ownerKey === startedOwner
          ? { ...prev, isSyncing: true, mutationError: null, pendingRetry: null }
          : prev
      );
      try {
        const updated = await cartApi.removeItem(productId, commandKey);
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        delete baselineSnapshotRef.current[productId];
        applyServerCart(updated, { source: 'MUTATION', startedOwner, startedEpoch });
        return { success: true, message: 'Đã xóa khỏi giỏ hàng.' };
      } catch (err) {
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const apiErr = err as CartApiError;
        const msg = apiErr?.message || 'Không thể xóa sản phẩm khỏi giỏ hàng.';
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? {
                ...prev,
                mutationError: msg,
                pendingRetry:
                  !apiErr?.status || apiErr.status >= 500
                    ? { type: 'DEL', productId, commandKey, ownerKey: startedOwner, sessionEpoch: startedEpoch }
                    : prev.pendingRetry,
              }
            : prev
        );
        return { success: false, message: msg };
      } finally {
        if (isCurrentSession(startedOwner, startedEpoch)) {
          setCartState((prev) => (prev.ownerKey === startedOwner ? { ...prev, isSyncing: false } : prev));
        }
      }
    },
    [applyServerCart, isAuthenticatedBuyer, isCurrentSession, ownerKey]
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
        setCartState((prev) => ({ ...prev, ownerKey, items: nextItems }));
        writeGuestCart(nextItems);
        return;
      }
      const startedOwner = sessionOwnerRef.current;
      const startedEpoch = sessionEpochRef.current;
      for (const productId of productIds) {
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return;
        }
        await removeFromCart(productId);
      }
    },
    [isAuthenticatedBuyer, isCurrentSession, ownerKey, removeFromCart]
  );

  const executeClearCart = useCallback(
    async (commandKey: string): Promise<CartMutationResult> => {
      if (!isAuthenticatedBuyer) {
        itemsRef.current = [];
        setCartState((prev) => ({ ...prev, ownerKey, items: [], liveByProductId: {} }));
        writeGuestCart([]);
        return { success: true, message: 'Đã xóa toàn bộ giỏ hàng.' };
      }
      const startedOwner = sessionOwnerRef.current;
      const startedEpoch = sessionEpochRef.current;
      setCartState((prev) =>
        prev.ownerKey === startedOwner
          ? { ...prev, isSyncing: true, mutationError: null, pendingRetry: null }
          : prev
      );
      try {
        const updated = await cartApi.clearCart(commandKey);
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        baselineSnapshotRef.current = {};
        applyServerCart(updated, { source: 'MUTATION', startedOwner, startedEpoch });
        return { success: true, message: 'Đã xóa toàn bộ giỏ hàng.' };
      } catch (err) {
        if (!isCurrentSession(startedOwner, startedEpoch)) {
          return { success: false, message: 'Phiên đăng nhập đã thay đổi.' };
        }
        const msg = err instanceof Error ? err.message : 'Không thể xóa giỏ hàng.';
        setCartState((prev) =>
          prev.ownerKey === startedOwner
            ? {
                ...prev,
                mutationError: msg,
                pendingRetry: { type: 'CLEAR', commandKey, ownerKey: startedOwner, sessionEpoch: startedEpoch },
              }
            : prev
        );
        return { success: false, message: msg };
      } finally {
        if (isCurrentSession(startedOwner, startedEpoch)) {
          setCartState((prev) => (prev.ownerKey === startedOwner ? { ...prev, isSyncing: false } : prev));
        }
      }
    },
    [applyServerCart, isAuthenticatedBuyer, isCurrentSession, ownerKey]
  );

  const clearCart = useCallback(
    () => executeClearCart(createCartCommandKey('CLEAR')),
    [executeClearCart]
  );

  const retryLastMutation = useCallback(async (): Promise<CartMutationResult> => {
    if (!pendingRetry || !isCurrentSession(pendingRetry.ownerKey, pendingRetry.sessionEpoch)) {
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
  }, [
    executeAddToCart,
    executeClearCart,
    executeRemoveItem,
    executeUpdateQuantity,
    isCurrentSession,
    pendingRetry,
    refreshCartItems,
  ]);

  const acknowledgePriceChange = useCallback(
    (productId: number) => {
      const snap = liveByProductId[productId];
      if (!snap || snap.livePrice === null) return;
      baselineSnapshotRef.current[productId] = {
        price: snap.livePrice,
        returnAllowed: snap.returnAllowed ?? null,
      };
      setCartState((prev) => {
        if (prev.ownerKey !== ownerKey) return prev;
        const nextItems = prev.items.map((item) =>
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
        itemsRef.current = nextItems;
        if (!isAuthenticatedBuyer) writeGuestCart(nextItems);

        const cur = prev.liveByProductId[productId];
        const nextLive = { ...prev.liveByProductId };
        if (cur) {
          const item = nextItems.find((i) => i.productId === productId);
          const qty = Math.max(1, item?.quantity ?? 1);
          const nextStatus: CartItemLiveStatus =
            cur.quantityAvailable <= 0
              ? 'OUT_OF_STOCK'
              : qty > cur.quantityAvailable
                ? 'INSUFFICIENT_STOCK'
                : 'OK';
          nextLive[productId] = { ...cur, status: nextStatus, returnPolicyChanged: false };
        }
        return { ...prev, items: nextItems, liveByProductId: nextLive };
      });
    },
    [isAuthenticatedBuyer, liveByProductId, ownerKey]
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
    const effectivePrice = appliedOffer(item)?.price ??
      (snap?.livePrice !== null && snap?.livePrice !== undefined ? snap.livePrice : item.price || 0);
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
        dismissImportNotice: () =>
          setCartState((prev) => (prev.ownerKey === ownerKey ? { ...prev, importNotice: null } : prev)),
        clearMutationError: () =>
          setCartState((prev) =>
            prev.ownerKey === ownerKey ? { ...prev, mutationError: null, pendingRetry: null } : prev
          ),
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
