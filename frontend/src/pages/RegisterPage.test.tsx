import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { RegisterPage } from './RegisterPage';

const auth = vi.hoisted(() => ({ register: vi.fn(), verifyRegistration: vi.fn() }));
vi.mock('../features/auth/components/GoogleSignInButton', () => ({ GoogleSignInButton: () => null }));
vi.mock('../features/auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../features/auth/authApi', () => ({
  authApi: { resendRegistration: vi.fn(), cancelRegistration: vi.fn() },
}));

describe('Lawful UI registration', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders the account split card by default', () => {
    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    );

    // Account screen content (no seller opt-in checkbox on Screen 01)
    expect(screen.getByRole('heading', { name: 'Tạo tài khoản của bạn' })).toBeInTheDocument();
    expect(screen.getByText('Bắt đầu mua bán đồ cũ an toàn và tích điểm cùng O.G Shop')).toBeInTheDocument();
    expect(screen.getByLabelText(/Họ và tên/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Số điện thoại/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Mua và bán hàng')).not.toBeInTheDocument();

    // The shared navigation and image remain part of the account card.
    expect(screen.getByTitle(/Old but Gold/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đóng đăng ký' })).toBeInTheDocument();
  });

  it('shows post-OTP seller onboarding prompt after email verification', async () => {
    auth.register.mockResolvedValue({
      status: 'OTP_REQUIRED',
      challengeId: 'reg-1',
      email: 'buyer@example.com',
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      resendAt: new Date(Date.now() - 1000).toISOString(),
      attemptsRemaining: 5,
    });
    auth.verifyRegistration.mockResolvedValue({
      user: { userId: 1, email: 'buyer@example.com', fullName: 'Buyer User', roles: ['BUYER'], createdAt: '2026-10-10' },
      accessToken: 'tok',
      expiresIn: 900,
      nextStep: 'PROFILE',
      awardedCoins: 3000,
    });

    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: 'Buyer User' } });
    fireEvent.change(screen.getByLabelText(/Địa chỉ Email/), { target: { value: 'buyer@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Số điện thoại/), { target: { value: '0901234567' } });
    fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Password123@' } });
    fireEvent.change(screen.getByLabelText(/Xác nhận mật khẩu/), { target: { value: 'Password123@' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));

    const otpInput = await screen.findByLabelText(/Mã xác thực email/);
    fireEvent.change(otpInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' }));

    expect(await screen.findByRole('heading', { name: 'Bạn có muốn đăng ký bán hàng?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đăng ký bán hàng ngay' })).toBeInTheDocument();
  });
});
