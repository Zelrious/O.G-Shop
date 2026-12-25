import { useEffect, useState } from 'react';

/** "24/12, 10:20" – kèm năm khi khác năm nay. */
export function shortTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const two = (value: number) => String(value).padStart(2, '0');
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `/${date.getFullYear()}`;
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}${year}, ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Thời gian còn lại tới hạn, ví dụ "2 ngày 21 giờ"; null khi đã qua hạn. */
export function timeLeft(iso: string | null | undefined, now: number): string | null {
  const minutes = iso ? Math.floor((new Date(iso).getTime() - now) / 60000) : -1;
  if (minutes < 0) return null;
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60);
  if (days) return hours ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  if (hours) return minutes % 60 ? `${hours} giờ ${minutes % 60} phút` : `${hours} giờ`;
  return `${Math.max(1, minutes)} phút`;
}

/** Đồng hồ cập nhật mỗi nửa phút cho các dòng đếm ngược. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
