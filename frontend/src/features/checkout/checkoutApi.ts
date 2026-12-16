import { authApi } from '../auth/authApi';
import { BuyNowInput, CheckoutPreview, OrderCreated } from './types';

interface ApiErrorBody {
  message?: string;
  code?: string;
}

export interface CheckoutApiError extends Error {
  code?: string;
  status?: number;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const errorBody = (await res.json().catch(() => ({}))) as ApiErrorBody;
    const msg = errorBody.message || `Yêu cầu không thành công (${res.status}).`;
    const err = new Error(msg) as CheckoutApiError;
    err.code = errorBody.code;
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

export function createBuyNowCommandKey(productId: number): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `BUY-NOW-${productId}-${globalThis.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `BUY-NOW-${productId}-${hex}`;
}

export interface GroupCheckoutInput {
  commandKey?: string;
  shippingAddress: {
    recipientName: string;
    phoneNumber: string;
    province: string;
    district: string;
    ward: string;
    detailAddress: string;
  };
  deliveryMethod: 'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY';
  carrier?: string | null;
  paymentMethod: string;
  voucherCode?: string | null;
  coinsRequested?: number;
  items: Array<{ productId: number; quantity: number; acceptedOfferId?: number | null; expectedReturnAllowed?: boolean; expectedUnitPrice?: number }>;
  quickAuthResultId?: string | null;
  expectedTotal?: number;
}

export interface GroupCheckoutPreviewItemInput {
  productId: number;
  quantity: number;
  acceptedOfferId?: number | null;
  expectedUnitPrice?: number | null;
  expectedReturnAllowed?: boolean | null;
}

export interface GroupCheckoutPreviewInput {
  deliveryMethod?: 'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY';
  carrier?: string | null;
  voucherCode?: string | null;
  coinsRequested?: number;
  items: GroupCheckoutPreviewItemInput[];
}

export interface GroupCheckoutItemIssue {
  productId: number;
  productTitle: string;
  code: string;
  severity: 'BLOCKING' | 'RECONFIRM_REQUIRED' | 'INFO';
  message: string;
  previousUnitPrice?: number | null;
  currentUnitPrice?: number | null;
  requestedQuantity?: number | null;
  availableQuantity?: number | null;
  previousReturnAllowed?: boolean | null;
  currentReturnAllowed?: boolean | null;
  requiresBuyerEkyc?: boolean | null;
  buyerEkycVerified?: boolean | null;
}

export interface GroupCheckoutPreviewOrderItem {
  productId: number;
  productTitle: string;
  sellerId: number;
  sellerName: string;
  thumbnailUrl?: string | null;
  quantity: number;
  availableQuantity: number;
  listedPrice: number;
  agreedPrice: number;
  priceSource: string;
  lineSubtotal: number;
  voucherAllocation: number;
  pointsAllocation: number;
  buyerLineTotal: number;
  returnAllowed: boolean;
  requiresBuyerEkyc: boolean;
  deliveryOptions: string[];
}

export interface GroupCheckoutPreviewOrder {
  sellerId: number;
  sellerName: string;
  returnAllowed: boolean;
  deliveryMethod: string;
  carrier?: string | null;
  subtotal: number;
  shippingFee: number;
  voucherDiscountAmount: number;
  shippingDiscountAmount: number;
  pointsDiscountAmount: number;
  pointsShippingDiscountAmount: number;
  totalAmount: number;
  items: GroupCheckoutPreviewOrderItem[];
}

export interface PaymentGroupPreview {
  groupIndex: number;
  deliveryMethod: 'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY';
  carrier?: string | null;
  compatibleWithSelectedDelivery: boolean;
  requiresQuickAuth: boolean;
  groupSubtotal: number;
  groupShippingFee: number;
  groupVoucherDiscount: number;
  groupShippingDiscount: number;
  groupPointsDiscount: number;
  coinsUsed: number;
  expectedTotal: number;
  zeroAmount: boolean;
  orders: GroupCheckoutPreviewOrder[];
}

export interface GroupCheckoutPreviewResponse {
  canCheckout: boolean;
  requiresReconfirmation: boolean;
  buyerEkycVerified: boolean;
  buyerCoinBalance: number;
  maxRedeemableCoins: number;
  coinRedemptionEnabled: boolean;
  coinsAdjusted: boolean;
  voucherCode?: string | null;
  voucherError?: string | null;
  grandTotalPayable: number;
  issues: GroupCheckoutItemIssue[];
  paymentGroups: PaymentGroupPreview[];
}

export interface GroupCheckoutResponse {
  groupId: string;
  buyerId: number;
  commandKey: string;
  state: 'READY' | 'PAID' | 'CANCELLED' | 'EXPIRED';
  deliveryMethod?: string;
  carrier?: string | null;
  paymentMethod?: string;
  expectedTotal: number;
  groupSubtotal: number;
  groupShippingFee: number;
  groupVoucherDiscount: number;
  groupPointsDiscount: number;
  coinsUsed: number;
  createdAt?: string;
  paymentDueAt?: string;
  orders: Array<{
    orderId: number;
    sellerId: number;
    returnAllowed?: boolean;
    subtotal?: number;
    shippingFee?: number;
    voucherDiscountAmount?: number;
    pointsDiscountAmount?: number;
    totalAmount: number;
    status: string;
    items?: Array<{
      orderItemId: number;
      productId: number;
      productTitle: string;
      quantity: number;
      agreedPrice: number;
      buyerLineTotal: number;
    }>;
  }>;
}

export interface CoinAdjustmentResult {
  adjustedCoins: number;
  wasAdjusted: boolean;
  coinsOnGoods: number;
  coinsOnShipping: number;
  expectedTotal: number;
  isZeroAmount: boolean;
}

/**
 * Mirrors V58 backend rule: Voucher takes priority first, then Coins offset remaining goods
 * and remaining shipping fee. Excess requested coins are automatically clamped so the buyer
 * never loses coins when applying a voucher after selecting coins.
 */
export function calculateAdjustedCoinsAfterVoucher(params: {
  subtotal: number;
  shippingFee: number;
  goodsVoucherDiscount: number;
  shippingVoucherDiscount: number;
  coinsRequested: number;
  coinBalance: number;
  maxRedemptionPct?: number;
}): CoinAdjustmentResult {
  const remainingGoods = Math.max(0, params.subtotal - params.goodsVoucherDiscount);
  const remainingShipping = Math.max(0, params.shippingFee - params.shippingVoucherDiscount);
  const maxPayableAfterVoucher = remainingGoods + remainingShipping;
  const pct = params.maxRedemptionPct ?? 100;
  const maxByPolicy = Math.floor((maxPayableAfterVoucher * pct) / 100);
  const maxAllowed = Math.max(0, Math.min(params.coinBalance, maxByPolicy));
  const requested = Math.max(0, Math.floor(params.coinsRequested));
  const adjustedCoins = Math.min(requested, maxAllowed);
  const coinsOnGoods = Math.min(adjustedCoins, remainingGoods);
  const coinsOnShipping = Math.min(adjustedCoins - coinsOnGoods, remainingShipping);
  const expectedTotal = Math.max(0, maxPayableAfterVoucher - adjustedCoins);
  return {
    adjustedCoins,
    wasAdjusted: adjustedCoins < requested,
    coinsOnGoods,
    coinsOnShipping,
    expectedTotal,
    isZeroAmount: expectedTotal === 0,
  };
}

export const checkoutApi = {
  async getCheckoutPreview(productId: number, voucherCode?: string, offerId?: number, quantity?: number): Promise<CheckoutPreview> {
    const params = new URLSearchParams({ productId: String(productId) });
    if (offerId) params.set('offerId', String(offerId));
    if (!offerId && quantity && quantity > 1) params.set('quantity', String(quantity));
    if (voucherCode && voucherCode.trim()) {
      params.append('voucherCode', voucherCode.trim());
    }
    const res = await authApi.authorizedFetch(`/commerce/checkout/preview?${params.toString()}`);
    return handleResponse<CheckoutPreview>(res);
  },

  async buyNow(input: BuyNowInput): Promise<OrderCreated> {
    const commandKey = input.commandKey && input.commandKey.trim()
      ? input.commandKey.trim()
      : createBuyNowCommandKey(input.productId);
    const res = await authApi.authorizedFetch('/commerce/checkout/buy-now', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, commandKey }),
    });
    return handleResponse<OrderCreated>(res);
  },

  async previewGroupCheckout(input: GroupCheckoutPreviewInput): Promise<GroupCheckoutPreviewResponse> {
    const res = await authApi.authorizedFetch('/commerce/checkout/groups/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return handleResponse<GroupCheckoutPreviewResponse>(res);
  },

  async groupCheckout(input: GroupCheckoutInput): Promise<GroupCheckoutResponse> {
    const primaryProductId = input.items[0]?.productId ?? 0;
    const commandKey = input.commandKey && input.commandKey.trim()
      ? input.commandKey.trim()
      : createBuyNowCommandKey(primaryProductId);
    const res = await authApi.authorizedFetch('/commerce/checkout/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, commandKey }),
    });
    return handleResponse<GroupCheckoutResponse>(res);
  },

  async getCheckoutGroup(groupId: string): Promise<GroupCheckoutResponse> {
    const res = await authApi.authorizedFetch(`/commerce/checkout/groups/${groupId}`);
    return handleResponse<GroupCheckoutResponse>(res);
  },

  async getCheckoutGroupByCommandKey(commandKey: string): Promise<GroupCheckoutResponse> {
    const params = new URLSearchParams({ commandKey: commandKey.trim() });
    const res = await authApi.authorizedFetch(`/commerce/checkout/groups/by-command-key?${params.toString()}`);
    return handleResponse<GroupCheckoutResponse>(res);
  },

  async getOrder(orderId: number): Promise<OrderCreated> {
    const res = await authApi.authorizedFetch(`/commerce/orders/${orderId}`);
    return handleResponse<OrderCreated>(res);
  },
};
