import React from 'react';
import { Alert, Button } from '../../../shared/components';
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
    <Alert type={state.kind === 'expired' ? 'danger' : 'warning'}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <strong>
          {state.kind === 'expired'
            ? `Xác thực danh tính (eKYC) đã hết hạn ngày ${date}`
            : `eKYC sẽ hết hạn ngày ${date} (còn ${state.daysLeft} ngày)`}
        </strong>
        <span style={{ fontSize: '0.9rem' }}>
          {state.kind === 'expired'
            ? 'Tin đăng của bạn đang tạm ngưng bán và bạn chưa đăng được tin mới. Làm lại eKYC với đúng CCCD đã đăng ký; sau khi KTV duyệt, tin sẽ tự hiện lại trên chợ.'
            : 'Sau ngày này tin đăng sẽ tạm ngưng bán cho tới khi bạn làm lại eKYC. Hãy làm lại sớm để không bị gián đoạn.'}
        </span>
        <div>
          <Button variant={state.kind === 'expired' ? 'primary' : 'outline'} onClick={onRenew} isLoading={isLoading}>
            Làm lại eKYC
          </Button>
        </div>
      </div>
    </Alert>
  );
};
