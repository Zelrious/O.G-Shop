import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PeriodTrend } from './components/PeriodTrend';
import { nextListingPolicyCode } from './adminFeesApi';
import { previousPeriod } from './usePreviousPeriod';

describe('so sánh với kỳ trước', () => {
  it('lấy khoảng liền trước cùng số ngày, qua cả tháng và năm', () => {
    expect(previousPeriod({ fromDate: '2026-12-16', toDate: '2026-12-22' })).toEqual({ fromDate: '2026-12-09', toDate: '2026-12-15' });
    expect(previousPeriod({ fromDate: '2027-01-01', toDate: '2027-01-01' })).toEqual({ fromDate: '2026-12-31', toDate: '2026-12-31' });
  });

  it('hiện hướng, phần trăm và màu tốt hay xấu', () => {
    const { container, rerender } = render(<PeriodTrend current={112} previous={100} />);
    expect(container.firstChild).toHaveTextContent('Tăng 12%');
    expect(container.firstChild).toHaveClass('og-cx-trend--good');
    expect(screen.getByTitle('Kỳ trước: 100')).toBeInTheDocument();
    rerender(<PeriodTrend current={112} previous={100} goodWhen="down" />);
    expect(container.firstChild).toHaveClass('og-cx-trend--bad');
    rerender(<PeriodTrend current={5} previous={0} />);
    expect(container.firstChild).toHaveTextContent('Tăng Mới');
    rerender(<PeriodTrend current={5} previous={5} />);
    expect(container.firstChild).toHaveTextContent('Không đổi 0%');
    rerender(<PeriodTrend current={5} previous={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('nextListingPolicyCode', () => {
  it('tăng số thứ tự sau phiên bản lớn nhất và lấy năm hiệu lực', () => {
    expect(nextListingPolicyCode([], '2026-12-24T00:00')).toBe('LISTING_V1_2026');
    expect(nextListingPolicyCode([{ policyCode: 'LISTING_INITIAL_V1' }, { policyCode: 'E2E3_LISTING_2027' }], '2027-06-02T00:00')).toBe('LISTING_V3_2027');
    expect(nextListingPolicyCode([{ policyCode: 'LISTING_V7_2026' }], '2027-06-02T00:00')).toBe('LISTING_V8_2027');
  });
});
