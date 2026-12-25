import React from 'react';
import { Button } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';
import type { EkycStatus } from '../ekycApi';
import { getEkycExpiryState } from '../ekycExpiry';

interface EkycExpiryNoticeProps {
  status: Pick<EkycStatus, 'referenceExpiresAt' | 'referenceExpired'> | null | undefined;
  onRenew: () => void;
  isLoading?: boolean;
}

/** Báo Người bán eKYC sắp hết hạn hoặc đã hết hạn, kèm nút làm lại. */
export const EkycExpiryNotice: React.FC<EkycExpiryNoticeProps> = ({ status, onRenew, isLoading = false }) => {
  const state = getEkycExpiryState(status);
  if (!state) return null;
  const date = state.expiresAt.toLocaleDateString('vi-VN');
  return (
    <div className={`og-notice og-notice--${state.kind === 'expired' ? 'danger' : 'warning'}`} role="alert">
      <Icon name="shield" size={18} />
      <p>
        <strong>{state.kind === 'expired' ? `Xác minh danh tính đã hết hạn ngày ${date}.` : `Xác minh danh tính hết hạn ngày ${date}, còn ${state.daysLeft} ngày.`}</strong>{' '}
        {state.kind === 'expired' ? 'Tin đăng đang tạm ngưng bán. Làm lại với đúng CCCD đã đăng ký, tin sẽ hiện lại sau khi được duyệt.' : 'Sau ngày này tin đăng tạm ngưng bán cho tới khi bạn làm lại.'}
      </p>
      <Button size="sm" variant={state.kind === 'expired' ? 'primary' : 'outline'} onClick={onRenew} isLoading={isLoading}>Xác minh lại</Button>
    </div>
  );
};
