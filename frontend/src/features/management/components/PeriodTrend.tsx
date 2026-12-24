import { Trend } from '../../../shared/components';
import { formatNumber } from '../../../shared/utils/currency';

/** Mức tăng hoặc giảm so với kỳ liền trước có cùng số ngày. */
export function PeriodTrend({ current, previous, goodWhen = 'up', format = formatNumber }: { current: number; previous: number | undefined; goodWhen?: 'up' | 'down'; format?: (value: number) => string }) {
  if (previous === undefined) return null;
  const direction = current === previous ? 'flat' : current > previous ? 'up' : 'down';
  const percent = previous === 0 ? null : Math.abs((current - previous) / previous) * 100;
  return (
    <Trend
      direction={direction}
      tone={direction === 'flat' ? 'neutral' : direction === goodWhen ? 'good' : 'bad'}
      title={`Kỳ trước: ${format(previous)}`}
    >
      {direction === 'flat' ? '0%' : percent === null ? 'Mới' : `${percent.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`}
    </Trend>
  );
}
