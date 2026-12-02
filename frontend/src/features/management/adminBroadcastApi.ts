import { authApi } from '../auth/authApi';

export type BroadcastAudience = 'ALL_USERS' | 'ALL_CUSTOMERS' | 'BUYER_ONLY' | 'SELLER_ONLY' | 'KTV_ONLY';
export type BroadcastPriority = 'NORMAL' | 'HIGH' | 'URGENT';

export interface BroadcastItem {
  dispatchId: string;
  senderId: number | null;
  senderName: string;
  title: string;
  content: string;
  targetAudience: BroadcastAudience | string;
  priority: BroadcastPriority | string;
  destination: string | null;
  recipientCount: number;
  readCount: number;
  createdAt: string | null;
  commandKey: string;
}

export interface BroadcastPageResponse {
  items: BroadcastItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface BroadcastPreviewResponse {
  targetAudience: string;
  recipientCount: number;
}

export interface SendBroadcastPayload {
  title: string;
  content: string;
  targetAudience: BroadcastAudience;
  priority: BroadcastPriority;
  destination?: string | null;
  commandKey: string;
}

export interface SendBroadcastResponse {
  dispatchId: string;
  title: string;
  targetAudience: string;
  priority: string;
  recipientCount: number;
  createdAt: string | null;
  idempotentReplay: boolean;
  message: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `Yêu cầu phát thông báo thất bại (${res.status}).`);
  }
  return res.json() as Promise<T>;
}

export const adminBroadcastApi = {
  async list(page = 0, size = 20): Promise<BroadcastPageResponse> {
    const res = await authApi.authorizedFetch(`/admin/broadcasts?page=${page}&size=${size}`);
    return parseJsonOrThrow<BroadcastPageResponse>(res);
  },

  async preview(targetAudience: BroadcastAudience): Promise<BroadcastPreviewResponse> {
    const res = await authApi.authorizedFetch('/admin/broadcasts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetAudience }),
    });
    return parseJsonOrThrow<BroadcastPreviewResponse>(res);
  },

  async send(payload: SendBroadcastPayload): Promise<SendBroadcastResponse> {
    const res = await authApi.authorizedFetch('/admin/broadcasts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<SendBroadcastResponse>(res);
  },
};
