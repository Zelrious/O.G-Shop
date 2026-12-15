import type { EkycStatus } from './ekycApi';

/** Số ngày trước hạn bắt đầu nhắc (khớp lịch nhắc của hệ thống: 14 và 3 ngày). */
export const EKYC_EXPIRY_WARNING_DAYS = 14;

export type EkycExpiryState = { kind: 'expired' | 'expiring'; expiresAt: Date; daysLeft: number } | null;

export function getEkycExpiryState(status: Pick<EkycStatus, 'referenceExpiresAt' | 'referenceExpired'> | null | undefined,
  now: Date = new Date()): EkycExpiryState {
  if (!status?.referenceExpiresAt) return null;
  const expiresAt = new Date(status.referenceExpiresAt);
  if (Number.isNaN(expiresAt.getTime())) return null;
  const daysLeft = Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000);
  if (status.referenceExpired || daysLeft <= 0) return { kind: 'expired', expiresAt, daysLeft: 0 };
  if (daysLeft <= EKYC_EXPIRY_WARNING_DAYS) return { kind: 'expiring', expiresAt, daysLeft };
  return null;
}
