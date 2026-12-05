import type { BadgeVariant } from '../../shared/components/Badge/Badge';

/**
 * User-facing label and badge tone for every order status the backend can return
 * (OrderEntity.STATUS_*). Raw status codes must never be shown to Buyers or Sellers.
 */
const ORDER_STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  PAYMENT_PENDING: { label: 'Chờ thanh toán', variant: 'warning' },
  PAID_HELD: { label: 'Đã ký quỹ', variant: 'info' },
  SELLER_CONFIRMED: { label: 'Người bán đang chuẩn bị', variant: 'info' },
  SHIPPED: { label: 'Đang vận chuyển', variant: 'info' },
  DELIVERED: { label: 'Đã giao hàng', variant: 'success' },
  COMPLETED: { label: 'Hoàn tất', variant: 'success' },
  CANCELLED: { label: 'Đã hủy', variant: 'danger' },
  DISPUTED: { label: 'Đang khiếu nại', variant: 'warning' },
  UNDER_REVIEW: { label: 'Đang được xem xét', variant: 'warning' },
  REFUNDED: { label: 'Đã hoàn tiền', variant: 'neutral' },
};

export function orderStatusLabel(status: string): string {
  return ORDER_STATUS[status]?.label ?? 'Đang cập nhật trạng thái';
}

export function orderStatusVariant(status: string): BadgeVariant {
  return ORDER_STATUS[status]?.variant ?? 'neutral';
}
