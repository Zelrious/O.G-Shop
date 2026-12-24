import { useId, type ReactNode, type Ref } from 'react';
import { ConsoleIcons } from '../../layout/ConsoleIcons';
import { formatVnd } from '../../utils/currency';

export type StatTone = 'primary' | 'info' | 'gold' | 'success' | 'warning' | 'danger' | 'neutral';

/** Số tiền trong ô nổi bật: con số lớn, đơn vị nhỏ hơn. */
export function Money({ value }: { value: number }) {
  return <>{formatVnd(value, false)} <small>VNĐ</small></>;
}

const DIRECTIONS = {
  up: { label: 'Tăng', Icon: ConsoleIcons.TrendingUp },
  down: { label: 'Giảm', Icon: ConsoleIcons.TrendingDown },
  flat: { label: 'Không đổi', Icon: null },
};

/** Nhãn tăng hoặc giảm: mũi tên cho hướng, màu cho tốt hay xấu. */
export function Trend({ direction, tone, title, children }: { direction: keyof typeof DIRECTIONS; tone: 'good' | 'bad' | 'neutral'; title?: string; children: ReactNode }) {
  const { label, Icon } = DIRECTIONS[direction];
  return (
    <span className={`og-cx-trend og-cx-trend--${tone}`} title={title}>
      {Icon && <Icon size={14} />}
      <span className="og-sr-only">{label} </span>
      {children}
    </span>
  );
}

/** Số liệu phụ chỉ hiện biểu tượng và giá trị; tên đầy đủ nằm ở chú giải khi rê chuột và cho trình đọc màn hình. */
export function StatMeta({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <span className="og-cx-meta" title={label}>
      <span aria-hidden="true">{icon}</span>
      {children}
      <span className="og-sr-only"> {label}</span>
    </span>
  );
}

/** Thẻ một chỉ số: biểu tượng màu, giá trị lớn, mức tăng giảm và số liệu phụ. */
export function StatCard({ label, value, hint, icon, trend, tone = 'primary' }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: ReactNode; trend?: ReactNode; tone?: StatTone }) {
  return (
    <article className={`og-cx-stat og-cx-stat--${tone}`}>
      <header>
        {icon && <span className="og-cx-stat__icon" aria-hidden="true">{icon}</span>}
        <h3>{label}</h3>
      </header>
      <div className="og-cx-stat__value">
        <strong>{value}</strong>
        {trend}
      </div>
      {hint && <p>{hint}</p>}
    </article>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="og-cx-stats">{children}</div>;
}

/** Bố cục hàng đợi bên trái, chi tiết bên phải; xếp dọc trên màn hình hẹp. */
export function QueueLayout({ queue, detail }: { queue: ReactNode; detail: ReactNode }) {
  return (
    <div className="og-cx-split">
      {queue}
      {detail}
    </div>
  );
}

export function QueuePanel({ label, title, meta, footer, children }: { label: string; title: ReactNode; meta?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <aside className="og-cx-panel og-cx-queue" aria-label={label}>
      <div className="og-cx-queue__head">
        <strong>{title}</strong>
        {meta && <span>{meta}</span>}
      </div>
      {children}
      {footer && <div className="og-cx-queue__foot">{footer}</div>}
    </aside>
  );
}

export interface QueueItemProps {
  /** Tên đọc cho trình đọc màn hình; bỏ trống thì dùng nội dung của mục. */
  label?: string;
  title: string;
  time?: string;
  description?: ReactNode;
  extra?: ReactNode;
  icon?: ReactNode;
  /** Ô chọn hàng loạt, đặt ngoài nút để không lồng hai điều khiển. */
  checkbox?: ReactNode;
  selected?: boolean;
  onSelect: () => void;
}

export function QueueItem({ label, title, time, description, extra, icon, checkbox, selected, onSelect }: QueueItemProps) {
  return (
    <li className={`og-cx-item ${selected ? 'og-cx-item--selected' : ''}`}>
      {checkbox}
      <button type="button" aria-label={label} aria-current={selected || undefined} onClick={onSelect}>
        {icon && <span className="og-cx-item__icon" aria-hidden="true">{icon}</span>}
        <span className="og-cx-item__body">
          <span className="og-cx-item__top">
            <strong>{title}</strong>
            {time && <small>{time}</small>}
          </span>
          {description && <span>{description}</span>}
          {extra && <small>{extra}</small>}
        </span>
      </button>
    </li>
  );
}

/** Thanh hành động cuối khung chi tiết. */
export function DecisionBar({ note, children }: { note?: ReactNode; children: ReactNode }) {
  return (
    <div className="og-cx-decision">
      {note && <p>{note}</p>}
      <div>{children}</div>
    </div>
  );
}

export interface OptionCard<T extends string> {
  value: T;
  title: string;
  description?: string;
  disabled?: boolean;
}

/** Chọn một phương án quyết định; dùng radio gốc nên phím mũi tên và trình đọc màn hình hoạt động sẵn. */
export function OptionCards<T extends string>({ legend, options, value, onChange, disabled }: { legend: string; options: OptionCard<T>[]; value: T | null; onChange: (value: T) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <fieldset className="og-cx-options" disabled={disabled}>
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className={value === option.value ? 'is-selected' : undefined}>
          <input
            type="radio"
            name={id}
            value={option.value}
            checked={value === option.value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
            aria-describedby={option.description ? `${id}-${option.value}` : undefined}
            aria-label={option.title}
          />
          <span>
            <strong>{option.title}</strong>
            {option.description && <small id={`${id}-${option.value}`}>{option.description}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export interface DataColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  width?: string;
  align?: 'start' | 'end';
}

/** Bảng dữ liệu cuộn ngang trong khung riêng để trang không bị tràn. */
export function DataTable<T>({ caption, columns, rows, rowKey, isSelected }: { caption: string; columns: DataColumn<T>[]; rows: T[]; rowKey: (row: T) => string | number; isSelected?: (row: T) => boolean }) {
  return (
    <div className="og-cx-table" role="region" aria-label={caption} tabIndex={0}>
      <table>
        <caption className="og-sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" style={{ width: column.width, textAlign: column.align }}>{column.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={isSelected?.(row) ? 'is-selected' : undefined}>
              {columns.map((column) => (
                <td key={column.key} style={{ textAlign: column.align }}>{column.render(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Khung chi tiết: đầu trang có tiêu đề, trạng thái và thông tin phụ. */
export function DetailPanel({ label, title, badges, meta, aside, busy, panelRef, children }: { label: string; title: ReactNode; badges?: ReactNode; meta?: ReactNode; aside?: ReactNode; busy?: boolean; panelRef?: Ref<HTMLElement>; children: ReactNode }) {
  return (
    <article className="og-cx-panel og-cx-detail" aria-label={label} aria-busy={busy} ref={panelRef} tabIndex={panelRef ? -1 : undefined}>
      <header className="og-cx-detail__head">
        <div>
          <div className="og-cx-detail__title">
            <h2>{title}</h2>
            {badges}
          </div>
          {meta && <p>{meta}</p>}
        </div>
        {aside}
      </header>
      {children}
    </article>
  );
}

export function DetailSection({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="og-cx-section">
      <h3>{title}</h3>
      {note && <p className="og-cx-note">{note}</p>}
      {children}
    </section>
  );
}

export function InfoList({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="og-cx-info">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface TimelineEntry {
  key: string | number;
  title: ReactNode;
  meta?: ReactNode;
  note?: ReactNode;
}

export function Timeline({ items }: { items: TimelineEntry[] }) {
  return (
    <ol className="og-cx-timeline">
      {items.map((item) => (
        <li key={item.key}>
          <strong>{item.title}</strong>
          {item.meta && <small>{item.meta}</small>}
          {item.note && <p>{item.note}</p>}
        </li>
      ))}
    </ol>
  );
}

/** Ô nhập lý do hoặc nội dung xử lý, có đếm ký tự. */
export function ReasonField({ id, label, value, onChange, maxLength, placeholder, hint, required, autoFocus, disabled }: { id: string; label: string; value: string; onChange: (value: string) => void; maxLength: number; placeholder?: string; hint?: string; required?: boolean; autoFocus?: boolean; disabled?: boolean }) {
  return (
    <div className="og-cx-reason">
      <label htmlFor={id}>{label}{required && <span> (bắt buộc)</span>}</label>
      <textarea id={id} rows={4} maxLength={maxLength} value={value} placeholder={placeholder} autoFocus={autoFocus} disabled={disabled} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} />
      <div id={`${id}-hint`}>
        <span>{hint}</span>
        <span>{value.length}/{maxLength}</span>
      </div>
    </div>
  );
}
