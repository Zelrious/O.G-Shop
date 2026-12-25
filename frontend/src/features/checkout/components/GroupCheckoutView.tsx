import { Badge } from '../../../shared/components/Badge/Badge';
import { Button } from '../../../shared/components/Button/Button';
import { Icon } from '../../../shared/components/Icon/Icon';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { Select } from '../../../shared/components/Select/Select';
import { formatNumber, formatVnd } from '../../../shared/utils/currency';
import { MoneyRow } from '../../orders/components/OrderKit';
import { orderStatusLabel } from '../../orders/orderStatus';
import '../checkout.css';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useCart } from '../../../shared/context';
import { CART_CHECKOUT_SELECTION_KEY } from '../../../pages/CartPage';
import {
  checkoutApi,
  CheckoutApiError,
  createBuyNowCommandKey,
  GroupCheckoutItemIssue,
  GroupCheckoutPreviewItemInput,
  GroupCheckoutPreviewResponse,
  GroupCheckoutResponse,
  PaymentGroupPreview,
} from '../checkoutApi';
import { QuickFaceAuthModal } from '../../verification/components/QuickFaceAuthModal';
import { profileApi } from '../../profile/profileApi';
import { AuthContext } from '../../auth/context';

export interface CartSelectionItem {
  productId: number;
  quantity: number;
  expectedUnitPrice?: number | null;
  acceptedOfferId?: number | null;
  expectedReturnAllowed?: boolean | null;
  title?: string;
}

const DELIVERY_LABELS: Record<string, string> = {
  CARRIER: 'Giao tận nơi qua GHN',
  SELF_PICKUP: 'Tự đến lấy',
  SELF_DELIVERY: 'Người bán tự giao',
};

const DELIVERY_NOTES: Record<string, string> = {
  CARRIER: 'Kiểm tra hàng khi nhận',
  SELF_PICKUP: 'Không mất phí giao',
  SELF_DELIVERY: 'Không mất phí giao',
};

const PAYMENT_LABELS: Record<string, string> = {
  VNPAY: 'VNPay',
  E_WALLET_MOCK: 'Ví điện tử (thử nghiệm)',
  BANK_TRANSFER_MOCK: 'Chuyển khoản (thử nghiệm)',
};

const COMMAND_KEYS_STORAGE_KEY = 'og_cart_checkout_command_keys';
const PENDING_RECOVERY_STORAGE_KEY = 'og_cart_checkout_pending_recovery';

// Minimal, PII-free pending recovery metadata stored before POST /commerce/checkout/groups.
// Never stores recipientName, phoneNumber, shipping address, or full request payload.
interface PendingCheckoutItem {
  productId: number;
  quantity: number;
  expectedReturnAllowed: boolean;
  expectedUnitPrice: number;
  acceptedOfferId?: number;
}

interface PendingCheckoutRecovery {
  accountId: string | number;
  commandKey: string;
  fingerprint: string;
  deliveryMethod: 'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY';
  carrier: string | null;
  paymentMethod: 'VNPAY' | 'E_WALLET_MOCK' | 'BANK_TRANSFER_MOCK';
  voucherCode: string;
  coinsRequested: number;
  expectedTotal: number;
  productIds: number[];
  items: PendingCheckoutItem[];
  status: 'PENDING' | 'NOT_FOUND_YET' | 'UNCONFIRMED';
  updatedAt: string;
}

type RecoveryState =
  | { status: 'IDLE' }
  | { status: 'CHECKING'; pending: PendingCheckoutRecovery }
  | { status: 'NOT_FOUND_YET'; pending: PendingCheckoutRecovery; message: string }
  | { status: 'UNCONFIRMED'; pending: PendingCheckoutRecovery; message: string };

function pendingRecoveryStorageKey(currentAccountId: string | number): string {
  return `${PENDING_RECOVERY_STORAGE_KEY}:${currentAccountId}`;
}

function parsePendingRecoveryRaw(raw: string | null): PendingCheckoutRecovery | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingCheckoutRecovery>;
    if (
      parsed &&
      typeof parsed.commandKey === 'string' &&
      parsed.commandKey.trim().length > 0 &&
      typeof parsed.fingerprint === 'string' &&
      parsed.accountId !== undefined &&
      parsed.accountId !== null &&
      String(parsed.accountId).trim().length > 0
    ) {
      const parsedItems: PendingCheckoutItem[] = Array.isArray(parsed.items)
        ? parsed.items.filter(
            (it): it is PendingCheckoutItem =>
              Boolean(it) &&
              typeof it.productId === 'number' &&
              typeof it.quantity === 'number' &&
              typeof it.expectedReturnAllowed === 'boolean' &&
              typeof it.expectedUnitPrice === 'number'
          )
        : [];
      const productIds = Array.isArray(parsed.productIds)
        ? parsed.productIds.filter((id): id is number => typeof id === 'number')
        : parsedItems.map((it) => it.productId);
      return {
        accountId: parsed.accountId,
        commandKey: parsed.commandKey,
        fingerprint: parsed.fingerprint,
        deliveryMethod:
          parsed.deliveryMethod === 'SELF_PICKUP' || parsed.deliveryMethod === 'SELF_DELIVERY'
            ? parsed.deliveryMethod
            : 'CARRIER',
        carrier: typeof parsed.carrier === 'string' ? parsed.carrier : null,
        paymentMethod:
          parsed.paymentMethod === 'E_WALLET_MOCK' || parsed.paymentMethod === 'BANK_TRANSFER_MOCK'
            ? parsed.paymentMethod
            : 'VNPAY',
        voucherCode: typeof parsed.voucherCode === 'string' ? parsed.voucherCode : '',
        coinsRequested: typeof parsed.coinsRequested === 'number' && parsed.coinsRequested > 0 ? parsed.coinsRequested : 0,
        expectedTotal: typeof parsed.expectedTotal === 'number' && parsed.expectedTotal >= 0 ? parsed.expectedTotal : 0,
        productIds,
        items: parsedItems,
        status:
          parsed.status === 'UNCONFIRMED'
            ? 'UNCONFIRMED'
            : parsed.status === 'NOT_FOUND_YET'
              ? 'NOT_FOUND_YET'
              : 'PENDING',
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function loadPendingRecovery(currentAccountId: string | number): PendingCheckoutRecovery | null {
  try {
    const scopedKey = pendingRecoveryStorageKey(currentAccountId);
    const scopedRecord = parsePendingRecoveryRaw(sessionStorage.getItem(scopedKey));
    if (scopedRecord && String(scopedRecord.accountId) === String(currentAccountId)) {
      // Existing per-Buyer pending record takes precedence; legacy shared key must never overwrite it.
      return scopedRecord;
    }
    // Migrate legacy shared key ONLY when accountId matches this Buyer and no per-Buyer pending record exists.
    const legacyRecord = parsePendingRecoveryRaw(sessionStorage.getItem(PENDING_RECOVERY_STORAGE_KEY));
    if (legacyRecord && String(legacyRecord.accountId) === String(currentAccountId)) {
      sessionStorage.setItem(scopedKey, JSON.stringify(legacyRecord));
      sessionStorage.removeItem(PENDING_RECOVERY_STORAGE_KEY);
      return legacyRecord;
    }
    return null;
  } catch {
    return null;
  }
}

function savePendingRecovery(currentAccountId: string | number, record: PendingCheckoutRecovery) {
  try {
    sessionStorage.setItem(
      pendingRecoveryStorageKey(currentAccountId),
      JSON.stringify({ ...record, accountId: currentAccountId })
    );
  } catch {
    // ignore
  }
}

function clearPendingRecovery(currentAccountId: string | number) {
  try {
    sessionStorage.removeItem(pendingRecoveryStorageKey(currentAccountId));
    const legacyRecord = parsePendingRecoveryRaw(sessionStorage.getItem(PENDING_RECOVERY_STORAGE_KEY));
    if (legacyRecord && String(legacyRecord.accountId) === String(currentAccountId)) {
      sessionStorage.removeItem(PENDING_RECOVERY_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function isLostResponseOrServerError(err: unknown): boolean {
  const apiErr = err as CheckoutApiError | undefined;
  if (typeof apiErr?.status === 'number') {
    return apiErr.status >= 500;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'NetworkError') {
      return true;
    }
    if (/failed to fetch|network|timeout|abort|load failed|disconnect|econn/i.test(err.message)) {
      return true;
    }
  }
  return false;
}

function isCommandKeyConflict(err: unknown): boolean {
  const apiErr = err as CheckoutApiError | undefined;
  if (apiErr?.status !== 409) {
    return false;
  }
  if (apiErr.code === 'COMMAND_KEY_CONFLICT') {
    return true;
  }
  return typeof apiErr.message === 'string' && apiErr.message.includes('COMMAND_KEY_CONFLICT');
}

// The stored selection is newer than the history state, which survives reloads unchanged.
// Scoped by accountId so Buyer A's selection never leaks into Buyer B's session.
function loadInitialSelection(
  currentAccountId: string | number,
  stateSelection?: CartSelectionItem[]
): CartSelectionItem[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(CART_CHECKOUT_SELECTION_KEY) ?? 'null') as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'accountId' in parsed &&
      'items' in parsed
    ) {
      const envelope = parsed as { accountId: string | number; items: unknown };
      if (String(envelope.accountId) === String(currentAccountId) && Array.isArray(envelope.items)) {
        return envelope.items as CartSelectionItem[];
      }
      return stateSelection ?? [];
    }
    if (Array.isArray(parsed)) {
      return parsed as CartSelectionItem[];
    }
  } catch {
    // ignore
  }
  return stateSelection ?? [];
}

function saveCartSelection(currentAccountId: string | number, items: CartSelectionItem[]) {
  try {
    sessionStorage.setItem(
      CART_CHECKOUT_SELECTION_KEY,
      JSON.stringify({ accountId: currentAccountId, items })
    );
  } catch {
    // ignore
  }
}

// Only a hash of the confirmed content is stored, never the address or phone number itself.
async function hashFingerprint(content: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Command keys survive a reload so that a repeated confirmation replays the same order,
// scoped per accountId so one Buyer's keys never leak into another Buyer's session.
function commandKeysStorageKey(currentAccountId: string | number): string {
  return `${COMMAND_KEYS_STORAGE_KEY}:${currentAccountId}`;
}

function loadCommandKeys(currentAccountId: string | number): Record<string, string> {
  try {
    const scoped = sessionStorage.getItem(commandKeysStorageKey(currentAccountId));
    if (scoped) {
      return JSON.parse(scoped) as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

function saveCommandKeys(currentAccountId: string | number, keys: Record<string, string>) {
  try {
    sessionStorage.setItem(commandKeysStorageKey(currentAccountId), JSON.stringify(keys));
  } catch {
    // ignore
  }
}

export const GroupCheckoutView: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { items: cartItems, removeItems, refreshCartItems } = useCart();
  const authContext = useContext(AuthContext);
  const authLoading = authContext?.isLoading ?? false;
  const accountId = authContext?.user?.userId ?? 'guest';

  const routeState = (location.state as { cartSelection?: CartSelectionItem[] } | null) ?? null;
  // Only items still in the cart: ordered ones were removed from it and must not come back.
  const [selectedItems, setSelectedItems] = useState<CartSelectionItem[]>(() =>
    loadInitialSelection(accountId, routeState?.cartSelection).filter((s) =>
      cartItems.some((c) => c.productId === s.productId)
    )
  );
  const syncedSelectionAccountRef = useRef<string | null>(null);

  // Sync selectedItems when authenticated account changes or once CartProvider hydrates cartItems after reload.
  useEffect(() => {
    if (authLoading) return;
    const targetAccount = String(accountId);
    const initial = loadInitialSelection(accountId, routeState?.cartSelection);
    if (syncedSelectionAccountRef.current === targetAccount) {
      return;
    }
    const filtered = initial.filter((s) => cartItems.some((c) => c.productId === s.productId));
    setSelectedItems(filtered);
    // Wait for CartProvider to hydrate items on full page reload before locking sync for this account.
    if (initial.length === 0 || filtered.length > 0) {
      syncedSelectionAccountRef.current = targetAccount;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, authLoading, cartItems]);

  const [deliveryMethod, setDeliveryMethod] = useState<'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY'>('CARRIER');
  const [paymentMethod, setPaymentMethod] = useState<'VNPAY' | 'E_WALLET_MOCK' | 'BANK_TRANSFER_MOCK'>('VNPAY');
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucherCode, setAppliedVoucherCode] = useState<string>('');
  const [coinsRequested, setCoinsRequested] = useState<number>(0);

  const [recipientName, setRecipientName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [province, setProvince] = useState('');
  const [district, setDistrict] = useState('');
  const [ward, setWard] = useState('');
  const [detailAddress, setDetailAddress] = useState('');

  const [preview, setPreview] = useState<GroupCheckoutPreviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reconfirmed, setReconfirmed] = useState<boolean>(false);

  const [submittingGroupIndex, setSubmittingGroupIndex] = useState<number | null>(null);
  const [completedGroups, setCompletedGroups] = useState<GroupCheckoutResponse[]>([]);
  const [quickAuthModalOpen, setQuickAuthModalOpen] = useState(false);
  const [quickAuthResultId, setQuickAuthResultId] = useState<string | null>(null);

  const [recoveryState, setRecoveryState] = useState<RecoveryState>({ status: 'IDLE' });
  const [recoveryResolved, setRecoveryResolved] = useState<boolean>(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [retryingPending, setRetryingPending] = useState<boolean>(false);

  const activeSessionRef = useRef<{ accountId: string | number; epoch: number }>({
    accountId,
    epoch: 0,
  });

  const isCurrentSession = useCallback(
    (reqAccountId: string | number, reqEpoch: number) =>
      String(activeSessionRef.current.accountId) === String(reqAccountId) &&
      activeSessionRef.current.epoch === reqEpoch,
    []
  );

  // Immediately invalidate any in-flight async operations and clear transient state on account switch.
  useEffect(() => {
    if (authLoading) return;
    if (String(activeSessionRef.current.accountId) !== String(accountId)) {
      activeSessionRef.current = {
        accountId,
        epoch: activeSessionRef.current.epoch + 1,
      };
      setRecoveryState({ status: 'IDLE' });
      setRecoveryResolved(false);
      setRecoveryNotice(null);
      setCompletedGroups([]);
      setPreview(null);
      setError(null);
      setReconfirmed(false);
      setSubmittingGroupIndex(null);
      setRetryingPending(false);
      setVoucherInput('');
      setAppliedVoucherCode('');
      setCoinsRequested(0);
      setQuickAuthResultId(null);
      setRecipientName('');
      setPhoneNumber('');
      setProvince('');
      setDistrict('');
      setWard('');
      setDetailAddress('');
    }
  }, [accountId, authLoading]);

  useEffect(() => {
    if (authLoading) return;
    const reqAccountId = accountId;
    const reqEpoch = activeSessionRef.current.epoch;
    profileApi
      .getAddresses()
      .then((addresses) => {
        if (!isCurrentSession(reqAccountId, reqEpoch)) return;
        const saved = addresses.find((a) => a.isDefault) ?? addresses[0];
        if (!saved) return;
        // Never overwrite what the Buyer already typed.
        setRecipientName((v) => v || saved.recipientName);
        setPhoneNumber((v) => v || saved.phoneNumber);
        setProvince((v) => v || saved.province);
        setDistrict((v) => v || saved.district);
        setWard((v) => v || saved.ward);
        setDetailAddress((v) => v || saved.detailAddress);
      })
      .catch(() => {
        // The Buyer can still type the address.
      });
  }, [accountId, authLoading, isCurrentSession]);

  const applyResolvedGroup = useCallback(
    (
      response: GroupCheckoutResponse,
      fallbackProductIds: number[],
      reqAccountId: string | number,
      reqEpoch: number,
      fingerprint?: string
    ) => {
      // Never mutate UI, cart, or storage if the active account changed while the request was in flight.
      if (!isCurrentSession(reqAccountId, reqEpoch)) {
        return;
      }
      clearPendingRecovery(reqAccountId);
      if (fingerprint) {
        const usedKeys = loadCommandKeys(reqAccountId);
        delete usedKeys[fingerprint];
        saveCommandKeys(reqAccountId, usedKeys);
      }
      // A voucher, coin choice and face check belong to the group just created.
      setVoucherInput('');
      setAppliedVoucherCode('');
      setCoinsRequested(0);
      setQuickAuthResultId(null);
      setRecoveryNotice(null);
      setRecoveryState({ status: 'IDLE' });

      // Backend GroupCheckoutService atomically deducted only purchased quantities from DB cart;
      // refreshCartItems() syncs the UI without clobbering items/quantities added on other devices.
      const orderedProductIds = response.orders.flatMap((o) =>
        (o.items ?? []).map((it) => it.productId)
      );
      const idsToRemove = orderedProductIds.length > 0 ? orderedProductIds : fallbackProductIds;
      if (idsToRemove.length > 0) {
        if (reqAccountId === 'guest') {
          void removeItems(idsToRemove);
        } else {
          void refreshCartItems();
        }
        setSelectedItems((prev) => {
          const remaining = prev.filter((i) => !idsToRemove.includes(i.productId));
          saveCartSelection(reqAccountId, remaining);
          return remaining;
        });
      }

      if (response.expectedTotal === 0 || response.state === 'PAID') {
        setCompletedGroups((prev) => (prev.some((g) => g.groupId === response.groupId) ? prev : [...prev, response]));
        setRecoveryResolved(true);
      } else {
        navigate(`/checkout/payment?groupId=${response.groupId}`, {
          state: { groupCheckout: response },
        });
      }
    },
    [isCurrentSession, navigate, refreshCartItems, removeItems]
  );

  const verifyPendingRecovery = useCallback(
    async (pending: PendingCheckoutRecovery, reqAccountId: string | number, reqEpoch: number) => {
      if (!isCurrentSession(reqAccountId, reqEpoch)) {
        return;
      }
      setRecoveryState({ status: 'CHECKING', pending });
      setError(null);
      try {
        const recovered = await checkoutApi.getCheckoutGroupByCommandKey(pending.commandKey);
        if (!isCurrentSession(reqAccountId, reqEpoch)) {
          return;
        }
        applyResolvedGroup(recovered, pending.productIds, reqAccountId, reqEpoch, pending.fingerprint);
      } catch (err) {
        if (!isCurrentSession(reqAccountId, reqEpoch)) {
          return;
        }
        const apiErr = err as CheckoutApiError | undefined;
        if (apiErr?.status === 404) {
          // A 404 does NOT prove the previous in-flight request will never commit.
          // Keep the pending attempt & old commandKey locked, restore non-PII selections,
          // and let the Buyer re-check or continue the exact same attempt with the same key.
          const keys = loadCommandKeys(reqAccountId);
          if (!keys[pending.fingerprint]) {
            saveCommandKeys(reqAccountId, { ...keys, [pending.fingerprint]: pending.commandKey });
          }
          const notFoundPending: PendingCheckoutRecovery = {
            ...pending,
            accountId: reqAccountId,
            status: 'NOT_FOUND_YET',
            updatedAt: new Date().toISOString(),
          };
          savePendingRecovery(reqAccountId, notFoundPending);
          setDeliveryMethod(pending.deliveryMethod);
          setPaymentMethod(pending.paymentMethod);
          setVoucherInput(pending.voucherCode);
          setAppliedVoucherCode(pending.voucherCode);
          setCoinsRequested(pending.coinsRequested);
          setRecoveryState({
            status: 'NOT_FOUND_YET',
            pending: notFoundPending,
            message:
              'Chưa thấy nhóm đơn hàng cho mã thao tác trước trên hệ thống. Yêu cầu cũ có thể vẫn đang được xử lý hoặc chưa tới máy chủ. Hệ thống giữ nguyên mã thao tác cũ để tránh tạo trùng đơn.',
          });
          setLoading(false);
          return;
        }
        if (apiErr?.status === 403) {
          // Owned by another account: never expose or reuse.
          setRecoveryState({ status: 'IDLE' });
          setRecoveryResolved(true);
          return;
        }
        // Network error / 5xx: outcome still unknown — keep UNCONFIRMED to prevent duplicate creation.
        const unconfirmed: PendingCheckoutRecovery = {
          ...pending,
          accountId: reqAccountId,
          status: 'UNCONFIRMED',
          updatedAt: new Date().toISOString(),
        };
        savePendingRecovery(reqAccountId, unconfirmed);
        setRecoveryState({
          status: 'UNCONFIRMED',
          pending: unconfirmed,
          message:
            'Chưa thể xác minh kết quả lượt đặt hàng trước do lỗi kết nối. Hệ thống giữ trạng thái chờ xác minh để tránh tạo trùng đơn.',
        });
        setLoading(false);
      }
    },
    [applyResolvedGroup, isCurrentSession]
  );

  // Check for a pending checkout attempt for THIS buyer BEFORE running previewGroupCheckout.
  useEffect(() => {
    if (authLoading) {
      return;
    }
    const reqAccountId = accountId;
    const reqEpoch = activeSessionRef.current.epoch;
    const pending = loadPendingRecovery(reqAccountId);
    if (!pending) {
      setRecoveryState({ status: 'IDLE' });
      setRecoveryResolved(true);
      return;
    }
    void verifyPendingRecovery(pending, reqAccountId, reqEpoch);
  }, [accountId, authLoading, verifyPendingRecovery]);

  const fetchPreview = useCallback(async () => {
    const reqAccountId = accountId;
    const reqEpoch = activeSessionRef.current.epoch;
    if (selectedItems.length === 0) {
      setPreview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payloadItems: GroupCheckoutPreviewItemInput[] = selectedItems.map((i) => ({
        productId: i.productId,
        quantity: Math.max(1, i.quantity),
        expectedUnitPrice: i.expectedUnitPrice ?? null,
        ...(i.acceptedOfferId != null && { acceptedOfferId: i.acceptedOfferId }),
        expectedReturnAllowed: i.expectedReturnAllowed ?? null,
      }));
      const res = await checkoutApi.previewGroupCheckout({
        deliveryMethod,
        carrier: deliveryMethod === 'CARRIER' ? 'GHN' : null,
        voucherCode: appliedVoucherCode || null,
        coinsRequested: coinsRequested > 0 ? coinsRequested : 0,
        items: payloadItems,
      });
      if (!isCurrentSession(reqAccountId, reqEpoch)) return;
      setPreview(res);
      setReconfirmed(false);
    } catch (err) {
      if (!isCurrentSession(reqAccountId, reqEpoch)) return;
      setError((err as Error).message || 'Không thể tải xem trước đơn hàng nhóm.');
    } finally {
      if (isCurrentSession(reqAccountId, reqEpoch)) {
        setLoading(false);
      }
    }
  }, [accountId, selectedItems, deliveryMethod, appliedVoucherCode, coinsRequested, isCurrentSession]);

  useEffect(() => {
    if (authLoading || !recoveryResolved || recoveryState.status !== 'IDLE') {
      return;
    }
    void fetchPreview();
  }, [authLoading, recoveryResolved, recoveryState.status, fetchPreview]);

  const blockingIssues = useMemo(
    () => (preview?.issues ?? []).filter((i) => i.severity === 'BLOCKING'),
    [preview]
  );
  const reconfirmIssues = useMemo(
    () => (preview?.issues ?? []).filter((i) => i.severity === 'RECONFIRM_REQUIRED'),
    [preview]
  );
  const infoIssues = useMemo(
    () => (preview?.issues ?? []).filter((i) => i.severity === 'INFO'),
    [preview]
  );

  const handleRemoveItemFromSelection = (productId: number) => {
    setSelectedItems((prev) => {
      const next = prev.filter((i) => i.productId !== productId);
      saveCartSelection(accountId, next);
      return next;
    });
  };

  const handleUseListedPrice = (issue: GroupCheckoutItemIssue) => {
    setSelectedItems((prev) => {
      const next = prev.map((item) => item.productId === issue.productId
        ? { ...item, acceptedOfferId: null, expectedUnitPrice: issue.currentUnitPrice ?? null }
        : item);
      saveCartSelection(accountId, next);
      return next;
    });
  };

  const handleAcceptIssueChange = (issue: GroupCheckoutItemIssue) => {
    setSelectedItems((prev) => {
      const next = prev.map((item) => {
        if (item.productId !== issue.productId) return item;
        return {
          ...item,
          quantity:
            issue.code === 'QUANTITY_REDUCED' && issue.availableQuantity && issue.availableQuantity > 0
              ? issue.availableQuantity
              : item.quantity,
          expectedUnitPrice:
            issue.code === 'PRICE_CHANGED' && issue.currentUnitPrice != null
              ? issue.currentUnitPrice
              : item.expectedUnitPrice,
          expectedReturnAllowed:
            issue.code === 'RETURN_POLICY_CHANGED' && issue.currentReturnAllowed != null
              ? issue.currentReturnAllowed
              : item.expectedReturnAllowed,
        };
      });
      saveCartSelection(accountId, next);
      return next;
    });
  };

  const handleSubmitGroup = async (group: PaymentGroupPreview) => {
    if (submittingGroupIndex !== null) return;
    if (recoveryState.status !== 'IDLE') return;
    if (preview?.requiresReconfirmation && !reconfirmed) {
      setError('Có thay đổi về giá, tồn kho hoặc chính sách trả. Vui lòng tích xác nhận lại trước khi đặt hàng.');
      return;
    }
    if (group.requiresQuickAuth && !quickAuthResultId) {
      setQuickAuthModalOpen(true);
      return;
    }

    const groupItems = group.orders.flatMap((o) =>
      o.items.map((item) => {
        const acceptedOfferId = item.priceSource === 'OFFER'
          ? selectedItems.find((s) => s.productId === item.productId)?.acceptedOfferId
          : null;
        return {
          productId: item.productId,
          quantity: item.quantity,
          expectedReturnAllowed: item.returnAllowed,
          expectedUnitPrice: item.agreedPrice,
          ...(acceptedOfferId != null && { acceptedOfferId }),
        };
      })
    );
    if (groupItems.length === 0) return;

    const shippingAddress = {
      recipientName: recipientName.trim(),
      phoneNumber: phoneNumber.trim(),
      province: province.trim(),
      district: district.trim(),
      ward: ward.trim(),
      detailAddress: detailAddress.trim(),
    };
    if (Object.values(shippingAddress).some((v) => !v)) {
      setError('Vui lòng nhập đầy đủ địa chỉ nhận hàng.');
      return;
    }

    const reqAccountId = accountId;
    const reqEpoch = activeSessionRef.current.epoch;
    const voucherCode = group.groupIndex === 1 && appliedVoucherCode && !preview?.voucherError ? appliedVoucherCode : null;
    const coins = group.groupIndex === 1 ? group.coinsUsed : 0;
    // One key per account and per confirmed content: a lost response is retried with the same key,
    // while a re-confirmed (changed) checkout gets a new one.
    const fingerprint = await hashFingerprint([reqAccountId, group.deliveryMethod, paymentMethod, shippingAddress, groupItems, voucherCode, coins, group.expectedTotal]);
    if (!isCurrentSession(reqAccountId, reqEpoch)) return;
    const commandKeys = loadCommandKeys(reqAccountId);
    const commandKey = commandKeys[fingerprint] ?? createBuyNowCommandKey(groupItems[0].productId);
    saveCommandKeys(reqAccountId, { ...commandKeys, [fingerprint]: commandKey });

    // Persist minimal, PII-free pending recovery record BEFORE sending POST /commerce/checkout/groups
    // so that a page reload or dropped response can look up the outcome by commandKey first.
    const pendingRecord: PendingCheckoutRecovery = {
      accountId: reqAccountId,
      commandKey,
      fingerprint,
      deliveryMethod: group.deliveryMethod,
      carrier: group.deliveryMethod === 'CARRIER' ? group.carrier || 'GHN' : null,
      paymentMethod,
      voucherCode: voucherCode ?? '',
      coinsRequested: coins,
      expectedTotal: group.expectedTotal,
      productIds: groupItems.map((i) => i.productId),
      items: groupItems,
      status: 'PENDING',
      updatedAt: new Date().toISOString(),
    };
    savePendingRecovery(reqAccountId, pendingRecord);

    setSubmittingGroupIndex(group.groupIndex);
    setError(null);
    setRecoveryNotice(null);
    try {
      const response = await checkoutApi.groupCheckout({
        commandKey,
        shippingAddress,
        deliveryMethod: group.deliveryMethod,
        carrier: group.deliveryMethod === 'CARRIER' ? group.carrier || 'GHN' : null,
        paymentMethod,
        voucherCode,
        expectedTotal: group.expectedTotal,
        coinsRequested: coins,
        items: groupItems,
        quickAuthResultId: group.requiresQuickAuth ? quickAuthResultId : null,
      });

      if (!isCurrentSession(reqAccountId, reqEpoch)) return;
      applyResolvedGroup(response, groupItems.map((i) => i.productId), reqAccountId, reqEpoch, fingerprint);
    } catch (err) {
      if (!isCurrentSession(reqAccountId, reqEpoch)) return;
      if (isCommandKeyConflict(err)) {
        // Backend reports the commandKey was already used (e.g. original request committed with a different
        // manual address while reload populated the default address). Keep pending lock and look up by key.
        savePendingRecovery(reqAccountId, pendingRecord);
        await verifyPendingRecovery(pendingRecord, reqAccountId, reqEpoch);
      } else if (isLostResponseOrServerError(err)) {
        const unconfirmed: PendingCheckoutRecovery = {
          ...pendingRecord,
          status: 'UNCONFIRMED',
          updatedAt: new Date().toISOString(),
        };
        savePendingRecovery(reqAccountId, unconfirmed);
        setRecoveryState({
          status: 'UNCONFIRMED',
          pending: unconfirmed,
          message:
            'Mất kết nối hoặc chưa nhận được phản hồi từ hệ thống khi tạo đơn. Hệ thống đang giữ trạng thái chờ xác minh để tránh tạo trùng đơn.',
        });
      } else {
        // Definitive refusal from backend: clear pending attempt and refresh preview so Buyer can confirm again.
        clearPendingRecovery(reqAccountId);
        await fetchPreview();
        if (!isCurrentSession(reqAccountId, reqEpoch)) return;
        setError((err as Error).message || 'Không thể tạo nhóm đơn hàng. Vui lòng kiểm tra lại.');
      }
    } finally {
      if (isCurrentSession(reqAccountId, reqEpoch)) {
        setSubmittingGroupIndex(null);
      }
    }
  };

  const handleContinuePendingAttempt = async (pending: PendingCheckoutRecovery) => {
    if (retryingPending) return;
    if (pending.items.length === 0) {
      setError('Không đủ thông tin món hàng đã xác nhận để tiếp tục lượt cũ. Vui lòng kiểm tra lại kết quả.');
      return;
    }
    const shippingAddress = {
      recipientName: recipientName.trim(),
      phoneNumber: phoneNumber.trim(),
      province: province.trim(),
      district: district.trim(),
      ward: ward.trim(),
      detailAddress: detailAddress.trim(),
    };
    if (Object.values(shippingAddress).some((v) => !v)) {
      setError('Vui lòng nhập đầy đủ địa chỉ nhận hàng để tiếp tục lượt cũ với cùng mã thao tác.');
      return;
    }

    const reqAccountId = accountId;
    const reqEpoch = activeSessionRef.current.epoch;
    setRetryingPending(true);
    setError(null);
    const inFlightPending: PendingCheckoutRecovery = {
      ...pending,
      accountId: reqAccountId,
      status: 'PENDING',
      updatedAt: new Date().toISOString(),
    };
    savePendingRecovery(reqAccountId, inFlightPending);

    try {
      const response = await checkoutApi.groupCheckout({
        commandKey: pending.commandKey,
        shippingAddress,
        deliveryMethod: pending.deliveryMethod,
        carrier: pending.deliveryMethod === 'CARRIER' ? pending.carrier || 'GHN' : null,
        paymentMethod: pending.paymentMethod,
        voucherCode: pending.voucherCode || null,
        expectedTotal: pending.expectedTotal,
        coinsRequested: pending.coinsRequested,
        items: pending.items,
        quickAuthResultId: quickAuthResultId,
      });
      if (!isCurrentSession(reqAccountId, reqEpoch)) return;
      applyResolvedGroup(response, pending.productIds, reqAccountId, reqEpoch, pending.fingerprint);
    } catch (err) {
      if (!isCurrentSession(reqAccountId, reqEpoch)) return;
      if (isCommandKeyConflict(err)) {
        // 409 COMMAND_KEY_CONFLICT means the commandKey ALREADY exists on backend (e.g. original request
        // committed with a manual address while reload hydrated the default address).
        // NEVER clear pending or issue a new commandKey: look up the existing group by commandKey.
        savePendingRecovery(reqAccountId, inFlightPending);
        await verifyPendingRecovery(inFlightPending, reqAccountId, reqEpoch);
      } else if (isLostResponseOrServerError(err)) {
        const unconfirmed: PendingCheckoutRecovery = {
          ...pending,
          accountId: reqAccountId,
          status: 'UNCONFIRMED',
          updatedAt: new Date().toISOString(),
        };
        savePendingRecovery(reqAccountId, unconfirmed);
        setRecoveryState({
          status: 'UNCONFIRMED',
          pending: unconfirmed,
          message:
            'Mất kết nối khi tiếp tục lượt đặt hàng cũ. Hệ thống vẫn giữ mã thao tác cũ ở trạng thái chờ xác minh để tránh tạo trùng đơn.',
        });
      } else {
        // Definitive backend outcome (4xx other than COMMAND_KEY_CONFLICT after acquiring commandKey lock):
        // old attempt did NOT create a group; unlock checkout and clearly report the outcome.
        const usedKeys = loadCommandKeys(reqAccountId);
        delete usedKeys[pending.fingerprint];
        saveCommandKeys(reqAccountId, usedKeys);
        clearPendingRecovery(reqAccountId);
        setRecoveryState({ status: 'IDLE' });
        setRecoveryNotice(
          `Lượt đặt hàng trước không được tạo (${(err as Error).message || 'thông tin đơn đã thay đổi'}). Bạn có thể xem lại xem trước mới và xác nhận lượt mới.`
        );
        setRecoveryResolved(true);
      }
    } finally {
      if (isCurrentSession(reqAccountId, reqEpoch)) {
        setRetryingPending(false);
      }
    }
  };

  const completedCards = completedGroups.map((grp) => (
    <section key={grp.groupId} data-testid="zero-amount-group-success" className="og-result">
      <PriceTag size="lg">Đã đặt</PriceTag>
      <h1 className="og-title-l">Đặt hàng xong, không cần trả thêm</h1>
      <p>Voucher và xu đã trả đủ. Người bán sẽ xác nhận đơn.</p>
      <div className="og-panel">
        <dl className="og-facts">
          <MoneyRow label="Tiền hàng" amount={grp.groupSubtotal} />
          <MoneyRow label="Phí giao" amount={grp.groupShippingFee} />
          <MoneyRow label="Voucher" amount={grp.groupVoucherDiscount} minus />
          <MoneyRow label={`Xu (${formatNumber(grp.coinsUsed)} xu)`} amount={grp.groupPointsDiscount} minus />
          <div className="is-total"><dt>Cần trả</dt><dd className="og-money og-money--l">{formatVnd(grp.expectedTotal)}</dd></div>
          <div><dt>Mã lượt mua</dt><dd>{grp.groupId}</dd></div>
          {grp.orders.map((order) => <div key={order.orderId}><dt>{orderStatusLabel(order.status)}</dt><dd><Link to={`/orders/${order.orderId}`}>Đơn #{order.orderId}</Link></dd></div>)}
        </dl>
      </div>
      <div className="og-store__actions">
        <Link to="/orders" className="og-button og-button--primary">Xem đơn mua</Link>
        <Link to="/cart" className="og-button og-button--outline">Về giỏ hàng</Link>
      </div>
    </section>
  ));

  const addressFields = (
    <div className="og-form__row og-form__row--2">
      <label>Tên người nhận<input className="og-input" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Tên người nhận" /></label>
      <label>Số điện thoại<input className="og-input" type="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="Số điện thoại" /></label>
      <label>Tỉnh, thành phố<input className="og-input" value={province} onChange={(e) => setProvince(e.target.value)} placeholder="Tỉnh/Thành phố" /></label>
      <label>Quận, huyện<input className="og-input" value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="Quận/Huyện" /></label>
      <label>Phường, xã<input className="og-input" value={ward} onChange={(e) => setWard(e.target.value)} placeholder="Phường/Xã" /></label>
      <label>Số nhà, tên đường<input className="og-input" value={detailAddress} onChange={(e) => setDetailAddress(e.target.value)} placeholder="Địa chỉ chi tiết" /></label>
    </div>
  );
  const errorNotice = error && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{error}</p></div>;

  if (recoveryState.status === 'CHECKING') {
    return (
      <section data-testid="checkout-recovery-checking" className="og-store og-store--center" role="status">
        <div className="og-spinner" />
        <h1 className="og-title-s">Đang kiểm tra lượt đặt hàng trước</h1>
        <p>Việc này giúp bạn không bị tạo trùng đơn.</p>
      </section>
    );
  }

  if (recoveryState.status === 'NOT_FOUND_YET') {
    const p = recoveryState.pending;
    const addressComplete = [recipientName, phoneNumber, province, district, ward, detailAddress].every((v) => v.trim().length > 0);
    return (
      <div className="og-store og-buy">
        <section data-testid="checkout-recovery-not-found" className="og-result">
          <PriceTag size="lg">Chưa rõ kết quả</PriceTag>
          <h1 className="og-title-l">Chưa thấy lượt đặt hàng trước</h1>
          <p>{recoveryState.message}</p>
          <div className="og-panel og-form">
            <dl className="og-facts">
              <div><dt>Cách nhận hàng</dt><dd>{DELIVERY_LABELS[p.deliveryMethod] || p.deliveryMethod}</dd></div>
              <div><dt>Thanh toán</dt><dd>{PAYMENT_LABELS[p.paymentMethod] || p.paymentMethod}</dd></div>
              {p.voucherCode && <div><dt>Voucher</dt><dd>{p.voucherCode}</dd></div>}
              {p.coinsRequested > 0 && <div><dt>Xu</dt><dd>{formatNumber(p.coinsRequested)} xu</dd></div>}
              <div className="is-total"><dt>Tổng đã xác nhận</dt><dd className="og-money og-money--l">{formatVnd(p.expectedTotal)}</dd></div>
            </dl>
            {!addressComplete && addressFields}
          </div>
          {errorNotice}
          <div className="og-store__actions">
            <Button type="button" data-testid="retry-recovery-lookup-btn" disabled={retryingPending} onClick={() => void verifyPendingRecovery(p, accountId, activeSessionRef.current.epoch)}>Kiểm tra lại</Button>
            <Button type="button" variant="outline" data-testid="continue-pending-checkout-btn" isLoading={retryingPending} disabled={p.items.length === 0} onClick={() => void handleContinuePendingAttempt(p)}>Gửi lại lượt đặt cũ</Button>
            <Link to="/orders" className="og-button og-button--ghost">Xem đơn mua</Link>
          </div>
        </section>
      </div>
    );
  }

  if (recoveryState.status === 'UNCONFIRMED') {
    return (
      <div className="og-store og-buy">
        <section data-testid="checkout-recovery-unconfirmed" className="og-result">
          <PriceTag size="lg">Đang chờ</PriceTag>
          <h1 className="og-title-l">Chưa rõ lượt đặt hàng trước</h1>
          <p>{recoveryState.message}</p>
          <div className="og-store__actions">
            <Button type="button" data-testid="retry-recovery-lookup-btn" onClick={() => void verifyPendingRecovery(recoveryState.pending, accountId, activeSessionRef.current.epoch)}>Kiểm tra lại</Button>
            <Link to="/orders" className="og-button og-button--outline">Xem đơn mua</Link>
          </div>
        </section>
      </div>
    );
  }

  if (completedGroups.length > 0 && selectedItems.length === 0) {
    return <div className="og-store og-buy">{completedCards}</div>;
  }

  if (selectedItems.length === 0) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Chưa chọn món nào</h1>
        <p>Chọn món cần mua trong giỏ hàng trước.</p>
        <div className="og-store__actions"><Link to="/cart" className="og-button og-button--primary">Về giỏ hàng</Link></div>
      </section>
    );
  }

  const groups = preview?.paymentGroups ?? [];

  return (
    <section className="og-store og-buy">
      <div>
        <Link to="/cart" className="og-back"><Icon name="back" size={18} />Giỏ hàng</Link>
        <h1 className="og-title-l">Đặt hàng</h1>
      </div>

      {completedCards}

      {recoveryNotice && <div data-testid="checkout-recovery-notice" role="status" className="og-notice"><Icon name="info" size={18} /><p>{recoveryNotice}</p></div>}
      {errorNotice}

      {(blockingIssues.length > 0 || reconfirmIssues.length > 0 || infoIssues.length > 0) && (
        <div data-testid="checkout-issues-panel" className="og-buy__stack">
          {blockingIssues.map((issue, idx) => (
            <div key={`block-${issue.productId}-${idx}`} className="og-notice og-notice--danger">
              <Icon name="alert" size={18} />
              <p><strong>{issue.productTitle}:</strong> {issue.message}</p>
              {issue.code === 'EKYC_REQUIRED' && <Link to="/ekyc/verification" className="og-button og-button--primary og-button--sm">Xác minh ngay</Link>}
              {(issue.code === 'OFFER_NO_LONGER_VALID' || issue.code === 'OFFER_SINGLE_ITEM') && <Button type="button" size="sm" onClick={() => handleUseListedPrice(issue)}>Mua theo giá niêm yết</Button>}
              <Button type="button" variant="outline" size="sm" onClick={() => handleRemoveItemFromSelection(issue.productId)}>Bỏ món này</Button>
            </div>
          ))}
          {reconfirmIssues.map((issue, idx) => (
            <div key={`reconf-${issue.productId}-${idx}`} className="og-notice og-notice--warning">
              <Icon name="alert" size={18} />
              <p><strong>{issue.productTitle}:</strong> {issue.message}</p>
              <Button type="button" size="sm" onClick={() => handleAcceptIssueChange(issue)}>Dùng thông tin mới</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => handleRemoveItemFromSelection(issue.productId)}>Bỏ món này</Button>
            </div>
          ))}
          {infoIssues.map((issue, idx) => (
            <div key={`info-${issue.productId}-${idx}`} className="og-notice"><Icon name="info" size={18} /><p><strong>{issue.productTitle}:</strong> {issue.message}</p></div>
          ))}
        </div>
      )}

      <div className="og-buy__cols">
        <div className="og-buy__main">
          <section className="og-panel og-form">
            <h2 className="og-title-s">Nhận tại</h2>
            {addressFields}
          </section>

          <section className="og-panel og-form">
            <h2 className="og-title-s">Cách nhận hàng</h2>
            <div className="og-form__row" role="radiogroup" aria-label="Cách nhận hàng">
              {(['CARRIER', 'SELF_PICKUP', 'SELF_DELIVERY'] as const).map((method) => (
                <label key={method} className="og-choice">
                  <input type="radio" name="deliveryMethod" value={method} checked={deliveryMethod === method} onChange={() => setDeliveryMethod(method)} />
                  <span><strong>{DELIVERY_LABELS[method]}</strong>{DELIVERY_NOTES[method]}</span>
                </label>
              ))}
            </div>
            <Select label="Phương thức thanh toán" value={paymentMethod} options={Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label }))} onChange={(value) => setPaymentMethod(value as 'VNPAY' | 'E_WALLET_MOCK' | 'BANK_TRANSFER_MOCK')} />
          </section>

          {loading ? (
            <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang kiểm tra giá và hàng còn…</p></div>
          ) : groups.map((group) => (
            <section key={group.groupIndex} data-testid={`payment-group-${group.groupIndex}`} className="og-panel og-buy__stack">
              <div className="og-panel__head">
                <h2 className="og-title-s">{groups.length > 1 ? `Lượt trả ${group.groupIndex}` : 'Các món'}</h2>
                <span>{DELIVERY_LABELS[group.deliveryMethod] || group.deliveryMethod}</span>
              </div>
              {!group.compatibleWithSelectedDelivery && <div className="og-notice og-notice--warning"><Icon name="alert" size={18} /><p>Nhóm này không nhận được theo cách bạn chọn.</p></div>}

              {group.orders.map((order, oIdx) => (
                <div key={`${order.sellerId}-${order.returnAllowed}-${oIdx}`} data-testid={`preview-order-${group.groupIndex}-${oIdx}`} className="og-buy__order">
                  <div className="og-panel__head">
                    <h3 className="og-title-item">{order.sellerName}</h3>
                    <Badge variant={order.returnAllowed ? 'success' : 'neutral'}>{order.returnAllowed ? 'Được trả hàng trong 3 ngày' : 'Không nhận trả hàng'}</Badge>
                  </div>
                  <dl className="og-facts">
                    {order.items.map((item) => (
                      <div key={item.productId}>
                        <dt>{item.productTitle}{item.quantity > 1 && ` (${item.quantity} × ${formatVnd(item.agreedPrice)})`}{item.priceSource === 'OFFER' && ', giá đã chốt'}{item.requiresBuyerEkyc && ', cần xác minh danh tính'}</dt>
                        <dd>{formatVnd(item.agreedPrice * item.quantity)}</dd>
                      </div>
                    ))}
                    <MoneyRow label="Phí giao" amount={order.shippingFee} />
                    {order.voucherDiscountAmount + order.shippingDiscountAmount > 0 && <MoneyRow label="Voucher" amount={order.voucherDiscountAmount + order.shippingDiscountAmount} minus />}
                    {order.pointsDiscountAmount + order.pointsShippingDiscountAmount > 0 && <MoneyRow label="Xu" amount={order.pointsDiscountAmount + order.pointsShippingDiscountAmount} minus />}
                    <div className="is-total"><dt>Tổng đơn</dt><dd className="og-money">{formatVnd(order.totalAmount)}</dd></div>
                  </dl>
                </div>
              ))}

              <Button
                type="button"
                fullWidth
                isLoading={submittingGroupIndex === group.groupIndex}
                disabled={submittingGroupIndex !== null || blockingIssues.length > 0 || (preview?.requiresReconfirmation && !reconfirmed)}
                onClick={() => handleSubmitGroup(group)}
                data-testid={`submit-group-${group.groupIndex}`}
              >
                {group.zeroAmount ? 'Đặt hàng, không cần trả thêm' : `Đặt hàng và thanh toán ${formatVnd(group.expectedTotal)}`}
              </Button>
            </section>
          ))}
        </div>

        <aside className="og-panel og-buy__total">
          <h2 className="og-title-s">Giảm giá</h2>
          <div className="og-buy__code">
            <input className="og-input" value={voucherInput} onChange={(e) => setVoucherInput(e.target.value)} placeholder="Nhập mã voucher" aria-label="Mã voucher" />
            <Button type="button" variant="outline" onClick={() => setAppliedVoucherCode(voucherInput.trim())}>Áp dụng</Button>
          </div>
          {preview?.voucherError && <p className="og-buy__error" role="alert">{preview.voucherError}</p>}

          <div className="og-field">
            <span>Dùng xu ({formatNumber(preview?.buyerCoinBalance ?? 0)} xu đang có)</span>
            <div className="og-buy__code">
              <input className="og-input" type="number" min={0} max={preview?.maxRedeemableCoins ?? 0} disabled={!preview?.coinRedemptionEnabled} value={coinsRequested} onChange={(e) => setCoinsRequested(Math.max(0, Number(e.target.value) || 0))} aria-label="Số xu muốn dùng" />
              {preview?.coinRedemptionEnabled && preview.maxRedeemableCoins > 0 && <Button type="button" variant="outline" onClick={() => setCoinsRequested(preview.maxRedeemableCoins)}>Dùng tối đa</Button>}
            </div>
          </div>
          {preview && <p>{preview.coinRedemptionEnabled ? `Đơn này dùng được tối đa ${formatNumber(preview.maxRedeemableCoins)} xu.` : 'Hiện chưa dùng xu được.'}{preview.coinsAdjusted && ' Số xu đã giảm lại sau khi áp voucher.'}</p>}

          {preview?.requiresReconfirmation && (
            <label className="og-check"><input type="checkbox" checked={reconfirmed} onChange={(e) => setReconfirmed(e.target.checked)} /><span>Tôi đồng ý với giá, số lượng và chính sách mới.</span></label>
          )}

          {preview && (
            <dl className="og-facts">
              <div className="is-total"><dt>Cần trả</dt><dd className="og-money og-money--l" data-testid="grand-total-payable">{formatVnd(preview.grandTotalPayable)}</dd></div>
            </dl>
          )}
          {groups.length > 1 && <p>Các món có cách giao khác nhau nên bạn trả {groups.length} lượt.</p>}
        </aside>
      </div>

      {quickAuthModalOpen && (
        <QuickFaceAuthModal
          isOpen={quickAuthModalOpen}
          onClose={() => setQuickAuthModalOpen(false)}
          onSuccess={(resultId) => {
            setQuickAuthResultId(resultId);
            setQuickAuthModalOpen(false);
          }}
        />
      )}
    </section>
  );
};

export default GroupCheckoutView;
