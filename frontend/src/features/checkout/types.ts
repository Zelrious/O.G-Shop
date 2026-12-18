export interface AddressSummary {
  addressId: number;
  recipientName: string;
  phoneNumber: string;
  province: string;
  district: string;
  ward: string;
  detailAddress: string;
  ghnProvinceId?: number | null;
  ghnDistrictId?: number | null;
  ghnWardCode?: string | null;
  isDefault: boolean;
}

export interface CreateAddressInput {
  recipientName: string;
  phoneNumber: string;
  province: string;
  district: string;
  ward: string;
  detailAddress: string;
  ghnProvinceId?: number | null;
  ghnDistrictId?: number | null;
  ghnWardCode?: string | null;
  isDefault: boolean;
}

export interface VoucherSummary {
  voucherId: number;
  code: string;
  title: string;
  voucherType: string;
  discountType: string;
  discountValue: number;
  maxDiscountAmount?: number;
  minOrderAmount: number;
  sponsorType: string;
}

export interface CheckoutPreview {
  productId: number;
  productTitle: string;
  thumbnailUrl: string | null;
  sellerId: number;
  sellerName: string;
  listedPrice: number;
  agreedPrice?: number;
  acceptedOfferId?: number | null;
  shippingFee: number;
  buyerSystemFee: number;
  voucherDiscount: number;
  shippingDiscount: number;
  totalAmount: number;
  addresses: AddressSummary[];
  selectedAddress: AddressSummary | null;
  availableVouchers: VoucherSummary[];
  appliedVoucher: VoucherSummary | null;
  eligibleOfferId?: number | null;
  eligibleOfferPrice?: number | null;
  voucherRejectionReason?: string | null;
  requiresBuyerEkyc?: boolean;
  buyerCoinBalance?: number;
  maxRedeemableCoins?: number;
  coinDiscount?: number;
  /** Số món đang xem giá (tin bán nhiều món). */
  quantity?: number;
  /** Số món còn mua được. */
  quantityAvailable?: number | null;
}

export interface BuyNowInput {
  productId: number;
  /** Số món mua; giá thỏa thuận chỉ áp cho 1 món. */
  quantity?: number;
  offerId?: number;
  addressId?: number;
  newAddress?: CreateAddressInput;
  voucherCode?: string;
  coinsToRedeem?: number;
  commandKey?: string;
  quickAuthResultId?: string;
}

export interface OrderCreated {
  orderId: number;
  checkoutGroupId: string;
  productId: number;
  productTitle: string;
  status: string;
  subtotal: number;
  shippingFee: number;
  buyerSystemFee: number;
  voucherDiscount: number;
  shippingDiscount: number;
  pointsDiscountAmount?: number;
  totalAmount: number;
  recipientName: string;
  phoneNumber: string;
  fullAddress: string;
  paymentDueAt: string;
  createdAt: string;
}
