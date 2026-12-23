import type { BadgeVariant } from '../../shared/components';
import type { IncidentResolutionAction, ShipmentIncident } from '../fulfillment/fulfillmentAdminApi';

/** Mã chưa có nhãn vẫn được hiện nguyên để Admin không mất thông tin. */
const lookup = (labels: Record<string, string>) => (code: string | null | undefined) => (code ? labels[code] ?? code : '—');

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });
}

/* --- Cảnh báo đối soát thanh toán --- */
export const paymentCaseLabel = lookup({
  EXPIRED_ORDER: 'Thanh toán cho đơn đã hết hạn',
  DUPLICATE_CHARGE: 'Thu tiền trùng',
  LATE_SUCCESS_ON_FAILED: 'VNPay báo thành công sau khi giao dịch đã thất bại',
  MISMATCH_CHARGE: 'Giao dịch VNPay không khớp với đơn',
  REFUND_PENDING: 'Chờ hoàn tiền',
});

export const paymentSourceLabel = lookup({
  IPN_EVENT: 'Thông báo từ VNPay',
  REVIEW_DECISION: 'Quyết định sau kiểm tra',
});

const SEVERITY: Record<string, { label: string; variant: BadgeVariant }> = {
  CRITICAL: { label: 'Nghiêm trọng', variant: 'danger' },
  HIGH: { label: 'Cao', variant: 'warning' },
  MEDIUM: { label: 'Trung bình', variant: 'info' },
};
export const severityMeta = (code: string) => SEVERITY[code] ?? { label: code, variant: 'neutral' as BadgeVariant };

/* --- Sự cố vận đơn GHN --- */
export const shipmentStatusLabel = lookup({
  PENDING: 'Chờ lấy hàng',
  PICKED_UP: 'Đã lấy hàng',
  IN_TRANSIT: 'Đang giao',
  DELIVERED: 'Đã giao',
  RETURNED: 'Đã hoàn về',
  FAILED: 'Thất bại',
});

const GHN_STATUS: Record<string, string> = {
  ready_to_pick: 'Chờ lấy hàng',
  picking: 'Đang lấy hàng',
  money_collect_picking: 'Đang thu tiền người gửi',
  picked: 'Đã lấy hàng',
  storing: 'Đang lưu kho',
  sorting: 'Đang phân loại',
  transporting: 'Đang luân chuyển',
  delivering: 'Đang giao',
  money_collect_delivering: 'Đang thu tiền người nhận',
  delivered: 'Đã giao',
  delivery_fail: 'Giao thất bại',
  waiting_to_return: 'Chờ hoàn hàng',
  return: 'Hoàn hàng',
  return_transporting: 'Đang luân chuyển hàng hoàn',
  return_sorting: 'Đang phân loại hàng hoàn',
  returning: 'Đang hoàn hàng',
  return_fail: 'Hoàn hàng thất bại',
  returned: 'Đã hoàn hàng',
  exception: 'Bất thường',
  damage: 'Hư hỏng',
  lost: 'Mất hàng',
  scrap: 'Đã tiêu hủy',
  cancel: 'Đã hủy',
};
const ghnCode = (incident: ShipmentIncident) => incident.rawGhnStatus?.toLowerCase() ?? '';
export const ghnStatusLabel = (incident: ShipmentIncident) => GHN_STATUS[ghnCode(incident)] ?? (incident.rawGhnStatus || 'GHN chưa ghi nhận');

export type IncidentGroup = 'ALL' | 'DAMAGE_LOST' | 'EXCEPTION' | 'RETRIED';
export function inIncidentGroup(incident: ShipmentIncident, group: IncidentGroup): boolean {
  if (group === 'ALL') return true;
  if (group === 'RETRIED') return incident.reconciliationAttempts > 0;
  const code = ghnCode(incident);
  return group === 'DAMAGE_LOST'
    ? ['damage', 'lost', 'scrap'].includes(code)
    : ['exception', 'delivery_fail', 'waiting_to_return'].includes(code) || code.startsWith('return');
}

export interface IncidentActionMeta { value: IncidentResolutionAction; title: string; description: string; confirm?: string; danger?: boolean }
export const INCIDENT_ACTIONS: IncidentActionMeta[] = [
  { value: 'DISMISS_AND_RESUME', title: 'Bỏ qua và đối soát lại', description: 'Gỡ cờ sự cố, đặt số lần đối soát về 0 để hệ thống tiếp tục theo dõi vận đơn.' },
  { value: 'MARK_DELIVERED', title: 'Xác nhận đã giao', description: 'Dùng khi GHN xác minh người mua đã nhận hàng.', confirm: 'Vận đơn và đơn hàng chuyển sang Đã giao, thời hạn giữ tiền bắt đầu tính.' },
  { value: 'MARK_RETURNED', title: 'Xác nhận đã hoàn về người bán', description: 'Dùng khi GHN đã trả bưu kiện cho người bán.', confirm: 'Với vận đơn giao cho người mua, đơn hàng bị hủy và người mua được hoàn tiền.', danger: true },
  { value: 'MARK_FAILED', title: 'Đánh dấu thất bại', description: 'Dùng khi hàng mất, hỏng không phục hồi được hoặc vận đơn bị hủy hẳn.', confirm: 'Với vận đơn giao cho người mua, đơn hàng bị hủy và người mua được hoàn tiền.', danger: true },
];

/** Các bước xử lý không còn hợp lệ với trạng thái vận đơn hiện tại (backend cũng từ chối). */
export function isActionBlocked(action: IncidentResolutionAction, status: string): boolean {
  if (action === 'MARK_DELIVERED') return status === 'RETURNED' || status === 'FAILED';
  if (action === 'MARK_RETURNED') return status === 'DELIVERED';
  if (action === 'MARK_FAILED') return status === 'DELIVERED' || status === 'RETURNED';
  return false;
}

/** Ghi chú do backend nối thành một chuỗi "[MÃ by người at giờ]: nội dung | …"; tách ra để đọc được. */
export function parseIncidentNotes(notes: string | null | undefined): { title?: string; meta?: string; text: string }[] {
  if (!notes) return [];
  return notes.split(/ \| (?=\[[A-Z_]+ by )/).flatMap((part) => {
    const match = /^\[([A-Z_]+) by (.+?) at ([^\]]+)\]: ([\s\S]*)$/.exec(part);
    if (!match) return [{ text: part }];
    const [, action, user, at, rest] = match;
    const split = rest.lastIndexOf(' | ');
    const entry = {
      title: INCIDENT_ACTIONS.find((item) => item.value === action)?.title ?? action,
      meta: `${user} · ${formatDateTime(at)}`,
      text: split < 0 ? rest : rest.slice(0, split),
    };
    return split < 0 ? [entry] : [entry, { text: rest.slice(split + 3) }];
  });
}

/* --- Thông báo diện rộng --- */
export const AUDIENCE_LABELS = {
  ALL_USERS: 'Toàn bộ thành viên và KTV',
  ALL_CUSTOMERS: 'Người mua và người bán',
  BUYER_ONLY: 'Chỉ người mua',
  SELLER_ONLY: 'Chỉ người bán',
  KTV_ONLY: 'Chỉ đội ngũ KTV',
};
export const audienceLabel = lookup(AUDIENCE_LABELS);

export const PRIORITY: Record<string, { label: string; variant: BadgeVariant }> = {
  NORMAL: { label: 'Tiêu chuẩn', variant: 'info' },
  HIGH: { label: 'Ưu tiên cao', variant: 'warning' },
  URGENT: { label: 'Khẩn cấp', variant: 'danger' },
};
export const priorityMeta = (code: string) => PRIORITY[code] ?? { label: code, variant: 'neutral' as BadgeVariant };
