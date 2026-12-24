import { formatNumber, formatVnd } from '../../shared/utils/currency';
import type { AuditLogItem } from './adminAuditApi';
import { audienceLabel, formatDateTime, priorityMeta } from './adminOpsLabels';

export const AUDIT_ROLES: Record<string, string> = {
  ADMIN: 'Quản trị viên',
  KTV: 'Kỹ thuật viên',
  SYSTEM: 'Hệ thống',
  USER: 'Người dùng',
};

export const AUDIT_ENTITIES: Record<string, string> = {
  KTV_ACCOUNT: 'Tài khoản KTV',
  ACCOUNT_GOVERNANCE: 'Người dùng',
  LISTING_FEE_POLICY: 'Biểu phí đăng tin',
  SYSTEM_FEE_POLICY: 'Biểu phí giao dịch',
  NOTIFICATION_DISPATCH: 'Thông báo diện rộng',
  PAYMENT_RECONCILIATION_CASE: 'Đối soát thanh toán',
  VOUCHER: 'Voucher',
  PRODUCT: 'Tin đăng',
  SELLER_PROFILE: 'Hồ sơ người bán',
  SELLER_BUYER_BLOCK: 'Chặn người mua',
  USER_SECURITY_SETTINGS: 'Bảo mật tài khoản',
  REWARD_ACCOUNT: 'Ví xu',
  CART_CMD: 'Giỏ hàng',
  CART_ADD_ATTEMPT: 'Giỏ hàng',
};

const ACTIONS: Record<string, string> = {
  CREATE_KTV_ACCOUNT: 'Tạo tài khoản KTV',
  UPDATE_KTV_ACCOUNT: 'Cập nhật tài khoản KTV',
  ACTIVATE_KTV_ACCOUNT: 'Kích hoạt lại tài khoản KTV',
  DEACTIVATE_KTV_ACCOUNT: 'Vô hiệu hóa tài khoản KTV',
  RESET_KTV_PASSWORD: 'Đặt lại mật khẩu KTV',
  CREATE_LISTING_FEE_POLICY: 'Lên lịch biểu phí đăng tin',
  CREATE_TRANSACTION_FEE_POLICY: 'Tạo biểu phí giao dịch',
  PAY_LISTING_FEE_MOCK: 'Thanh toán phí đăng tin (mô phỏng)',
  SEND_ADMIN_BROADCAST: 'Phát thông báo diện rộng',
  RESOLVE_PAYMENT_ALERT_CASE: 'Đóng cảnh báo thanh toán',
  ENABLE_EMAIL_2FA: 'Bật xác thực hai bước',
  DISABLE_EMAIL_2FA: 'Tắt xác thực hai bước',
  SELLER_PUBLIC_AVATAR_CONSENT_UPDATED: 'Đổi quyền hiển thị ảnh đại diện',
  REWARD_CORRECTION_ABSORBED: 'Sàn chịu phần xu điều chỉnh',
  REWARD_CORRECTION_PARTIAL_ABSORBED: 'Sàn chịu một phần xu điều chỉnh',
  CREATE: 'Tạo chương trình voucher',
  UPDATE: 'Cập nhật chương trình voucher',
  GRANT: 'Cấp voucher',
  REVOKE: 'Thu hồi voucher',
  CLAIM: 'Nhận voucher',
  CLAIM_REPLAY: 'Nhận lại voucher đã có',
  RESTRICT: 'Áp dụng hạn chế',
  LIFT: 'Gỡ hạn chế',
  LOCK: 'Khóa tài khoản',
  ACTIVATE: 'Mở lại tài khoản',
  DEACTIVATE: 'Ngừng tài khoản',
  COMPENSATE: 'Bù thời gian do lỗi hệ thống',
  BLOCK: 'Chặn người mua',
  UNBLOCK: 'Bỏ chặn người mua',
};

const FIELDS: Record<string, string> = {
  fullName: 'Họ tên', email: 'Email', phoneNumber: 'Số điện thoại', role: 'Vai trò', status: 'Trạng thái', state: 'Trạng thái',
  reason: 'Lý do', passwordReset: 'Đặt lại mật khẩu', sessionsRevoked: 'Đăng xuất mọi phiên', policyCode: 'Mã phiên bản', policyName: 'Tên biểu phí',
  thresholdAmount: 'Ngưỡng', fixedBelow: 'Phí dưới ngưỡng', rateAtOrAbove: 'Tỷ lệ từ ngưỡng', effectiveFrom: 'Hiệu lực từ',
  buyerFeeRate: 'Tỷ lệ phí người mua', buyerFixedFee: 'Phí cố định người mua', sellerFeeRate: 'Tỷ lệ phí người bán', sellerFixedFee: 'Phí cố định người bán',
  email_2fa_enabled: 'Xác thực hai bước', version: 'Phiên bản', resolutionNote: 'Biên bản', title: 'Tiêu đề', targetAudience: 'Đối tượng', priority: 'Mức ưu tiên', recipientCount: 'Số người nhận',
  dispatchId: 'Mã đợt phát', id: 'Mã', revisionId: 'Mã bản sửa', code: 'Mã voucher', description: 'Mô tả', voucherType: 'Loại ưu đãi', discountType: 'Cách giảm',
  discountValue: 'Giá trị giảm', maxDiscountAmount: 'Giảm tối đa', minOrderAmount: 'Đơn tối thiểu', scope: 'Phạm vi', productIds: 'Sản phẩm',
  quantity: 'Số lượt phát', startTime: 'Bắt đầu', endTime: 'Kết thúc', active: 'Đang bật', selfClaim: 'Khách tự nhận', issued: 'Đã phát', used: 'Đã dùng',
  items: 'Danh sách', successful: 'Thành công', skipped: 'Bỏ qua', until: 'Đến', restrictions: 'Hạn chế', openedAt: 'Bắt đầu', expiresAt: 'Hết hạn', liftedAt: 'Gỡ lúc',
  imposedBy: 'Người áp dụng', legacy: 'Dữ liệu cũ', blocked: 'Đang chặn', sellerId: 'Người bán', delta: 'Thay đổi',
};

const VALUES: Record<string, string> = {
  ACTIVE: 'Đang hoạt động', INACTIVE: 'Ngừng hoạt động', DEACTIVATED: 'Đã vô hiệu hóa', LOCKED: 'Đã khóa', PENDING: 'Chờ xử lý', RESOLVED: 'Đã xử lý', OPEN: 'Đang mở',
  ORDER_DISCOUNT: 'Giảm tiền hàng', SHIPPING_DISCOUNT: 'Giảm phí vận chuyển', FIXED_AMOUNT: 'Số tiền cố định', PERCENTAGE: 'Phần trăm', CHECKOUT: 'Toàn đơn', PRODUCTS: 'Sản phẩm cụ thể',
  '[REDACTED]': 'Đã ẩn vì nhạy cảm', ...AUDIT_ROLES,
};

const MONEY = new Set(['thresholdAmount', 'fixedBelow', 'buyerFixedFee', 'sellerFixedFee', 'maxDiscountAmount', 'minOrderAmount']);
const RATE = new Set(['rateAtOrAbove', 'buyerFeeRate', 'sellerFeeRate']);

/** Mã chưa có nhãn được giữ nguyên để người tra cứu không mất thông tin. */
export const auditActionLabel = (code: string) => ACTIONS[code] ?? code;
export const auditRoleLabel = (code: string) => AUDIT_ROLES[code] ?? code;
export const auditTargetLabel = (log: Pick<AuditLogItem, 'entityType' | 'entityId'>) =>
  `${AUDIT_ENTITIES[log.entityType] ?? log.entityType}${log.entityId === null ? '' : ` #${log.entityId}`}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Không có';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (Array.isArray(value)) return value.length === 0 ? 'Không có' : value.map((item) => (isRecord(item) ? formatRecord(item) : formatValue(key, item))).join('\n');
  if (isRecord(value)) return formatRecord(value);
  if (RATE.has(key)) return `${formatNumber(Number((Number(value) * 100).toFixed(4)))}%`;
  if (MONEY.has(key)) return formatVnd(Number(value));
  if (key === 'targetAudience') return audienceLabel(String(value));
  if (key === 'priority') return priorityMeta(String(value)).label;
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return formatDateTime(value);
  return VALUES[String(value)] ?? String(value);
}

const formatRecord = (record: Record<string, unknown>) => toRows(record).map((row) => `${row.label}: ${row.value}`).join(', ');
const toRows = (record: Record<string, unknown>) => Object.entries(record).map(([key, value]) => ({ label: FIELDS[key] ?? key, value: formatValue(key, value) }));

/** Nhật ký voucher gói kết quả trong `value` và trạng thái cũ trong `before`, nên tách ra trước khi hiện. */
export function auditChanges(log: Pick<AuditLogItem, 'oldValues' | 'newValues'>) {
  const wrapped = isRecord(log.newValues?.value);
  const after = wrapped ? (log.newValues.value as Record<string, unknown>) : log.newValues ?? {};
  const before = wrapped && isRecord(log.newValues.before) ? log.newValues.before : log.oldValues ?? {};
  return { before: toRows(before), after: toRows(after) };
}
