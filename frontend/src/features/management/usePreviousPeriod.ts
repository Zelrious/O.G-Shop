import { useEffect, useState } from 'react';

interface Period { fromDate: string; toDate: string }
const DAY = 86_400_000;

/** Khoảng liền trước, cùng số ngày. Ngày dạng YYYY-MM-DD nên tính theo UTC để không lệch múi giờ. */
export function previousPeriod({ fromDate, toDate }: Period): Period {
  const from = Date.parse(fromDate);
  const length = Date.parse(toDate) - from;
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
  return { fromDate: iso(from - DAY - length), toDate: iso(from - DAY) };
}

/**
 * Tải báo cáo của kỳ liền trước báo cáo đang hiện. Trả `undefined` khi chưa có hoặc tải lỗi:
 * đây là thông tin phụ nên không báo lỗi. `fetchReport` phải giữ nguyên tham chiếu giữa các lần render.
 */
export function usePreviousPeriod<T extends Period>(report: T | null, fetchReport: (period: Period, report: T) => Promise<T>): T | undefined {
  const [loaded, setLoaded] = useState<{ report: T; previous: T } | null>(null);
  useEffect(() => {
    if (!report) return;
    let cancelled = false;
    fetchReport(previousPeriod(report), report).then(
      (previous) => { if (!cancelled) setLoaded({ report, previous }); },
      () => undefined,
    );
    return () => { cancelled = true; };
  }, [report, fetchReport]);
  return loaded && loaded.report === report ? loaded.previous : undefined;
}
