import React, { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import './DateTimePicker.css';

export interface DateTimePickerProps {
  id?: string;
  label?: string;
  hideLabel?: boolean;
  ariaLabel?: string;
  mode?: 'date' | 'datetime';
  /** Calendar timezone for date-only fields; datetime fields retain local time. */
  timeZone?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  futureOnly?: boolean;
  placeholder?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  error?: string;
  required?: boolean;
  clearable?: boolean;
  className?: string;
}

interface ParsedDateTime {
  year: number;
  month: number; // 0..11
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const BASE_MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

const pad2 = (n: number): string => String(n).padStart(2, '0');

function parseValue(raw: string | undefined): ParsedDateTime | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return { year, month, day, hour, minute };
}

function toValueString(p: ParsedDateTime, mode: 'date' | 'datetime'): string {
  const datePart = `${p.year}-${pad2(p.month + 1)}-${pad2(p.day)}`;
  return mode === 'datetime' ? `${datePart}T${pad2(p.hour)}:${pad2(p.minute)}` : datePart;
}

function toDisplayString(p: ParsedDateTime, mode: 'date' | 'datetime'): string {
  const datePart = `${pad2(p.day)}/${pad2(p.month + 1)}/${p.year}`;
  return mode === 'datetime' ? `${datePart} · ${pad2(p.hour)}:${pad2(p.minute)}` : datePart;
}

function dateNum(y: number, m: number, d: number): number {
  return y * 10000 + (m + 1) * 100 + d;
}

function dateTimeNum(p: ParsedDateTime): number {
  return dateNum(p.year, p.month, p.day) * 10000 + p.hour * 100 + p.minute;
}

function getTomorrowMidnight(): ParsedDateTime {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate(), hour: 0, minute: 0 };
}

function getNextFutureSlot(): ParsedDateTime {
  const d = new Date(Date.now() + 60_000);
  const roundedMin = Math.ceil(d.getMinutes() / 5) * 5;
  if (roundedMin >= 60) {
    d.setHours(d.getHours() + 1, 0, 0, 0);
  } else {
    d.setMinutes(roundedMin, 0, 0);
  }
  return {
    year: d.getFullYear(),
    month: d.getMonth(),
    day: d.getDate(),
    hour: d.getHours(),
    minute: d.getMinutes(),
  };
}

function buildCalendarGrid(year: number, month: number): Array<{ year: number; month: number; day: number; outside: boolean }> {
  const firstDay = new Date(year, month, 1);
  // Convert Sunday=0..Saturday=6 into Monday-first offset 0..6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();

  const cells: Array<{ year: number; month: number; day: number; outside: boolean }> = [];
  for (let i = startOffset - 1; i >= 0; i--) {
    const prevDate = new Date(year, month - 1, prevMonthDays - i);
    cells.push({
      year: prevDate.getFullYear(),
      month: prevDate.getMonth(),
      day: prevDate.getDate(),
      outside: true,
    });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ year, month, day: d, outside: false });
  }
  const remaining = cells.length % 7 === 0 ? 0 : 7 - (cells.length % 7);
  for (let d = 1; d <= remaining; d++) {
    const nextDate = new Date(year, month + 1, d);
    cells.push({
      year: nextDate.getFullYear(),
      month: nextDate.getMonth(),
      day: nextDate.getDate(),
      outside: true,
    });
  }
  return cells;
}

export const DateTimePicker: React.FC<DateTimePickerProps> = ({
  id,
  label,
  hideLabel = false,
  ariaLabel,
  mode = 'date',
  timeZone,
  value,
  onChange,
  min,
  max,
  futureOnly = false,
  placeholder,
  size = 'md',
  disabled = false,
  error,
  required = false,
  clearable = false,
  className = '',
}) => {
  const autoId = useId();
  const controlId = id || autoId;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const parsedValue = parseValue(value);
  const now = new Date();
  const localToday: ParsedDateTime = {
    year: now.getFullYear(),
    month: now.getMonth(),
    day: now.getDate(),
    hour: now.getHours(),
    minute: now.getMinutes(),
  };
  const zonedParts = mode === 'date' && timeZone
    ? new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now)
    : null;
  const today: ParsedDateTime = zonedParts ? {
    ...localToday,
    year: Number(zonedParts.find(p => p.type === 'year')?.value),
    month: Number(zonedParts.find(p => p.type === 'month')?.value) - 1,
    day: Number(zonedParts.find(p => p.type === 'day')?.value),
  } : localToday;

  // Compute effective min/max constraints
  const parsedMin = parseValue(min);
  const futureMin: ParsedDateTime | null = futureOnly
    ? mode === 'date'
      ? getTomorrowMidnight()
      : getNextFutureSlot()
    : null;
  const effectiveMin: ParsedDateTime | null =
    parsedMin && futureMin
      ? dateTimeNum(parsedMin) > dateTimeNum(futureMin)
        ? parsedMin
        : futureMin
      : parsedMin ?? futureMin;

  const effectiveMax = parseValue(max);

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(() => parsedValue?.year ?? today.year);
  const [viewMonth, setViewMonth] = useState(() => parsedValue?.month ?? today.month);
  const [position, setPosition] = useState<CSSProperties>({ top: 0, left: 0 });

  const openPopover = () => {
    if (disabled) return;
    const anchor = parsedValue ?? effectiveMin ?? today;
    setViewYear(anchor.year);
    setViewMonth(anchor.month);
    setOpen(true);
  };

  const closePopover = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;

    const place = () => {
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;
      const r = triggerEl.getBoundingClientRect();
      const popWidth = mode === 'datetime' ? 376 : 250;
      const popHeight = popoverRef.current?.offsetHeight || 310;
      const below = window.innerHeight - r.bottom - 10;
      const above = r.top - 10;
      const openDown = below >= popHeight || below >= above;
      const clampedLeft = Math.max(8, Math.min(r.left, window.innerWidth - popWidth - 8));
      const next: CSSProperties = openDown
        ? { top: r.bottom + 6, left: clampedLeft }
        : { bottom: window.innerHeight - r.top + 6, left: clampedLeft };
      setPosition((prev) =>
        prev.top === next.top && prev.bottom === next.bottom && prev.left === next.left ? prev : next
      );
    };

    place();
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!popoverRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePopover(true);
      }
    };
    const handleScroll = (e: Event) => {
      if (!popoverRef.current?.contains(e.target as Node)) place();
    };

    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, mode]);

  const isDayDisabled = (y: number, m: number, d: number): boolean => {
    const candidate = dateNum(y, m, d);
    if (effectiveMin && candidate < dateNum(effectiveMin.year, effectiveMin.month, effectiveMin.day)) {
      return true;
    }
    if (effectiveMax && candidate > dateNum(effectiveMax.year, effectiveMax.month, effectiveMax.day)) {
      return true;
    }
    return false;
  };

  const isHourDisabled = (hour: number): boolean => {
    if (!parsedValue) return false;
    const selDay = dateNum(parsedValue.year, parsedValue.month, parsedValue.day);
    if (effectiveMin && selDay === dateNum(effectiveMin.year, effectiveMin.month, effectiveMin.day)) {
      if (hour < effectiveMin.hour) return true;
    }
    if (effectiveMax && selDay === dateNum(effectiveMax.year, effectiveMax.month, effectiveMax.day)) {
      if (hour > effectiveMax.hour) return true;
    }
    return false;
  };

  const isMinuteDisabled = (minute: number): boolean => {
    if (!parsedValue) return false;
    const selDay = dateNum(parsedValue.year, parsedValue.month, parsedValue.day);
    if (
      effectiveMin &&
      selDay === dateNum(effectiveMin.year, effectiveMin.month, effectiveMin.day) &&
      parsedValue.hour === effectiveMin.hour &&
      minute < effectiveMin.minute
    ) {
      return true;
    }
    if (
      effectiveMax &&
      selDay === dateNum(effectiveMax.year, effectiveMax.month, effectiveMax.day) &&
      parsedValue.hour === effectiveMax.hour &&
      minute > effectiveMax.minute
    ) {
      return true;
    }
    return false;
  };

  const clampDateTime = (candidate: ParsedDateTime): ParsedDateTime => {
    if (effectiveMin && dateTimeNum(candidate) < dateTimeNum(effectiveMin)) {
      return { ...effectiveMin };
    }
    if (effectiveMax && dateTimeNum(candidate) > dateTimeNum(effectiveMax)) {
      return { ...effectiveMax };
    }
    return candidate;
  };

  const handleSelectDay = (y: number, m: number, d: number) => {
    if (isDayDisabled(y, m, d)) return;
    const baseHour = parsedValue?.hour ?? (futureOnly ? 9 : 0);
    const baseMinute = parsedValue?.minute ?? 0;
    const next = mode === 'datetime' ? clampDateTime({ year: y, month: m, day: d, hour: baseHour, minute: baseMinute }) : { year: y, month: m, day: d, hour: 0, minute: 0 };
    onChange(toValueString(next, mode));
    setViewYear(next.year);
    setViewMonth(next.month);
    if (mode === 'date') {
      closePopover(true);
    }
  };

  const handleSelectHour = (hour: number) => {
    if (isHourDisabled(hour)) return;
    const base = parsedValue ?? effectiveMin ?? today;
    const next = clampDateTime({ ...base, hour });
    onChange(toValueString(next, 'datetime'));
  };

  const handleSelectMinute = (minute: number) => {
    if (isMinuteDisabled(minute)) return;
    const base = parsedValue ?? effectiveMin ?? today;
    const next = clampDateTime({ ...base, minute });
    onChange(toValueString(next, 'datetime'));
  };

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const prevMonthDisabled = Boolean(
    effectiveMin &&
      (viewYear < effectiveMin.year || (viewYear === effectiveMin.year && viewMonth <= effectiveMin.month))
  );
  const nextMonthDisabled = Boolean(
    effectiveMax &&
      (viewYear > effectiveMax.year || (viewYear === effectiveMax.year && viewMonth >= effectiveMax.month))
  );

  const cells = buildCalendarGrid(viewYear, viewMonth);
  const minuteOptions =
    parsedValue && !BASE_MINUTES.includes(parsedValue.minute)
      ? [...BASE_MINUTES, parsedValue.minute].sort((a, b) => a - b)
      : BASE_MINUTES;

  const canPickToday = !isDayDisabled(today.year, today.month, today.day);
  const tomorrow = getTomorrowMidnight();
  const canPickTomorrow = !isDayDisabled(tomorrow.year, tomorrow.month, tomorrow.day);

  const defaultPlaceholder = mode === 'datetime' ? 'Chọn ngày và giờ' : 'Chọn ngày';
  const accessibleLabel = ariaLabel || label || defaultPlaceholder;

  return (
    <div className={`og-dtp og-dtp--${size} ${className}`}>
      {label && (
        <label htmlFor={controlId} className={hideLabel ? 'og-sr-only' : 'og-dtp__label'}>
          {label}
          {required && <span className="og-dtp__req">*</span>}
        </label>
      )}

      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        className="og-dtp__trigger"
        aria-label={accessibleLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={Boolean(error)}
        disabled={disabled}
        onClick={() => (open ? closePopover(true) : openPopover())}
      >
        <span className={`og-dtp__display ${parsedValue ? '' : 'is-placeholder'}`}>
          {parsedValue ? toDisplayString(parsedValue, mode) : placeholder || defaultPlaceholder}
        </span>
        <span className="og-dtp__icon" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </span>
      </button>

      {error && (
        <span className="og-dtp__error" role="alert">
          {error}
        </span>
      )}

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="og-dtp__popover"
            style={position}
            role="dialog"
            aria-label={accessibleLabel}
          >
            <div className="og-dtp__body">
              <div className="og-dtp__calendar">
                <div className="og-dtp__cal-head">
                  <button
                    type="button"
                    className="og-dtp__nav-btn"
                    aria-label="Tháng trước"
                    disabled={prevMonthDisabled}
                    onClick={goPrevMonth}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="15 18 9 12 15 6" />
                    </svg>
                  </button>
                  <span className="og-dtp__month-label">
                    Tháng {viewMonth + 1}, {viewYear}
                  </span>
                  <button
                    type="button"
                    className="og-dtp__nav-btn"
                    aria-label="Tháng sau"
                    disabled={nextMonthDisabled}
                    onClick={goNextMonth}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </button>
                </div>

                <div className="og-dtp__weekdays" aria-hidden="true">
                  {WEEKDAYS_VI.map((dayName) => (
                    <span key={dayName} className="og-dtp__weekday">
                      {dayName}
                    </span>
                  ))}
                </div>

                <div className="og-dtp__days" role="grid" aria-label={`Lịch tháng ${viewMonth + 1} năm ${viewYear}`}>
                  {cells.map((cell) => {
                    const key = `${cell.year}-${cell.month}-${cell.day}`;
                    const cellDisabled = isDayDisabled(cell.year, cell.month, cell.day);
                    const isSelected = Boolean(
                      parsedValue &&
                        parsedValue.year === cell.year &&
                        parsedValue.month === cell.month &&
                        parsedValue.day === cell.day
                    );
                    const isToday =
                      today.year === cell.year && today.month === cell.month && today.day === cell.day;

                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={cellDisabled}
                        aria-label={`${pad2(cell.day)}/${pad2(cell.month + 1)}/${cell.year}`}
                        aria-pressed={isSelected}
                        className={`og-dtp__day ${cell.outside ? 'is-outside' : ''} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => handleSelectDay(cell.year, cell.month, cell.day)}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>

              {mode === 'datetime' && (
                <div className="og-dtp__time" aria-label="Chọn giờ và phút">
                  <div className="og-dtp__time-head">
                    <span>Giờ</span>
                    <span>Phút</span>
                  </div>
                  <div className="og-dtp__time-cols">
                    <div className="og-dtp__time-col" role="listbox" aria-label="Chọn giờ">
                      {HOURS.map((h) => {
                        const selected = parsedValue?.hour === h;
                        const hDisabled = isHourDisabled(h);
                        return (
                          <button
                            key={h}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            disabled={hDisabled}
                            className={`og-dtp__time-opt ${selected ? 'is-selected' : ''}`}
                            onClick={() => handleSelectHour(h)}
                          >
                            {pad2(h)}
                          </button>
                        );
                      })}
                    </div>
                    <div className="og-dtp__time-col" role="listbox" aria-label="Chọn phút">
                      {minuteOptions.map((m) => {
                        const selected = parsedValue?.minute === m;
                        const mDisabled = isMinuteDisabled(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            disabled={mDisabled}
                            className={`og-dtp__time-opt ${selected ? 'is-selected' : ''}`}
                            onClick={() => handleSelectMinute(m)}
                          >
                            {pad2(m)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="og-dtp__footer">
              <div className="og-dtp__footer-left">
                {futureOnly && mode === 'datetime' ? (
                  <button
                    type="button"
                    className="og-dtp__footer-link"
                    disabled={!canPickTomorrow}
                    onClick={() => {
                      const target = clampDateTime(tomorrow);
                      onChange(toValueString(target, 'datetime'));
                      setViewYear(target.year);
                      setViewMonth(target.month);
                    }}
                  >
                    Ngày mai 00:00
                  </button>
                ) : (
                  <button
                    type="button"
                    className="og-dtp__footer-link"
                    disabled={!canPickToday}
                    onClick={() => handleSelectDay(today.year, today.month, today.day)}
                  >
                    Hôm nay
                  </button>
                )}
                {clearable && value && (
                  <button
                    type="button"
                    className="og-dtp__footer-link og-dtp__footer-link--muted"
                    onClick={() => {
                      onChange('');
                      closePopover(true);
                    }}
                  >
                    Xóa
                  </button>
                )}
              </div>
              {mode === 'datetime' && (
                <button type="button" className="og-dtp__footer-done" onClick={() => closePopover(true)}>
                  Xong
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
