import type { BadgeVariant } from '../../shared/components';
import type { EscrowMonitorStatus, EscrowOrderItemSummary } from './ktvEscrowApi';

export const ESCROW_STATUS: Record<EscrowMonitorStatus, { label: string; variant: BadgeVariant }> = {
  HELD: { label: 'Đang tạm giữ', variant: 'info' },
  BLOCKED_BY_CASE: { label: 'Giữ do hồ sơ mở', variant: 'warning' },
  PENDING_CONFIRMATION: { label: 'Chờ xác nhận xử lý', variant: 'warning' },
  SETTLEMENT_FAILED: { label: 'Xử lý lỗi', variant: 'danger' },
  RELEASED: { label: 'Đã giải ngân mô phỏng', variant: 'success' },
  REFUNDED: { label: 'Đã hoàn tiền', variant: 'neutral' },
};

const ORDER_STATUS: Record<string, string> = {
  PAYMENT_PENDING: 'Chờ thanh toán',
  PENDING_PAYMENT: 'Chờ thanh toán',
  PAID_HELD: 'Đã thanh toán',
  SELLER_CONFIRMED: 'Người bán chuẩn bị',
  SHIPPED: 'Đang giao hàng',
  SHIPPING: 'Đang giao hàng',
  DELIVERED: 'Đã giao hàng',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
  REFUNDED: 'Đã hoàn tiền',
  DISPUTED: 'Đang khiếu nại',
};

const COMPONENT: Record<string, string> = {
  GOODS_CASH: 'Tiền hàng người mua trả',
  SHIPPING_CASH: 'Phí giao người mua trả',
  PLATFORM_GOODS_SUBSIDY: 'Sàn tài trợ tiền hàng',
  PLATFORM_SHIPPING_SUBSIDY: 'Sàn tài trợ phí giao',
};

const OPERATION: Record<string, string> = {
  REFUND_BUYER: 'Hoàn cho người mua',
  RELEASE_SELLER: 'Giải ngân cho người bán',
  RELEASE_CARRIER: 'Trả đơn vị vận chuyển',
  RETURN_PLATFORM: 'Trả lại sàn',
};

const CAUSE: Record<string, string> = {
  CANCELLATION: 'Hủy đơn',
  RETURN: 'Trả hàng',
  COMPLETION: 'Hoàn tất đơn',
  EXEMPTION: 'Miễn hoàn tiền',
  RECONCILIATION: 'Đối soát',
};

export const OPERATION_STATE: Record<string, { label: string; variant: BadgeVariant }> = {
  REQUESTED: { label: 'Đã yêu cầu', variant: 'warning' },
  PROCESSING: { label: 'Đang xử lý', variant: 'info' },
  CONFIRMED: { label: 'Đã xác nhận', variant: 'success' },
  FAILED: { label: 'Lỗi', variant: 'danger' },
};

const CASE_TYPE: Record<string, string> = {
  RETURN: 'trả hàng',
  DISPUTE: 'tranh chấp',
  SYSTEM_ISSUE: 'khiếu nại hệ thống',
};

const CASE_STATE: Record<string, string> = {
  OPEN: 'Mới mở',
  REVIEWING: 'Đang xem xét',
  RETURN_APPROVED: 'Chấp thuận trả hàng',
  RETURNING: 'Đang trả hàng',
  POST_RETURN: 'Kiểm tra sau trả hàng',
  WAITING_SELLER_RESPONSE: 'Chờ người bán giải trình',
  WAITING_KTV_REVIEW: 'Chờ KTV phán quyết',
  SELLER_REJECTED: 'Người bán từ chối',
  RESOLVED_REFUND: 'Đã hoàn tiền',
  RESOLVED_RELEASE: 'Đã giải ngân',
  CLOSED: 'Đã đóng',
  REJECTED: 'Đã từ chối',
};

/** Mã chưa có nhãn vẫn được hiện nguyên để KTV không mất thông tin. */
const lookup = (labels: Record<string, string>) => (code: string | null | undefined) => (code ? labels[code] ?? code : '—');

export const orderStatusLabel = lookup(ORDER_STATUS);
export const componentLabel = lookup(COMPONENT);
export const operationLabel = lookup(OPERATION);
export const causeLabel = lookup(CAUSE);
export const caseTypeLabel = lookup(CASE_TYPE);
export const caseStateLabel = lookup(CASE_STATE);

export function holdReason(order: EscrowOrderItemSummary): string {
  if (order.hasOpenBlockingCase && order.openCaseId) {
    return `Có hồ sơ ${caseTypeLabel(order.openCaseType)} #${order.openCaseId} đang mở`;
  }
  return order.holdReasonLabel.replace(' (money hold)', '');
}

export function formatEscrowTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });
}
