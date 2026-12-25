import { Icon } from '../Icon/Icon';
import './QuantityStepper.css';

interface QuantityStepperProps {
  value: number;
  max?: number | null;
  /** Tên món, để nút tăng và giảm đọc đủ nghĩa. */
  itemLabel: string;
  disabled?: boolean;
  valueTestId?: string;
  onChange: (value: number) => void;
}

export function QuantityStepper({ value, max, itemLabel, disabled, valueTestId, onChange }: QuantityStepperProps) {
  return (
    <div className="og-stepper" role="group" aria-label={`Số lượng ${itemLabel}`}>
      <button type="button" aria-label={`Giảm số lượng ${itemLabel}`} disabled={disabled || value <= 1} onClick={() => onChange(value - 1)}><Icon name="minus" size={16} /></button>
      <span aria-live="polite" data-testid={valueTestId}>{value}</span>
      <button type="button" aria-label={`Tăng số lượng ${itemLabel}`} disabled={disabled || (max != null && value >= max)} onClick={() => onChange(value + 1)}><Icon name="plus" size={16} /></button>
    </div>
  );
}
