import { authApi } from '../auth/authApi';

export type KtvStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

export interface KtvAccountItem {
  userId: number;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  status: string;
  casesResolvedCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface KtvAccountPageResponse {
  items: KtvAccountItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  activeCount: number;
  inactiveCount: number;
}

export interface CreateKtvAccountPayload {
  fullName: string;
  email: string;
  phoneNumber?: string;
  password: string;
}

export interface UpdateKtvAccountPayload {
  fullName: string;
  phoneNumber?: string;
}

export interface ChangeKtvStatusPayload {
  status: 'ACTIVE' | 'DEACTIVATED';
  reason?: string;
}

export interface AdminKtvActionResponse {
  userId: number;
  status: string;
  message: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `Yêu cầu thất bại (${res.status}).`);
  }
  return res.json() as Promise<T>;
}

export const adminKtvApi = {
  async list(status: KtvStatusFilter = 'ALL', query = '', page = 0, size = 20): Promise<KtvAccountPageResponse> {
    const qs = new URLSearchParams({
      status,
      page: String(page),
      size: String(size),
    });
    if (query.trim()) {
      qs.set('query', query.trim());
    }
    const res = await authApi.authorizedFetch(`/admin/ktv-accounts?${qs.toString()}`);
    return parseJsonOrThrow<KtvAccountPageResponse>(res);
  },

  async create(payload: CreateKtvAccountPayload): Promise<KtvAccountItem> {
    const res = await authApi.authorizedFetch('/admin/ktv-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<KtvAccountItem>(res);
  },

  async update(userId: number, payload: UpdateKtvAccountPayload): Promise<KtvAccountItem> {
    const res = await authApi.authorizedFetch(`/admin/ktv-accounts/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<KtvAccountItem>(res);
  },

  async changeStatus(userId: number, payload: ChangeKtvStatusPayload): Promise<AdminKtvActionResponse> {
    const res = await authApi.authorizedFetch(`/admin/ktv-accounts/${userId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<AdminKtvActionResponse>(res);
  },

  async resetPassword(userId: number, newPassword: string): Promise<AdminKtvActionResponse> {
    const res = await authApi.authorizedFetch(`/admin/ktv-accounts/${userId}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword }),
    });
    return parseJsonOrThrow<AdminKtvActionResponse>(res);
  },
};
