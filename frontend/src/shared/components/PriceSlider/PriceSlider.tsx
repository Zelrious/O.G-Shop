import type { CSSProperties } from 'react';
import { PriceTag } from '../PriceTag/PriceTag';
import './PriceSlider.css';

interface PriceSliderProps {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** Chữ trên thẻ giá, cũng là giá trị mà trình đọc màn hình đọc. */
  valueText: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/** Thanh kéo có thẻ giá chạy theo tay kéo; phím trái, phải đổi từng nấc. */
export function PriceSlider({ label, min, max, step, value, valueText, disabled, onChange }: PriceSliderProps) {
  const position = max > min ? (value - min) / (max - min) : 1;
  return (
    <div className="og-price-slider" style={{ '--at': position } as CSSProperties}>
      <span className="og-price-slider__tag" aria-hidden="true"><PriceTag>{valueText}</PriceTag></span>
      <input type="range" aria-label={label} aria-valuetext={valueText} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
}
