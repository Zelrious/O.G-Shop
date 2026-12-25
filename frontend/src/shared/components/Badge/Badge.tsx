import React, { HTMLAttributes } from 'react';
import { Icon } from '../Icon/Icon';

export type BadgeVariant =
  | 'success' | 'warning' | 'danger' | 'info'
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'seller'
  | 'buyer'
  | 'neutral'
  | 'draft'
  | 'active'
  | 'hidden'
  | 'reserved'
  | 'sold';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: React.ReactNode;
}

export const Badge: React.FC<BadgeProps> = ({ variant = 'neutral', children, className = '', ...props }) => {
  return (
    <span className={`og-badge og-badge--${variant} ${className}`} {...props}>
      {(variant === 'verified' || variant === 'seller') && <Icon name="tick" size={14} />}
      {children}
    </span>
  );
};
