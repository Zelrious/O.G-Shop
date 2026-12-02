import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../../auth/context';
import type { AuthContextType, UserRole } from '../../auth/types';
import { profileApi } from '../index';
import { SecurityTab } from './SecurityTab';

vi.mock('../../verification/components/QuickFaceAuthModal', () => ({
  QuickFaceAuthModal: ({
    isOpen,
    onSuccess,
    onClose,
  }: {
    isOpen: boolean;
    onSuccess: (id: string) => void;
    onClose: () => void;
  }) =>
    isOpen ? (
      <div data-testid="mock-quick-face-modal">
        <button type="button" data-testid="mock-face-success" onClick={() => onSuccess('face-result-new')}>
          Pass Face Auth
        </button>
        <button type="button" data-testid="mock-face-close" onClick={onClose}>
          Close Face Auth
        </button>
      </div>
    ) : null,
}));

const makeAuth = (roles: UserRole[]): AuthContextType => ({
  user: {
    userId: 10,
    email: 'buyer@example.test',
    fullName: 'Buyer Test',
    roles,
    createdAt: '2026-01-01T00:00:00Z',
  },
  isAuthenticated: true,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  reloadCurrentUser: vi.fn(),
});

describe('SecurityTab (UC09 Email 2FA)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('guides Buyer without valid eKYC to /verification/ekyc and disables 2FA toggle', async () => {
    vi.spyOn(profileApi, 'getTwoFactorStatus').mockResolvedValue({
      enabled: false,
      maskedEmail: 'bu***@example.test',
      hasValidEkyc: false,
      hasValidFaceAuth: false,
    });

    render(
      <AuthContext.Provider value={makeAuth(['BUYER'])}>
        <MemoryRouter>
          <SecurityTab />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(await screen.findByTestId('twofa-ekyc-guide')).toBeInTheDocument();
    expect(screen.getByTestId('twofa-status-badge')).toHaveTextContent('Đang tắt');
    expect(screen.getByTestId('twofa-toggle-btn')).toBeDisabled();
  });

  it('enables 2FA via QuickFaceAuthModal + OTP, handles wrong OTP & cancel, then disables 2FA reusing valid face auth', async () => {
    vi.spyOn(profileApi, 'getTwoFactorStatus').mockResolvedValue({
      enabled: false,
      maskedEmail: 'bu***@example.test',
      hasValidEkyc: true,
      hasValidFaceAuth: false,
    });
    const requestOtpSpy = vi.spyOn(profileApi, 'requestTwoFactorOtp').mockResolvedValueOnce({
      challengeId: 'ch-enable-1',
      targetEnabled: true,
      maskedEmail: 'bu***@example.test',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      resendAt: new Date(Date.now() - 1000).toISOString(),
      attemptsRemaining: 5,
    });
    const confirmSpy = vi
      .spyOn(profileApi, 'confirmTwoFactorChange')
      .mockRejectedValueOnce(new Error('Mã xác thực OTP không đúng.'))
      .mockResolvedValueOnce({
        enabled: true,
        maskedEmail: 'bu***@example.test',
        hasValidEkyc: true,
        hasValidFaceAuth: true,
        validQuickAuthResultId: 'face-result-new',
      });
    const cancelSpy = vi.spyOn(profileApi, 'cancelTwoFactorOtp').mockResolvedValue(undefined);

    render(
      <AuthContext.Provider value={makeAuth(['BUYER', 'SELLER'])}>
        <MemoryRouter>
          <SecurityTab />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    // 1. Click enable -> opens QuickFaceAuthModal -> pass -> requests OTP
    fireEvent.click(await screen.findByTestId('twofa-toggle-btn'));
    expect(screen.getByTestId('mock-quick-face-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mock-face-success'));

    await waitFor(() =>
      expect(requestOtpSpy).toHaveBeenCalledWith({
        targetEnabled: true,
        quickAuthResultId: 'face-result-new',
      })
    );
    expect(await screen.findByTestId('twofa-otp-form')).toBeInTheDocument();

    // 2. Wrong OTP shows error and keeps form open
    fireEvent.change(screen.getByTestId('twofa-otp-input'), { target: { value: '000000' } });
    fireEvent.click(screen.getByTestId('twofa-confirm-btn'));
    expect(await screen.findByText('Mã xác thực OTP không đúng.')).toBeInTheDocument();
    expect(screen.getByTestId('twofa-status-badge')).toHaveTextContent('Đang tắt');

    // 3. Correct OTP enables 2FA
    fireEvent.change(screen.getByTestId('twofa-otp-input'), { target: { value: '123456' } });
    fireEvent.click(screen.getByTestId('twofa-confirm-btn'));
    await waitFor(() => expect(screen.getByTestId('twofa-status-badge')).toHaveTextContent('Đang bật'));
    expect(confirmSpy).toHaveBeenLastCalledWith({
      targetEnabled: true,
      quickAuthResultId: 'face-result-new',
      challengeId: 'ch-enable-1',
      code: '123456',
    });

    // 4. Click disable -> reuses validQuickAuthResultId directly (no modal) -> then cancel!
    requestOtpSpy.mockResolvedValueOnce({
      challengeId: 'ch-disable-1',
      targetEnabled: false,
      maskedEmail: 'bu***@example.test',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      resendAt: new Date(Date.now() + 60_000).toISOString(),
      attemptsRemaining: 5,
    });
    fireEvent.click(screen.getByTestId('twofa-toggle-btn'));
    await waitFor(() =>
      expect(requestOtpSpy).toHaveBeenLastCalledWith({
        targetEnabled: false,
        quickAuthResultId: 'face-result-new',
      })
    );
    await waitFor(() => expect(screen.getByTestId('twofa-resend-btn')).toBeDisabled());
    fireEvent.click(screen.getByTestId('twofa-cancel-btn'));
    await waitFor(() => expect(cancelSpy).toHaveBeenCalledWith('ch-disable-1'));
    expect(screen.queryByTestId('twofa-otp-form')).not.toBeInTheDocument();
    expect(screen.getByTestId('twofa-status-badge')).toHaveTextContent('Đang bật');
  });

  it('hides 2FA controls and does not query API for KTV/Admin accounts', () => {
    const statusSpy = vi.spyOn(profileApi, 'getTwoFactorStatus');
    render(
      <AuthContext.Provider value={makeAuth(['KTV'])}>
        <MemoryRouter>
          <SecurityTab />
        </MemoryRouter>
      </AuthContext.Provider>
    );
    expect(statusSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/chỉ áp dụng cho tài khoản Người mua và Người bán/i)).toBeInTheDocument();
  });
});
