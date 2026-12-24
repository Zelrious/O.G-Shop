const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Khoảng thời gian gọn theo đơn vị lớn nhất, ví dụ "3 giờ". */
export function formatDuration(ms: number): string {
  if (ms < MINUTE) return 'dưới 1 phút';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} phút`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} giờ`;
  return `${Math.floor(ms / DAY)} ngày`;
}

/** Thời gian đã chờ tính từ một mốc ISO; mốc trống hoặc hỏng thì trả null. */
export function formatWaiting(since: string | null | undefined, now = Date.now()): string | null {
  const time = since ? Date.parse(since) : NaN;
  return Number.isNaN(time) ? null : formatDuration(Math.max(0, now - time));
}
