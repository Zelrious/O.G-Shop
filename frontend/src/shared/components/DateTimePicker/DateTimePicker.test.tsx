import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DateTimePicker } from './DateTimePicker';

describe('DateTimePicker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders Vietnamese DD/MM/YYYY format, enforces min/max bounds, and emits YYYY-MM-DD in date mode', () => {
    const onChange = vi.fn();

    render(
      <DateTimePicker
        id="test-date"
        label="Ngày chọn"
        mode="date"
        value="2026-12-15"
        min="2026-12-10"
        max="2026-12-20"
        onChange={onChange}
      />
    );

    const trigger = screen.getByRole('button', { name: 'Ngày chọn' });
    expect(trigger).toHaveTextContent('15/12/2026');

    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Ngày chọn' });
    expect(within(dialog).getByText('Tháng 12, 2026')).toBeInTheDocument();

    // Out-of-range days and month nav buttons are locked visually
    expect(within(dialog).getByRole('button', { name: 'Tháng trước' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Tháng sau' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '09/12/2026' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '21/12/2026' })).toBeDisabled();

    // Selecting a valid day emits ISO date and closes popover
    const validDay = within(dialog).getByRole('button', { name: '18/12/2026' });
    expect(validDay).not.toBeDisabled();
    fireEvent.click(validDay);

    expect(onChange).toHaveBeenCalledWith('2026-12-18');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('locks past dates and past time slots when futureOnly is enabled in datetime mode', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 14, 22, 0));

    const onChange = vi.fn();
    render(
      <DateTimePicker
        id="test-future-dt"
        label="Thời điểm hiệu lực"
        mode="datetime"
        futureOnly
        value="2026-12-15T14:30"
        onChange={onChange}
      />
    );

    const trigger = screen.getByRole('button', { name: 'Thời điểm hiệu lực' });
    expect(trigger).toHaveTextContent('15/12/2026 · 14:30');

    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Thời điểm hiệu lực' });

    // Past day is disabled, today is enabled because future hours remain today
    expect(within(dialog).getByRole('button', { name: '14/12/2026' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '15/12/2026' })).not.toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '16/12/2026' })).not.toBeDisabled();

    // Past hour & minute on today are disabled (now is 14:22 -> next slot 14:25)
    const hourBox = within(dialog).getByRole('listbox', { name: 'Chọn giờ' });
    const minuteBox = within(dialog).getByRole('listbox', { name: 'Chọn phút' });
    expect(within(hourBox).getByRole('option', { name: '13' })).toBeDisabled();
    expect(within(hourBox).getByRole('option', { name: '14' })).not.toBeDisabled();
    expect(within(minuteBox).getByRole('option', { name: '20' })).toBeDisabled();
    expect(within(minuteBox).getByRole('option', { name: '25' })).not.toBeDisabled();

    // Selecting tomorrow keeps current time and emits 24h datetime string
    fireEvent.click(within(dialog).getByRole('button', { name: '16/12/2026' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-16T14:30');

    // Quick action sets tomorrow 00:00
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ngày mai 00:00' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-16T00:00');

    // Done button closes popover
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xong' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('locks today and past dates when futureOnly is enabled in date-only mode and closes on Escape', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0));

    const onChange = vi.fn();
    render(
      <DateTimePicker
        id="test-future-date"
        label="Ngày áp dụng"
        mode="date"
        futureOnly
        clearable
        value="2026-12-18"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ngày áp dụng' }));
    const dialog = screen.getByRole('dialog', { name: 'Ngày áp dụng' });

    expect(within(dialog).getByRole('button', { name: '15/12/2026' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '16/12/2026' })).not.toBeDisabled();

    // Escape closes popover
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Re-open and test clearable action
    fireEvent.click(screen.getByRole('button', { name: 'Ngày áp dụng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    expect(onChange).toHaveBeenCalledWith('');
  });
});
