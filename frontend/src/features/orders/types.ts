export interface OrderSummary {
  orderId: number;
  checkoutGroupId: string;
  productId: number | null;
  productTitle: string;
  productThumbnail: string | null;
  unitPrice: number;
  quantity: number;
  totalAmount: number;
  currency: string;
  status: string;
  paymentStatus: string;
  partnerId: number;
  partnerName: string;
  createdAt: string;
  paymentDueAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
}

export interface OrderDetail {
  orderId: number;
  checkoutGroupId: string;
  status: string;
  buyerId: number;
  buyerName: string;
  sellerId: number;
  sellerName: string;
  productId: number | null;
  productTitle: string;
  productThumbnail: string | null;
  unitPrice: number;
  quantity: number;
  shippingRecipientName: string;
  shippingPhoneNumber: string;
  fullShippingAddress: string;
  subtotal: number;
  shippingFee: number;
  buyerSystemFee: number;
  sellerSystemFee: number;
  sellerProceeds: number;
  voucherDiscountAmount: number;
  shippingDiscountAmount: number;
  appliedVoucherCode: string | null;
  totalAmount: number;
  currency: string;
  paymentId: number | null;
  paymentMethod: string | null;
  paymentStatus: string;
  transactionCode: string | null;
  paidAt: string | null;
  heldAt: string | null;
  paymentDueAt: string;
  createdAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  trackingNumber?: string | null;
  carrier?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  pointsDiscountAmount?: number;
  receivedAt?: string | null;
  inspectionVideoOption?: 'VIDEO_RECORDED' | 'SKIPPED_AFTER_WARNING' | null;
  returnAllowed?: boolean | null;
  /** BR-UC30-04: hạn Người bán tiếp nhận; quá hạn thì hệ thống hủy và hoàn tiền (UC82). */
  sellerAcceptDueAt?: string | null;
  /** BR-UC82-04: đơn đã hủy có hàng hoàn về đang chờ Người bán kiểm tra để mở bán lại. */
  stockAwaitingInspection?: boolean | null;
}

export interface OrderActionResponse {
  orderId: number;
  status: string;
  message: string;
}

export interface OrderShipmentActionResponse {
  orderId: number;
  status: string;
  trackingNumber: string;
  carrier: string;
  message: string;
}

export interface PageResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  size: number;
  number: number;
}

export interface SellerDashboardSummary {
  escrowHeldAmount: number;
  disputedAmount: number;
  ordersToPackCount: number;
  shippingOrdersCount: number;
  completedOrdersCount: number;
  disputedOrdersCount: number;
  recentOrdersToShip: OrderSummary[];
}
