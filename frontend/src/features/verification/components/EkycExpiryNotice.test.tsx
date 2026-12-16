import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EkycExpiryNotice } from './EkycExpiryNotice';
import { getEkycExpiryState } from '../ekycExpiry';

const now = new Date('2026-12-15T00:00:00Z');
const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();

describe('TASK-0158 eKYC expiry state', () => {
  it('is silent while more than 14 days remain or no expiry is known', () => {
    expect(getEkycExpiryState({ referenceExpiresAt: inDays(30), referenceExpired: false }, now)).toBeNull();
    expect(getEkycExpiryState({ referenceExpiresAt: null, referenceExpired: false }, now)).toBeNull();
    expect(getEkycExpiryState(null, now)).toBeNull();
  });

  it('warns within 14 days and reports expiry from either the flag or the date', () => {
    expect(getEkycExpiryState({ referenceExpiresAt: inDays(3), referenceExpired: false }, now))
      .toMatchObject({ kind: 'expiring', daysLeft: 3 });
    expect(getEkycExpiryState({ referenceExpiresAt: inDays(-1), referenceExpired: false }, now))
      .toMatchObject({ kind: 'expired' });
    expect(getEkycExpiryState({ referenceExpiresAt: inDays(5), referenceExpired: true }, now))
      .toMatchObject({ kind: 'expired' });
  });

  it('renders the expired notice with a renew action', () => {
    const onRenew = vi.fn();
    render(<EkycExpiryNotice status={{ referenceExpiresAt: '2020-01-01T00:00:00Z', referenceExpired: true }} onRenew={onRenew} />);
    expect(screen.getByText(/đã hết hạn/)).toBeInTheDocument();
    expect(screen.getByText(/tạm ngưng bán/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Làm lại eKYC' }));
    expect(onRenew).toHaveBeenCalledTimes(1);
  });
});
