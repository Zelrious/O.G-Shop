import { authApi } from '../auth/authApi';

export type PaymentAlertStatusFilter = 'ALL' | 'OPEN' | 'RESOLVED';

export interface PaymentAlertItem {
  alertId: number | null;
  caseId: number;
  orderId: number | null;
  paymentId: number | null;
  caseType: string;
  alertType: string;
  severity: string;
  alertStatus: string;
  caseStatus: string;
  sourceType: string;
  vnpTransactionNo: string | null;
  assignedTo: string | null;
  resolutionNote: string | null;
  createdAt: string | null;
  resolvedAt: string | null;
}

export interface AdminNotificationAlert {
  id: number;
  type: string;
  title: string;
  content: string;
  read: boolean;
  createdAt: string;
  readAt: string | null;
  destination: string | null;
  productId: number | null;
  targetUserId: number | null;
  orderId: number | null;
}

export interface AdminAlertsOverview {
  openPaymentAlertsCount: number;
  unreadAdminNotificationsCount: number;
  paymentAlerts: PaymentAlertItem[];
  adminNotifications: AdminNotificationAlert[];
}

export interface ResolvePaymentCaseResponse {
  caseId: number;
  status: string;
  resolutionNote: string;
  resolvedAt: string | null;
  message: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `Yêu cầu cảnh báo quản trị thất bại (${res.status}).`);
  }
  return res.json() as Promise<T>;
}

export const adminAlertsApi = {
  async getOverview(status: PaymentAlertStatusFilter = 'ALL'): Promise<AdminAlertsOverview> {
    const res = await authApi.authorizedFetch(`/admin/alerts?status=${status}`);
    return parseJsonOrThrow<AdminAlertsOverview>(res);
  },

  async resolvePaymentCase(caseId: number, resolutionNote: string): Promise<ResolvePaymentCaseResponse> {
    const res = await authApi.authorizedFetch(`/admin/alerts/payment-cases/${caseId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolutionNote }),
    });
    return parseJsonOrThrow<ResolvePaymentCaseResponse>(res);
  },
};
