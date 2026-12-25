import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ForgotPasswordPage } from './ForgotPasswordPage';
import { authApi } from '../features/auth/authApi';

vi.mock('../features/auth/authApi', () => ({
  authApi: {
    startReset: vi.fn(),
    verifyReset: vi.fn(),
    finishReset: vi.fn(),
    cancelChallenge: vi.fn(),
    resendChallenge: vi.fn(),
  },
  AuthRequestError: class AuthRequestError extends Error {},
}));

describe('ForgotPasswordPage Split-Screen', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders flush split-card layout with shared visual panel and 05a email reset form', () => {
    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>
    );

    expect(screen.getAllByText(/Quên thì/).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Khôi phục mật khẩu' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Địa chỉ Email/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gửi mã đặt lại mật khẩu' })).toBeInTheDocument();
  });

  it('transitions from 05a email -> 05b OTP -> 05c reset password with 3-item checklist', async () => {
    vi.mocked(authApi.startReset).mockResolvedValue({
      status: 'OTP_REQUIRED',
      challengeId: 'reset-challenge-1',
      purpose: 'PASSWORD_RESET',
      email: 'user@example.com',
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      resendAt: new Date(Date.now() - 1000).toISOString(),
      attemptsRemaining: 5,
    });
    vi.mocked(authApi.verifyReset).mockResolvedValue({
      status: 'RESET_READY',
      challengeId: 'reset-challenge-1',
      purpose: 'PASSWORD_RESET',
      email: 'user@example.com',
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      resendAt: new Date(Date.now() - 1000).toISOString(),
      attemptsRemaining: 5,
    });

    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/^Địa chỉ Email/), { target: { value: 'user@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã đặt lại mật khẩu' }));

    await screen.findByRole('heading', { name: 'Xác thực mã OTP' });
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Mã OTP/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác thực mã' }));

    await screen.findByRole('heading', { name: 'Thiết lập mật khẩu mới' });
    expect(screen.getByText('Ít nhất 8 ký tự (không chỉ gồm khoảng trắng)')).toBeInTheDocument();
    expect(screen.getByText('Không trùng với mật khẩu cũ')).toBeInTheDocument();
    expect(screen.getByText('Xác nhận mật khẩu trùng khớp')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu mật khẩu mới' })).toBeInTheDocument();
  });
});
