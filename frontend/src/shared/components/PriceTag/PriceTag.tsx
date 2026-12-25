import type { ReactNode } from 'react';
import './PriceTag.css';

interface PriceTagProps {
  size?: 'sm' | 'md' | 'lg';
  /** agreed: giá đã thỏa thuận riêng cho người xem; muted: món đã hết hàng. */
  tone?: 'default' | 'agreed' | 'muted';
  className?: string;
  children: ReactNode;
}

/** Thẻ giá v3: đầu thẻ có lỗ xỏ dây, thân thẻ chứa giá hoặc một câu ngắn. */
export function PriceTag({ size = 'md', tone = 'default', className = '', children }: PriceTagProps) {
  return (
    <span className={`og-price-tag og-price-tag--${size} og-price-tag--${tone} ${className}`.trim()}>
      <svg className="og-price-tag__head" viewBox="0 0 34 68" aria-hidden="true" focusable="false">
        <path fillRule="evenodd" d="M34 0H27.2L0 21.76V46.24L27.2 68H34V0ZM17.68 27.2a6.8 6.8 0 1 0 0 13.6 6.8 6.8 0 0 0 0-13.6Z" />
      </svg>
      <span className="og-price-tag__body">{children}</span>
    </span>
  );
}
