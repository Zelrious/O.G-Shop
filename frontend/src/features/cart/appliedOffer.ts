import type { CartItem } from '../../shared/context/CartContext';

/** Giá đã chốt đang áp cho dòng này; chỉ áp khi mua đúng 1 món. */
export function appliedOffer(item: CartItem): { price: number; offerId: number } | null {
  return item.agreedPrice != null && item.acceptedOfferId != null && Math.max(1, item.quantity ?? 1) === 1
    ? { price: item.agreedPrice, offerId: item.acceptedOfferId }
    : null;
}
