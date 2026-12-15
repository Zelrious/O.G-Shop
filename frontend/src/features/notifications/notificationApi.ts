import { authApi } from '../auth';

export type NotificationDestination =
  | 'SELLER_LISTING'
  | 'KTV_MODERATION'
  | 'PRODUCT_DETAIL'
  | 'ACCOUNT_SELF'
  | 'KTV_ACCOUNT'
  | 'CONVERSATION'
  | 'VOUCHER_WALLET'
  | 'ADMIN_VOUCHERS'
  | 'KTV_VOUCHERS'
  | 'ORDER_DETAIL'
  | 'KTV_ESCROW'
  | 'KTV_CHAT_MODERATION'
  | 'KTV_DISPUTES'
  | 'KTV_COMPLAINTS'
  | 'ADMIN_ESCALATED_CASES'
  | 'SYSTEM_COMPLAINTS'
  | 'ADMIN_SYSTEM_FEES'
  | 'ADMIN_BROADCAST'
  | 'CART_ITEM'
  | 'MARKETPLACE'
  | (string & {})
  | null;

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  content: string;
  read: boolean;
  createdAt: string;
  readAt?: string | null;
  destination: NotificationDestination;
  referenceType?: string | null;
  referenceId?: number | null;
  productId: number | null;
  userId?: number | null;
  conversationId?: number | null;
  orderId?: number | null;
  orderRole?: 'BUYER' | 'SELLER' | null;
  reportId?: number | null;
  caseId?: number | null;
  voucherId?: number | null;
  policyId?: number | null;
  dispatchId?: string | null;
}

export interface NotificationPage {
  items: NotificationItem[];
  page: number;
  size: number;
  totalElements: number;
  unreadCount: number;
}

export type NotificationTargetStatus =
  | 'ALLOWED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'UNSUPPORTED'
  | 'MISSING_REFERENCE'
  | 'REQUIRES_EKYC';

export interface NotificationTargetResolution {
  notificationId: number;
  status: NotificationTargetStatus;
  destination: string | null;
  referenceType: string | null;
  referenceId: number | null;
  targetPath: string | null;
  fallbackPath: string;
  nextStepPath: string | null;
  reason: string | null;
}

export class NotificationAuthRequiredError extends Error {
  readonly code = 'UNAUTHORIZED';
  constructor(message = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục mở thông báo.') {
    super(message);
    this.name = 'NotificationAuthRequiredError';
  }
}

export class NotificationNotFoundError extends Error {
  readonly code = 'NOT_FOUND';
  constructor(message = 'Thông báo không còn tồn tại hoặc bạn không có quyền truy cập.') {
    super(message);
    this.name = 'NotificationNotFoundError';
  }
}

async function response<T>(value: Response): Promise<T> {
  if (value.status === 401) {
    throw new NotificationAuthRequiredError();
  }
  if (!value.ok) {
    const body = await value.json().catch(() => ({}));
    throw new Error(body.message || `Không tải được thông báo (${value.status}).`);
  }
  return value.json() as Promise<T>;
}

export const notificationApi = {
  async list(page = 0, size = 20, signal?: AbortSignal) {
    return response<NotificationPage>(
      await authApi.authorizedFetch(`/notifications?page=${page}&size=${size}`, signal ? { signal } : undefined)
    );
  },
  async getDetail(id: number, signal?: AbortSignal): Promise<NotificationItem> {
    const value = await authApi.authorizedFetch(`/notifications/${id}`, { signal });
    if (value.status === 401) {
      throw new NotificationAuthRequiredError();
    }
    if (value.status === 404) {
      throw new NotificationNotFoundError();
    }
    if (!value.ok) {
      const body = await value.json().catch(() => ({}));
      throw new Error(body.message || `Không tải được chi tiết thông báo (${value.status}).`);
    }
    return value.json() as Promise<NotificationItem>;
  },
  async resolveTarget(id: number, signal?: AbortSignal): Promise<NotificationTargetResolution> {
    const value = await authApi.authorizedFetch(`/notifications/${id}/target`, { signal });
    if (value.status === 401) {
      throw new NotificationAuthRequiredError();
    }
    if (value.status === 404) {
      return {
        notificationId: id,
        status: 'NOT_FOUND',
        destination: null,
        referenceType: null,
        referenceId: null,
        targetPath: null,
        fallbackPath: '/notifications',
        nextStepPath: null,
        reason: 'Thông báo không còn tồn tại hoặc bạn không có quyền truy cập.',
      };
    }
    if (!value.ok) {
      const body = await value.json().catch(() => ({}));
      throw new Error(body.message || `Chưa kiểm tra được đích thông báo (${value.status}).`);
    }
    return value.json() as Promise<NotificationTargetResolution>;
  },
  async read(id: number) {
    const value = await authApi.authorizedFetch(`/notifications/${id}/read`, { method: 'POST' });
    if (value.status === 401) {
      throw new NotificationAuthRequiredError();
    }
    if (!value.ok) throw new Error('Chưa cập nhật được trạng thái đã đọc.');
  },
  async readAll() {
    const value = await authApi.authorizedFetch('/notifications/read-all', { method: 'POST' });
    if (value.status === 401) {
      throw new NotificationAuthRequiredError();
    }
    if (!value.ok) throw new Error('Chưa cập nhật được trạng thái đã đọc toàn bộ.');
  },
};

export function notificationHomePath(roles: string[]): string {
  if (roles.includes('KTV')) return '/ktv/notifications';
  if (roles.includes('ADMIN')) return '/admin/notifications';
  return '/notifications';
}

export function notificationTarget(item: NotificationItem, roles: string[]): string | null {
  const home = notificationHomePath(roles);

  if (item.destination === 'KTV_CHAT_MODERATION') {
    return item.reportId && roles.includes('KTV') ? `/ktv/chat-moderation?reportId=${item.reportId}` : null;
  }
  if (item.destination === 'KTV_ESCROW') {
    if (!roles.includes('KTV')) return null;
    return item.orderId ? `/ktv/escrow/orders/${item.orderId}` : '/ktv/escrow';
  }
  if (item.destination === 'CART_ITEM') {
    if (!roles.some(role => ['BUYER', 'SELLER'].includes(role))) return null;
    return item.productId ? `/cart?highlightProductId=${item.productId}` : '/cart';
  }
  if (item.destination === 'PRODUCT_DETAIL') {
    return item.productId ? `/products/${item.productId}` : null;
  }
  if (item.destination === 'MARKETPLACE') return '/marketplace';
  if (item.destination === 'ADMIN_BROADCAST' || item.type === 'ADMIN_BROADCAST') {
    return `${home}?notificationId=${item.id}`;
  }
  if (item.destination === 'ORDER_DETAIL' && item.orderId && item.orderRole) {
    const canOpenSeller = item.orderRole === 'SELLER' && roles.includes('SELLER');
    const canOpenBuyer = item.orderRole === 'BUYER' && roles.some(role => ['BUYER', 'SELLER'].includes(role));
    if (canOpenSeller || canOpenBuyer) {
      const basePath = (item.orderRole === 'SELLER' ? '/seller/orders/' : '/orders/') + item.orderId;
      const isReviewNotice = item.type === 'ORDER_REVIEW_RECEIVED' || item.type === 'ORDER_REVIEW_UPDATED';
      return isReviewNotice ? `${basePath}#order-reviews` : basePath;
    }
  }
  if (item.destination === 'KTV_DISPUTES' && roles.includes('KTV')) return '/ktv/disputes';
  if (item.destination === 'ADMIN_ESCALATED_CASES' && roles.includes('ADMIN')) return '/admin/escalated-cases';
  if ((item.destination === 'ADMIN_SYSTEM_FEES' || item.type === 'UC50_FEE_POLICY_UPDATED') && roles.includes('ADMIN')) {
    return '/admin/system-fees';
  }
  if (item.destination === 'KTV_COMPLAINTS' && roles.includes('KTV')) {
    return item.caseId ? `/ktv/complaints/${item.caseId}` : '/ktv/complaints';
  }
  if (item.destination === 'SYSTEM_COMPLAINTS' || item.type === 'UC49_SYSTEM_ISSUE') {
    return roles.some(role => ['BUYER', 'SELLER'].includes(role)) ? '/system-complaints' : null;
  }
  if (item.type === 'DISPUTE_BUYER') return '/orders';
  if (item.type === 'DISPUTE_SELLER' && roles.includes('SELLER')) return '/seller/orders';
  if (item.type === 'EKYC_PENDING_KTV' && roles.includes('KTV')) return '/ktv/kyc';
  if (item.type === 'EKYC_SUBMITTED' || item.type === 'EKYC_REJECTED' || item.type === 'EKYC_EXPIRING' || item.type === 'EKYC_EXPIRED') return '/seller-verification';
  if (item.type === 'EKYC_APPROVED') return '/profile';
  if (
    item.destination === 'VOUCHER_WALLET' &&
    roles.some(role => ['BUYER', 'SELLER'].includes(role)) &&
    !roles.some(role => ['KTV', 'ADMIN'].includes(role))
  ) {
    return '/vouchers';
  }
  if (item.destination === 'ADMIN_VOUCHERS' && roles.includes('ADMIN')) return '/admin/vouchers';
  if (item.destination === 'KTV_VOUCHERS' && roles.includes('KTV')) return '/ktv/vouchers';
  if (
    item.destination === 'CONVERSATION' &&
    item.conversationId &&
    roles.some(role => ['BUYER', 'SELLER'].includes(role)) &&
    !roles.some(role => ['KTV', 'ADMIN'].includes(role))
  ) {
    return '/messages?conversationId=' + item.conversationId;
  }
  if (item.destination === 'ACCOUNT_SELF' && roles.some(role => ['BUYER', 'SELLER'].includes(role))) {
    return '/account/status';
  }
  if (item.destination === 'KTV_ACCOUNT' && item.userId && roles.includes('KTV')) {
    return `/ktv/users?userId=${item.userId}`;
  }
  if (!item.productId) return null;
  if (item.destination === 'SELLER_LISTING' && roles.includes('SELLER')) return `/seller/listings/${item.productId}/review`;
  if (item.destination === 'KTV_MODERATION' && roles.some(role => ['KTV', 'ADMIN'].includes(role))) {
    return `/ktv/moderation?productId=${item.productId}`;
  }
  return null;
}
