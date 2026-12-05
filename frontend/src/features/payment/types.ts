export interface PaymentInfo {
  orderId: number;
  paymentId: number | null;
  productTitle: string;
  productThumbnail: string | null;
  totalAmount: number;
  currency: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  transactionCode: string | null;
  paymentDueAt: string;
  remainingSeconds: number;
  qrCodeMockUrl: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  transferContent: string;
  recipientName?: string;
  phoneNumber?: string;
  fullAddress?: string;
  subtotal?: number;
  shippingFee?: number;
  voucherDiscount?: number;
  sellerId?: number;
  shippingDiscount?: number;
  /** Coins used on goods and on shipping, in VND. */
  pointsDiscount?: number;
  sellerName?: string | null;
}

export interface ProcessMockPaymentPayload {
  orderId: number;
  paymentMethod: string;
  simulateSuccess: boolean;
}

export interface PaymentProcessResult {
  paymentId: number;
  orderId: number;
  orderStatus: string;
  paymentStatus: string;
  transactionCode: string | null;
  message: string;
}

export interface VnPayUrlResponse {
  paymentUrl: string;
}

export type VnPayVerifyStatus =
  | 'SUCCESS'
  | 'PENDING_CONFIRMATION'
  | 'UNDER_REVIEW'
  | 'RECONCILIATION_PENDING'
  | 'FAILED'
  | 'INVALID_SIGNATURE'
  | 'NOT_FOUND'
  | 'AMOUNT_MISMATCH';

export interface VnPayVerifyResponse {
  status: VnPayVerifyStatus;
  orderId: number | null;
  txnRef: string | null;
  message: string;
  groupId?: string | null;
  orderIds?: number[];
}

export interface GroupPaymentOrderSummary {
  orderId: number;
  sellerId: number;
  returnAllowed: boolean;
  subtotal: number;
  shippingFee: number;
  voucherDiscountAmount: number;
  shippingDiscountAmount: number;
  pointsDiscountAmount: number;
  pointsShippingDiscountAmount: number;
  totalAmount: number;
  status: string;
  itemCount: number;
}

export interface GroupPaymentInfo {
  groupId: string;
  state: 'READY' | 'PAID' | 'CANCELLED' | 'EXPIRED';
  deliveryMethod: string;
  carrier: string | null;
  paymentMethod: string;
  expectedTotal: number;
  groupSubtotal: number;
  groupShippingFee: number;
  groupVoucherDiscount: number;
  groupShippingDiscount: number;
  groupPointsDiscount: number;
  coinsUsed: number;
  createdAt: string;
  paymentDueAt: string;
  latestAttemptStatus: string | null;
  latestTxnRef: string | null;
  orders: GroupPaymentOrderSummary[];
}

export interface GroupPaymentUrlResponse {
  intentId: string;
  attemptId: number;
  txnRef: string;
  amount: number;
  currency: string;
  paymentUrl: string;
  expiresAt: string;
}

export interface GroupMockPaymentResult {
  groupId: string;
  groupState: 'READY' | 'PAID' | 'CANCELLED' | 'EXPIRED';
  attemptStatus: string;
  txnRef: string | null;
  amount: number;
  alreadyConfirmed: boolean;
  message: string;
  orders: GroupPaymentOrderSummary[];
}
