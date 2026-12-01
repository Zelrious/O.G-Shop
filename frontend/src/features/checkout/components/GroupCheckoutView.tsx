import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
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
  expectedReturnAllowed?: boolean | null;
  title?: string;
}

const DELIVERY_LABELS: Record<string, string> = {
  CARRIER: 'Giao hàng qua ĐVVC (GHN)',
  SELF_PICKUP: 'Người mua tự đến lấy',
  SELF_DELIVERY: 'Người bán tự giao',
};

const formatVnd = (value: number) =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value || 0);

const COMMAND_KEYS_STORAGE_KEY = 'og_cart_checkout_command_keys';
const PENDING_RECOVERY_STORAGE_KEY = 'og_cart_checkout_pending_recovery';

// Minimal, PII-free pending recovery metadata stored before POST /commerce/checkout/groups.
// Never stores recipientName, phoneNumber, shipping address, or full request payload.
interface PendingCheckoutItem {
  productId: number;
  quantity: number;
  expectedReturnAllowed: boolean;
  expectedUnitPrice: number;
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

function loadPendingRecovery(): PendingCheckoutRecovery | null {
  try {
    const raw = sessionStorage.getItem(PENDING_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingCheckoutRecovery>;
    if (
      parsed &&
      typeof parsed.commandKey === 'string' &&
      parsed.commandKey.trim().length > 0 &&
      typeof parsed.fingerprint === 'string' &&
      parsed.accountId !== undefined &&
      parsed.accountId !== null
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

function savePendingRecovery(record: PendingCheckoutRecovery) {
  try {
    sessionStorage.setItem(PENDING_RECOVERY_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // ignore
  }
}

function clearPendingRecovery() {
  try {
    sessionStorage.removeItem(PENDING_RECOVERY_STORAGE_KEY);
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
  const { items: cartItems, removeItems } = useCart();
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

  // Sync selectedItems if authenticated account changes (never retain another Buyer's selection)
  useEffect(() => {
    if (authLoading) return;
    setSelectedItems(
      loadInitialSelection(accountId, routeState?.cartSelection).filter((s) =>
        cartItems.some((c) => c.productId === s.productId)
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, authLoading]);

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

  useEffect(() => {
    profileApi
      .getAddresses()
      .then((addresses) => {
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
  }, []);

  const applyResolvedGroup = useCallback(
    (response: GroupCheckoutResponse, fallbackProductIds: number[], fingerprint?: string) => {
      clearPendingRecovery();
      if (fingerprint) {
        const usedKeys = loadCommandKeys(accountId);
        delete usedKeys[fingerprint];
        saveCommandKeys(accountId, usedKeys);
      }
      // A voucher, coin choice and face check belong to the group just created.
      setVoucherInput('');
      setAppliedVoucherCode('');
      setCoinsRequested(0);
      setQuickAuthResultId(null);
      setRecoveryNotice(null);
      setRecoveryState({ status: 'IDLE' });

      // Only remove products that were actually created in orders
      const orderedProductIds = response.orders.flatMap((o) =>
        (o.items ?? []).map((it) => it.productId)
      );
      const idsToRemove = orderedProductIds.length > 0 ? orderedProductIds : fallbackProductIds;
      if (idsToRemove.length > 0) {
        removeItems(idsToRemove);
        setSelectedItems((prev) => {
          const remaining = prev.filter((i) => !idsToRemove.includes(i.productId));
          saveCartSelection(accountId, remaining);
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
    [accountId, navigate, removeItems]
  );

  const verifyPendingRecovery = useCallback(
    async (pending: PendingCheckoutRecovery) => {
      setRecoveryState({ status: 'CHECKING', pending });
      setError(null);
      try {
        const recovered = await checkoutApi.getCheckoutGroupByCommandKey(pending.commandKey);
        applyResolvedGroup(recovered, pending.productIds, pending.fingerprint);
      } catch (err) {
        const apiErr = err as CheckoutApiError | undefined;
        if (apiErr?.status === 404) {
          // A 404 does NOT prove the previous in-flight request will never commit.
          // Keep the pending attempt & old commandKey locked, restore non-PII selections,
          // and let the Buyer re-check or continue the exact same attempt with the same key.
          const keys = loadCommandKeys(accountId);
          if (!keys[pending.fingerprint]) {
            saveCommandKeys(accountId, { ...keys, [pending.fingerprint]: pending.commandKey });
          }
          const notFoundPending: PendingCheckoutRecovery = {
            ...pending,
            status: 'NOT_FOUND_YET',
            updatedAt: new Date().toISOString(),
          };
          savePendingRecovery(notFoundPending);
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
          status: 'UNCONFIRMED',
          updatedAt: new Date().toISOString(),
        };
        savePendingRecovery(unconfirmed);
        setRecoveryState({
          status: 'UNCONFIRMED',
          pending: unconfirmed,
          message:
            'Chưa thể xác minh kết quả lượt đặt hàng trước do lỗi kết nối. Hệ thống giữ trạng thái chờ xác minh để tránh tạo trùng đơn.',
        });
        setLoading(false);
      }
    },
    [accountId, applyResolvedGroup]
  );

  // Check for a pending checkout attempt for THIS buyer BEFORE running previewGroupCheckout.
  useEffect(() => {
    if (authLoading) {
      return;
    }
    const pending = loadPendingRecovery();
    if (!pending) {
      setRecoveryState({ status: 'IDLE' });
      setRecoveryResolved(true);
      return;
    }
    if (String(pending.accountId) !== String(accountId)) {
      // Another account's pending record: ignore and never query or expose it.
      setRecoveryState({ status: 'IDLE' });
      setRecoveryResolved(true);
      return;
    }
    void verifyPendingRecovery(pending);
  }, [accountId, authLoading, verifyPendingRecovery]);

  const fetchPreview = useCallback(async () => {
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
        expectedReturnAllowed: i.expectedReturnAllowed ?? null,
      }));
      const res = await checkoutApi.previewGroupCheckout({
        deliveryMethod,
        carrier: deliveryMethod === 'CARRIER' ? 'GHN' : null,
        voucherCode: appliedVoucherCode || null,
        coinsRequested: coinsRequested > 0 ? coinsRequested : 0,
        items: payloadItems,
      });
      setPreview(res);
      setReconfirmed(false);
    } catch (err) {
      setError((err as Error).message || 'Không thể tải xem trước đơn hàng nhóm.');
    } finally {
      setLoading(false);
    }
  }, [selectedItems, deliveryMethod, appliedVoucherCode, coinsRequested]);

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
      o.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        expectedReturnAllowed: item.returnAllowed,
        expectedUnitPrice: item.agreedPrice,
      }))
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

    const voucherCode = group.groupIndex === 1 && appliedVoucherCode && !preview?.voucherError ? appliedVoucherCode : null;
    const coins = group.groupIndex === 1 ? group.coinsUsed : 0;
    // One key per account and per confirmed content: a lost response is retried with the same key,
    // while a re-confirmed (changed) checkout gets a new one.
    const fingerprint = await hashFingerprint([accountId, group.deliveryMethod, paymentMethod, shippingAddress, groupItems, voucherCode, coins, group.expectedTotal]);
    const commandKeys = loadCommandKeys(accountId);
    const commandKey = commandKeys[fingerprint] ?? createBuyNowCommandKey(groupItems[0].productId);
    saveCommandKeys(accountId, { ...commandKeys, [fingerprint]: commandKey });

    // Persist minimal, PII-free pending recovery record BEFORE sending POST /commerce/checkout/groups
    // so that a page reload or dropped response can look up the outcome by commandKey first.
    const pendingRecord: PendingCheckoutRecovery = {
      accountId,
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
    savePendingRecovery(pendingRecord);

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

      applyResolvedGroup(response, groupItems.map((i) => i.productId), fingerprint);
    } catch (err) {
      if (isCommandKeyConflict(err)) {
        // Backend reports the commandKey was already used (e.g. original request committed with a different
        // manual address while reload populated the default address). Keep pending lock and look up by key.
        savePendingRecovery(pendingRecord);
        await verifyPendingRecovery(pendingRecord);
      } else if (isLostResponseOrServerError(err)) {
        const unconfirmed: PendingCheckoutRecovery = {
          ...pendingRecord,
          status: 'UNCONFIRMED',
          updatedAt: new Date().toISOString(),
        };
        savePendingRecovery(unconfirmed);
        setRecoveryState({
          status: 'UNCONFIRMED',
          pending: unconfirmed,
          message:
            'Mất kết nối hoặc chưa nhận được phản hồi từ hệ thống khi tạo đơn. Hệ thống đang giữ trạng thái chờ xác minh để tránh tạo trùng đơn.',
        });
      } else {
        // Definitive refusal from backend: clear pending attempt and refresh preview so Buyer can confirm again.
        clearPendingRecovery();
        await fetchPreview();
        setError((err as Error).message || 'Không thể tạo nhóm đơn hàng. Vui lòng kiểm tra lại.');
      }
    } finally {
      setSubmittingGroupIndex(null);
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

    setRetryingPending(true);
    setError(null);
    const inFlightPending: PendingCheckoutRecovery = {
      ...pending,
      status: 'PENDING',
      updatedAt: new Date().toISOString(),
    };
    savePendingRecovery(inFlightPending);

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
      applyResolvedGroup(response, pending.productIds, pending.fingerprint);
    } catch (err) {
      if (isCommandKeyConflict(err)) {
        // 409 COMMAND_KEY_CONFLICT means the commandKey ALREADY exists on backend (e.g. original request
        // committed with a manual address while reload hydrated the default address).
        // NEVER clear pending or issue a new commandKey: look up the existing group by commandKey.
        savePendingRecovery(inFlightPending);
        await verifyPendingRecovery(inFlightPending);
      } else if (isLostResponseOrServerError(err)) {
        const unconfirmed: PendingCheckoutRecovery = {
          ...pending,
          status: 'UNCONFIRMED',
          updatedAt: new Date().toISOString(),
        };
        savePendingRecovery(unconfirmed);
        setRecoveryState({
          status: 'UNCONFIRMED',
          pending: unconfirmed,
          message:
            'Mất kết nối khi tiếp tục lượt đặt hàng cũ. Hệ thống vẫn giữ mã thao tác cũ ở trạng thái chờ xác minh để tránh tạo trùng đơn.',
        });
      } else {
        // Definitive backend outcome (4xx other than COMMAND_KEY_CONFLICT after acquiring commandKey lock):
        // old attempt did NOT create a group; unlock checkout and clearly report the outcome.
        const usedKeys = loadCommandKeys(accountId);
        delete usedKeys[pending.fingerprint];
        saveCommandKeys(accountId, usedKeys);
        clearPendingRecovery();
        setRecoveryState({ status: 'IDLE' });
        setRecoveryNotice(
          `Lượt đặt hàng trước không được tạo (${(err as Error).message || 'thông tin đơn đã thay đổi'}). Bạn có thể xem lại xem trước mới và xác nhận lượt mới.`
        );
        setRecoveryResolved(true);
      }
    } finally {
      setRetryingPending(false);
    }
  };

  const completedCards = completedGroups.map((grp) => (
          <div
            key={grp.groupId}
            data-testid="zero-amount-group-success"
            style={{
              background: 'var(--og-color-surface)',
              borderRadius: 16,
              border: '1px solid #86efac',
              padding: 28,
              marginBottom: 20,
              boxShadow: '0 6px 24px rgba(22,163,74,0.08)',
            }}
          >
            <h1 style={{ margin: '0 0 8px', fontSize: '1.45rem', color: '#15803d' }}>
              Đặt hàng 0 đồng thành công — Đã bỏ qua cổng thanh toán
            </h1>
            <p style={{ margin: '0 0 16px', color: 'var(--og-color-text-secondary)' }}>
              Nhóm thanh toán <strong>{grp.groupId}</strong> đã được xác nhận thanh toán bằng ưu đãi/xu và chuyển sang trạng thái chờ người bán tiếp nhận.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 16 }}>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Tiền hàng</div>
                <strong>{formatVnd(grp.groupSubtotal)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Phí giao</div>
                <strong>{formatVnd(grp.groupShippingFee)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Giảm Voucher</div>
                <strong>-{formatVnd(grp.groupVoucherDiscount)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Giảm Xu ({grp.coinsUsed} xu)</div>
                <strong>-{formatVnd(grp.groupPointsDiscount)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'rgba(22,163,74,0.1)' }}>
                <div style={{ fontSize: '0.8rem', color: '#15803d' }}>Phải trả</div>
                <strong style={{ color: '#15803d' }}>{formatVnd(grp.expectedTotal)}</strong>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
              {grp.orders.map((order) => (
                <div
                  key={order.orderId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: '1px solid var(--og-color-border)',
                  }}
                >
                  <div>
                    <strong>Đơn #{order.orderId}</strong> · Trạng thái: <strong>{order.status}</strong>
                  </div>
                  <Link to={`/orders/${order.orderId}`} className="og-button og-button--outline og-button--sm">
                    Xem đơn hàng
                  </Link>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 12 }}>
              <Link to="/orders" className="og-button og-button--primary">
                Xem danh sách đơn mua
              </Link>
              <Link to="/cart" className="og-button og-button--outline">
                Quay lại giỏ hàng
              </Link>
            </div>
          </div>
  ));

  if (recoveryState.status === 'CHECKING') {
    return (
      <div
        data-testid="checkout-recovery-checking"
        style={{ maxWidth: 640, margin: '60px auto', padding: 32, textAlign: 'center', background: 'var(--og-color-surface)', borderRadius: 16 }}
      >
        <h2>Đang xác minh kết quả lượt đặt hàng trước...</h2>
        <p style={{ color: 'var(--og-color-text-secondary)' }}>
          Hệ thống đang tra cứu trạng thái đơn hàng theo mã thao tác đã xác nhận để tránh tạo trùng đơn.
        </p>
      </div>
    );
  }

  if (recoveryState.status === 'NOT_FOUND_YET') {
    const p = recoveryState.pending;
    const addressComplete = [recipientName, phoneNumber, province, district, ward, detailAddress].every((v) => v.trim().length > 0);
    return (
      <div
        data-testid="checkout-recovery-not-found"
        style={{
          maxWidth: 720,
          margin: '48px auto',
          padding: 28,
          background: 'var(--og-color-surface)',
          borderRadius: 16,
          border: '1px solid #93c5fd',
        }}
      >
        <h2 style={{ margin: '0 0 10px', color: '#1d4ed8' }}>Chưa thấy kết quả lượt đặt hàng trước — Đang giữ mã thao tác cũ</h2>
        <p style={{ margin: '0 0 16px', color: 'var(--og-color-text-secondary)' }}>{recoveryState.message}</p>

        <div
          style={{
            padding: 14,
            borderRadius: 10,
            background: 'var(--og-color-surface-subtle)',
            marginBottom: 16,
            fontSize: '0.9rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 8,
          }}
        >
          <div>
            <span style={{ color: 'var(--og-color-text-muted)' }}>Giao hàng: </span>
            <strong>{DELIVERY_LABELS[p.deliveryMethod] || p.deliveryMethod}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--og-color-text-muted)' }}>Thanh toán: </span>
            <strong>{p.paymentMethod}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--og-color-text-muted)' }}>Tổng xác nhận: </span>
            <strong>{formatVnd(p.expectedTotal)}</strong>
          </div>
          {p.voucherCode && (
            <div>
              <span style={{ color: 'var(--og-color-text-muted)' }}>Voucher: </span>
              <strong>{p.voucherCode}</strong>
            </div>
          )}
          {p.coinsRequested > 0 && (
            <div>
              <span style={{ color: 'var(--og-color-text-muted)' }}>Xu dùng: </span>
              <strong>{p.coinsRequested} xu</strong>
            </div>
          )}
        </div>

        {!addressComplete && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginBottom: 16 }}>
            <input aria-label="Tên người nhận" placeholder="Tên người nhận" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            <input aria-label="Số điện thoại" placeholder="Số điện thoại" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            <input aria-label="Tỉnh/Thành phố" placeholder="Tỉnh/Thành phố" value={province} onChange={(e) => setProvince(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            <input aria-label="Quận/Huyện" placeholder="Quận/Huyện" value={district} onChange={(e) => setDistrict(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            <input aria-label="Phường/Xã" placeholder="Phường/Xã" value={ward} onChange={(e) => setWard(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            <input aria-label="Địa chỉ chi tiết" placeholder="Địa chỉ chi tiết" value={detailAddress} onChange={(e) => setDetailAddress(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
          </div>
        )}

        {error && (
          <div role="alert" style={{ padding: '10px 14px', marginBottom: 14, borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="retry-recovery-lookup-btn"
            className="og-button og-button--primary"
            disabled={retryingPending}
            onClick={() => void verifyPendingRecovery(p)}
          >
            Kiểm tra lại kết quả lượt mua trước
          </button>
          <button
            type="button"
            data-testid="continue-pending-checkout-btn"
            className="og-button og-button--outline"
            disabled={retryingPending || p.items.length === 0}
            onClick={() => void handleContinuePendingAttempt(p)}
          >
            {retryingPending ? 'Đang gửi lại với mã cũ...' : 'Tiếp tục thử lại lượt cũ với cùng mã thao tác'}
          </button>
          <Link to="/orders" className="og-button og-button--outline">
            Xem danh sách đơn mua
          </Link>
        </div>
      </div>
    );
  }

  if (recoveryState.status === 'UNCONFIRMED') {
    return (
      <div
        data-testid="checkout-recovery-unconfirmed"
        style={{
          maxWidth: 680,
          margin: '48px auto',
          padding: 28,
          background: 'var(--og-color-surface)',
          borderRadius: 16,
          border: '1px solid #fcd34d',
        }}
      >
        <h2 style={{ margin: '0 0 10px', color: '#92400e' }}>Đang chờ xác minh lượt đặt hàng trước</h2>
        <p style={{ margin: '0 0 16px', color: 'var(--og-color-text-secondary)' }}>{recoveryState.message}</p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="retry-recovery-lookup-btn"
            className="og-button og-button--primary"
            onClick={() => void verifyPendingRecovery(recoveryState.pending)}
          >
            Kiểm tra lại kết quả lượt mua trước
          </button>
          <Link to="/orders" className="og-button og-button--outline">
            Xem danh sách đơn mua
          </Link>
        </div>
      </div>
    );
  }

  if (completedGroups.length > 0 && selectedItems.length === 0) {
    return <div style={{ maxWidth: 820, margin: '36px auto', padding: '0 16px 60px' }}>{completedCards}</div>;
  }

  if (selectedItems.length === 0) {
    return (
      <div style={{ maxWidth: 640, margin: '60px auto', padding: 32, textAlign: 'center', background: 'var(--og-color-surface)', borderRadius: 16 }}>
        <h2>Chưa có sản phẩm nào được chọn từ giỏ hàng</h2>
        <p style={{ color: 'var(--og-color-text-secondary)', marginBottom: 20 }}>
          Vui lòng quay lại giỏ hàng để chọn các món cần thanh toán.
        </p>
        <Link to="/cart" className="og-button og-button--primary">
          Quay lại Giỏ hàng
        </Link>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1120, margin: '24px auto 64px', padding: '0 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: '0 0 4px', fontSize: '1.6rem', fontWeight: 800 }}>Thanh toán nhiều món từ giỏ hàng</h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Kiểm tra cách chia đơn, nhóm thanh toán, ưu đãi voucher/xu trước khi xác nhận đặt hàng.
          </p>
        </div>
        <Link to="/cart" className="og-button og-button--outline og-button--sm">
          ← Quay lại giỏ hàng
        </Link>
      </div>

      {completedCards}

      {recoveryNotice && (
        <div
          data-testid="checkout-recovery-notice"
          role="status"
          style={{
            padding: '12px 16px',
            marginBottom: 16,
            borderRadius: 10,
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            color: '#1e40af',
          }}
        >
          {recoveryNotice}
        </div>
      )}

      {error && (
        <div role="alert" style={{ padding: '12px 16px', marginBottom: 16, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
          {error}
        </div>
      )}

      {/* Blocking or Reconfirmation Issues */}
      {(blockingIssues.length > 0 || reconfirmIssues.length > 0 || infoIssues.length > 0) && (
        <div data-testid="checkout-issues-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
          {blockingIssues.map((issue, idx) => (
            <div key={`block-${issue.productId}-${idx}`} style={{ padding: '12px 16px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>[{issue.productTitle}]</strong> {issue.message}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {issue.code === 'EKYC_REQUIRED' && (
                  <Link to="/verification/ekyc" className="og-button og-button--primary og-button--sm">
                    Xác thực eKYC ngay
                  </Link>
                )}
                <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => handleRemoveItemFromSelection(issue.productId)}>
                  Bỏ món này
                </button>
              </div>
            </div>
          ))}

          {reconfirmIssues.map((issue, idx) => (
            <div key={`reconf-${issue.productId}-${idx}`} style={{ padding: '12px 16px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>[{issue.productTitle}]</strong> {issue.message}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="og-button og-button--primary og-button--sm" onClick={() => handleAcceptIssueChange(issue)}>
                  Cập nhật theo thông tin mới
                </button>
                <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => handleRemoveItemFromSelection(issue.productId)}>
                  Bỏ món này
                </button>
              </div>
            </div>
          ))}

          {infoIssues.map((issue, idx) => (
            <div key={`info-${issue.productId}-${idx}`} style={{ padding: '10px 14px', borderRadius: 10, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af', fontSize: '0.9rem' }}>
              <strong>[{issue.productTitle}]</strong> {issue.message}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.45fr) minmax(300px, 1fr)', gap: 24, alignItems: 'start' }}>
        {/* Left: Shipping Address + Delivery/Payment + Payment Groups */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '1.08rem' }}>1. Địa chỉ nhận hàng &amp; Phương thức chung</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
              <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Tên người nhận" aria-label="Tên người nhận" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="Số điện thoại" aria-label="Số điện thoại" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={province} onChange={(e) => setProvince(e.target.value)} placeholder="Tỉnh/Thành phố" aria-label="Tỉnh/Thành phố" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="Quận/Huyện" aria-label="Quận/Huyện" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={ward} onChange={(e) => setWard(e.target.value)} placeholder="Phường/Xã" aria-label="Phường/Xã" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={detailAddress} onChange={(e) => setDetailAddress(e.target.value)} placeholder="Địa chỉ chi tiết" aria-label="Địa chỉ chi tiết" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.88rem' }}>
                <span>Phương thức giao hàng</span>
                <select value={deliveryMethod} onChange={(e) => setDeliveryMethod(e.target.value as 'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY')} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}>
                  <option value="CARRIER">Giao hàng qua ĐVVC (GHN)</option>
                  <option value="SELF_PICKUP">Tự đến lấy (0đ phí giao)</option>
                  <option value="SELF_DELIVERY">Người bán tự giao (0đ phí giao)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.88rem' }}>
                <span>Phương thức thanh toán</span>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'VNPAY' | 'E_WALLET_MOCK' | 'BANK_TRANSFER_MOCK')} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}>
                  <option value="VNPAY">VNPay (Sandbox / Mô phỏng)</option>
                  <option value="E_WALLET_MOCK">Ví điện tử (Mô phỏng)</option>
                  <option value="BANK_TRANSFER_MOCK">Chuyển khoản ngân hàng (Mô phỏng)</option>
                </select>
              </label>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 32, textAlign: 'center', background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)' }}>
              Đang kiểm tra tồn kho, giá và chia nhóm thanh toán...
            </div>
          ) : (
            (preview?.paymentGroups ?? []).map((group) => (
              <div
                key={group.groupIndex}
                data-testid={`payment-group-${group.groupIndex}`}
                style={{
                  background: 'var(--og-color-surface)',
                  borderRadius: 14,
                  border: group.compatibleWithSelectedDelivery ? '1px solid var(--og-color-border)' : '2px dashed #f59e0b',
                  padding: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.05rem' }}>
                      Nhóm thanh toán #{group.groupIndex} — {DELIVERY_LABELS[group.deliveryMethod] || group.deliveryMethod}
                    </h3>
                    <span style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>
                      {group.orders.length} đơn hàng độc lập trong nhóm này
                    </span>
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem', color: group.zeroAmount ? '#15803d' : 'var(--og-color-primary)' }}>
                    {group.zeroAmount ? '0 ₫ (Bỏ qua cổng thanh toán)' : formatVnd(group.expectedTotal)}
                  </div>
                </div>

                {group.orders.map((order, oIdx) => (
                  <div
                    key={`${order.sellerId}-${order.returnAllowed}-${oIdx}`}
                    data-testid={`preview-order-${group.groupIndex}-${oIdx}`}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: 'var(--og-color-surface-subtle)',
                      border: '1px solid var(--og-color-border)',
                      marginBottom: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                        Đơn #{oIdx + 1} · {order.sellerName} ({order.items.length} dòng hàng)
                      </div>
                      <span style={{ fontSize: '0.78rem', fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: order.returnAllowed ? 'rgba(22,163,74,0.12)' : 'rgba(234,88,12,0.12)', color: order.returnAllowed ? '#15803d' : '#c2410c' }}>
                        {order.returnAllowed ? 'Cho phép trả hàng (72h)' : 'Không cho trả hàng'}
                      </span>
                    </div>

                    {order.items.map((item) => (
                      <div key={item.productId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderTop: '1px dashed var(--og-color-border)', fontSize: '0.88rem' }}>
                        <div>
                          <div style={{ fontWeight: 600 }}>{item.productTitle}</div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>
                            SL: {item.quantity} × {formatVnd(item.agreedPrice)}
                            {item.requiresBuyerEkyc ? ' · Yêu cầu eKYC' : ''}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontWeight: 700 }}>{formatVnd(item.buyerLineTotal)}</div>
                          {(item.voucherAllocation > 0 || item.pointsAllocation > 0) && (
                            <div style={{ fontSize: '0.75rem', color: '#15803d' }}>
                              Voucher -{formatVnd(item.voucherAllocation)} · Xu -{formatVnd(item.pointsAllocation)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}

                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--og-color-border)', fontSize: '0.84rem', color: 'var(--og-color-text-secondary)', flexWrap: 'wrap', gap: 8 }}>
                      <span>Tiền hàng: {formatVnd(order.subtotal)}</span>
                      <span>Phí giao: {formatVnd(order.shippingFee)}</span>
                      <span>Voucher: -{formatVnd(order.voucherDiscountAmount + order.shippingDiscountAmount)}</span>
                      <span>Xu: -{formatVnd(order.pointsDiscountAmount + order.pointsShippingDiscountAmount)}</span>
                      <strong style={{ color: 'var(--og-color-text-primary)' }}>Tổng đơn: {formatVnd(order.totalAmount)}</strong>
                    </div>
                  </div>
                ))}

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                  <button
                    type="button"
                    className="og-button og-button--primary"
                    disabled={
                      submittingGroupIndex !== null ||
                      blockingIssues.length > 0 ||
                      (preview?.requiresReconfirmation && !reconfirmed)
                    }
                    onClick={() => handleSubmitGroup(group)}
                    data-testid={`submit-group-${group.groupIndex}`}
                  >
                    {submittingGroupIndex === group.groupIndex
                      ? 'Đang tạo đơn...'
                      : group.zeroAmount
                        ? `Xác nhận đặt nhóm #${group.groupIndex} (0 ₫)`
                        : `Xác nhận & Thanh toán nhóm #${group.groupIndex} (${formatVnd(group.expectedTotal)})`}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Right: Voucher + Coins + Grand Summary */}
        <div style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 18, position: 'sticky', top: 90 }}>
          <h2 style={{ margin: '0 0 14px', fontSize: '1.08rem' }}>2. Ưu đãi (Voucher trước, Xu sau)</h2>

          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 6, fontWeight: 600 }}>Mã Voucher (áp dụng trước)</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={voucherInput}
                onChange={(e) => setVoucherInput(e.target.value)}
                placeholder="Nhập mã voucher..."
                aria-label="Mã voucher"
                style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}
              />
              <button
                type="button"
                className="og-button og-button--outline og-button--sm"
                onClick={() => setAppliedVoucherCode(voucherInput.trim())}
              >
                Áp dụng
              </button>
            </div>
            {preview?.voucherError && (
              <div style={{ color: '#dc2626', fontSize: '0.82rem', marginTop: 6 }}>{preview.voucherError}</div>
            )}
          </div>

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 4, fontWeight: 600 }}>
              Dùng Xu O.G (trừ sau voucher)
            </label>
            <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)', marginBottom: 6 }}>
              Số dư: <strong>{(preview?.buyerCoinBalance ?? 0).toLocaleString('vi-VN')} xu</strong>
              {preview?.coinRedemptionEnabled
                ? ` · Tối đa dùng được: ${preview.maxRedeemableCoins.toLocaleString('vi-VN')} xu`
                : ' · Chính sách trừ xu đang đóng'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="number"
                min={0}
                max={preview?.maxRedeemableCoins ?? 0}
                disabled={!preview?.coinRedemptionEnabled}
                value={coinsRequested}
                onChange={(e) => setCoinsRequested(Math.max(0, Number(e.target.value) || 0))}
                aria-label="Số xu muốn dùng"
                style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}
              />
              {preview?.coinRedemptionEnabled && preview.maxRedeemableCoins > 0 && (
                <button
                  type="button"
                  className="og-button og-button--outline og-button--sm"
                  onClick={() => setCoinsRequested(preview.maxRedeemableCoins)}
                >
                  Dùng tối đa
                </button>
              )}
            </div>
            {preview?.coinsAdjusted && (
              <div style={{ color: '#b45309', fontSize: '0.8rem', marginTop: 6 }}>
                Số xu đã được tự động điều chỉnh sau khi áp dụng voucher để không trừ dư xu.
              </div>
            )}
          </div>

          {preview?.requiresReconfirmation && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: 10, borderRadius: 8, background: '#fffbeb', border: '1px solid #fcd34d', marginBottom: 14, fontSize: '0.84rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={reconfirmed}
                onChange={(e) => setReconfirmed(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>Tôi đã xem và đồng ý với giá/tồn kho/chính sách mới trước khi đặt hàng.</span>
            </label>
          )}

          {preview && (
            <div style={{ borderTop: '1px solid var(--og-color-border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Số nhóm thanh toán:</span>
                <strong>{preview.paymentGroups.length}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.08rem', fontWeight: 800, color: 'var(--og-color-primary)' }}>
                <span>Tổng cần thanh toán:</span>
                <span data-testid="grand-total-payable">{formatVnd(preview.grandTotalPayable)}</span>
              </div>
            </div>
          )}
        </div>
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
    </div>
  );
};

export default GroupCheckoutView;
