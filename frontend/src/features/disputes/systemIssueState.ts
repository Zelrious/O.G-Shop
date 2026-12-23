const CLOSED_STATES = new Set(['CLOSED', 'REJECTED', 'RESOLVED']);

export function isClosedSystemIssue(state: string | null | undefined): boolean {
  return CLOSED_STATES.has((state || '').toUpperCase());
}

export const SYSTEM_ISSUE_STATE_LABELS: Record<string, string> = {
  OPEN: 'Đã gửi',
  REVIEWING: 'Đang xem xét',
  CLOSED: 'Đã chấp nhận',
  REJECTED: 'Đã từ chối',
};
