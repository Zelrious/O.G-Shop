import { authApi } from '../auth/authApi';

export type AuditRoleFilter = 'ALL' | 'ADMIN' | 'KTV' | 'SYSTEM' | 'USER';

export interface AuditLogItem {
  logId: number;
  actorId: number | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: number | null;
  targetLabel: string;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  requestId: string | null;
  createdAt: string | null;
}

export interface AuditLogPageResponse {
  items: AuditLogItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface AuditLogQueryParams {
  actorRole?: AuditRoleFilter;
  entityType?: string;
  query?: string;
  from?: string;
  to?: string;
  page?: number;
  size?: number;
}

function buildParams(params: AuditLogQueryParams): URLSearchParams {
  const qs = new URLSearchParams();
  if (params.actorRole) qs.set('actorRole', params.actorRole);
  if (params.entityType && params.entityType !== 'ALL') qs.set('entityType', params.entityType);
  if (params.query?.trim()) qs.set('query', params.query.trim());
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (typeof params.page === 'number') qs.set('page', String(params.page));
  if (typeof params.size === 'number') qs.set('size', String(params.size));
  return qs;
}

export const adminAuditApi = {
  async list(params: AuditLogQueryParams = {}): Promise<AuditLogPageResponse> {
    const qs = buildParams({
      actorRole: params.actorRole ?? 'ALL',
      entityType: params.entityType ?? 'ALL',
      query: params.query,
      from: params.from,
      to: params.to,
      page: params.page ?? 0,
      size: params.size ?? 25,
    });
    const res = await authApi.authorizedFetch(`/admin/audit-logs?${qs.toString()}`);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || `Không thể tải nhật ký hệ thống (${res.status}).`);
    }
    return res.json() as Promise<AuditLogPageResponse>;
  },

  async exportCsv(params: AuditLogQueryParams = {}): Promise<Blob> {
    const qs = buildParams({
      actorRole: params.actorRole ?? 'ALL',
      entityType: params.entityType ?? 'ALL',
      query: params.query,
      from: params.from,
      to: params.to,
    });
    const res = await authApi.authorizedFetch(`/admin/audit-logs/export?${qs.toString()}`);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || `Không thể xuất tệp CSV nhật ký (${res.status}).`);
    }
    return res.blob();
  },
};
