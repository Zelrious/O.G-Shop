import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RegisterForm } from './RegisterForm';
import { authApi, AuthRequestError } from '../authApi';
import { acceptsNewPassword } from '../passwordPolicy';
import type { RegistrationChallenge, RegistrationCompletion } from '../types';

const auth = vi.hoisted(() => ({
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  reloadCurrentUser: vi.fn(),
}));
const profileApiMock = vi.hoisted(() => ({
  createAddress: vi.fn(),
  updateBankAccount: vi.fn(),
  getProvinces: vi.fn(),
  getDistricts: vi.fn(),
  getWards: vi.fn(),
}));
const sellerSettingsApiMock = vi.hoisted(() => ({
  updateSettings: vi.fn(),
}));
vi.mock('./GoogleSignInButton', () => ({ GoogleSignInButton: () => null }));
vi.mock('../useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../profile/profileApi', () => ({ profileApi: profileApiMock }));
vi.mock('../../seller/sellerSettingsApi', () => ({ sellerSettingsApi: sellerSettingsApiMock }));
vi.mock('../authApi', async importOriginal => ({
  ...await importOriginal<typeof import('../authApi')>(),
  authApi: { resendRegistration: vi.fn(), cancelRegistration: vi.fn() },
}));
const pending = (): RegistrationChallenge => ({ status: 'OTP_REQUIRED', challengeId: 'first',
  email: 'buyer@example.invalid', expiresAt: new Date(Date.now() + 300000).toISOString(),
  resendAt: new Date(Date.now() - 1000).toISOString(), attemptsRemaining: 5 });
const completed: RegistrationCompletion = { user: { userId: 1, email: 'buyer@example.invalid',
  fullName: 'Buyer', roles: ['BUYER'], createdAt: '2026-10-10' }, accessToken: 'fixture', expiresIn: 900,
  nextStep: 'PROFILE', awardedCoins: 3000 };
function enterBuyer(password = 'Password123@', phone = '0901234567') {
  fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: 'Buyer' } });
  fireEvent.change(screen.getByLabelText(/Địa chỉ Email/), { target: { value: 'buyer@example.invalid' } });
  fireEvent.change(screen.getByLabelText(/^Số điện thoại/), { target: { value: phone } });
  fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: password } });
  fireEvent.change(screen.getByLabelText(/Xác nhận mật khẩu/), { target: { value: password } });
}
async function completeOtpToSellerPrompt() {
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
  const code = await screen.findByLabelText(/Mã xác thực email/);
  fireEvent.change(code, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' }));
  await screen.findByRole('heading', { name: 'Bạn có muốn đăng ký bán hàng?' });
}
beforeEach(() => {
  vi.resetAllMocks();
  auth.register.mockResolvedValue(pending());
  auth.verifyRegistration.mockResolvedValue(completed);
  auth.reloadCurrentUser.mockResolvedValue(undefined);
  profileApiMock.createAddress.mockResolvedValue({ id: 42 });
  profileApiMock.getProvinces.mockResolvedValue([]);
  profileApiMock.getDistricts.mockResolvedValue([]);
  profileApiMock.getWards.mockResolvedValue([]);
  sellerSettingsApiMock.updateSettings.mockResolvedValue({});
  profileApiMock.updateBankAccount.mockResolvedValue({});
});
afterEach(() => vi.useRealTimers());
describe('email registration', () => {
  it('shows the server wait on the confirm form and allows retry only after it expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-11T00:00:00Z'));
    auth.register.mockRejectedValueOnce(new AuthRequestError('Vui lòng chờ trước khi gửi mã mới.', 'OTP_RESEND_TOO_SOON', 60));
    render(<RegisterForm />);
    enterBuyer();
    // Time spent filling the form must not inflate the server's 60-second wait.
    await act(async () => { vi.advanceTimersByTime(120000); });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    const send = screen.getByRole('button', { name: 'Gửi mã xác thực' });
    const form = send.closest('form')!;
    await act(async () => { fireEvent.click(send); });
    expect(screen.getByRole('timer')).toHaveTextContent('Bạn có thể gửi lại mã sau 60 giây.');
    expect(send).toBeDisabled();
    expect(screen.getByText('buyer@example.invalid')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Mã xác thực email/)).not.toBeInTheDocument();
    await act(async () => { fireEvent.submit(form); });
    expect(auth.register).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByRole('timer')).toHaveTextContent('59 giây');
    await act(async () => { vi.advanceTimersByTime(59000); });
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(send).toBeEnabled();
    await act(async () => { fireEvent.click(send); });
    expect(auth.register).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText(/Mã xác thực email/)).toBeInTheDocument();
  });

  it('keeps OTP verification available while waiting after a successful send and a 429 resend', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-11T00:00:00Z'));
    auth.register.mockResolvedValue({ ...pending(), resendAt: new Date(Date.now() + 60000).toISOString() });
    vi.mocked(authApi.resendRegistration)
      .mockRejectedValueOnce(new AuthRequestError('Vui lòng chờ trước khi gửi mã mới.', 'OTP_RESEND_TOO_SOON', 30))
      .mockResolvedValue({ ...pending(), challengeId: 'replacement' });
    render(<RegisterForm />);
    enterBuyer();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' })); });
    expect(screen.getByRole('button', { name: 'Gửi lại sau 60 giây' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' })).toBeEnabled();
    await act(async () => { vi.advanceTimersByTime(60000); });
    fireEvent.change(screen.getByLabelText(/Mã xác thực email/), { target: { value: '123456' } });
    await act(async () => { fireEvent.click(screen.getByText('Gửi lại mã')); });
    expect(screen.getByRole('button', { name: 'Gửi lại sau 30 giây' })).toBeDisabled();
    expect(screen.getByLabelText(/Mã xác thực email/)).toHaveValue('123456');
    expect(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' })).toBeEnabled();
    await act(async () => { vi.advanceTimersByTime(30000); });
    await act(async () => { fireEvent.click(screen.getByText('Gửi lại mã')); });
    expect(authApi.resendRegistration).toHaveBeenCalledTimes(2);
    expect(authApi.resendRegistration).toHaveBeenLastCalledWith('first');
    expect(screen.getByLabelText(/Mã xác thực email/)).toHaveValue('');
  });

  it('requires phone number, creates buyer account at OTP, and completes via seller prompt later option', async () => {
    const success = vi.fn();
    render(<RegisterForm onSuccess={success} />);
    fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: 'Buyer' } });
    fireEvent.change(screen.getByLabelText(/Địa chỉ Email/), { target: { value: 'buyer@example.invalid' } });
    fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Password123@' } });
    fireEvent.change(screen.getByLabelText(/Xác nhận mật khẩu/), { target: { value: 'Password123@' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    expect(screen.getByText('Vui lòng nhập số điện thoại.')).toBeInTheDocument();
    expect(auth.register).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^Số điện thoại/), { target: { value: '0901 234 567' } });
    await completeOtpToSellerPrompt();
    expect(auth.register).toHaveBeenCalledWith(expect.objectContaining({ accountType: 'BUYER', phoneNumber: '0901234567' }));
    expect(auth.verifyRegistration).toHaveBeenCalledWith('first', '123456');
    expect(success).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Để sau, bắt đầu mua sắm' }));
    expect(success).toHaveBeenCalledWith(completed);
  });

  it('keeps pending state on incorrect code and verifies only the new challenge after resend', async () => {
    const success = vi.fn();
    auth.verifyRegistration.mockRejectedValueOnce(new AuthRequestError('Mã không đúng', 'OTP_INVALID'));
    vi.mocked(authApi.resendRegistration).mockResolvedValue({ ...pending(), challengeId: 'replacement' });
    render(<RegisterForm onSuccess={success} />);
    enterBuyer();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    const code = await screen.findByLabelText(/Mã xác thực email/);
    fireEvent.change(code, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' }));
    await screen.findByText('Mã không đúng');
    expect(success).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Gửi lại mã'));
    await waitFor(() => expect(code).toHaveValue(''));
    fireEvent.change(code, { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' }));
    await waitFor(() => expect(auth.verifyRegistration).toHaveBeenLastCalledWith('replacement', '654321'));
  });

  it('cancels without creating session and clears plaintext password inputs', async () => {
    vi.mocked(authApi.cancelRegistration).mockResolvedValue();
    const success = vi.fn();
    render(<RegisterForm onSuccess={success} />);
    enterBuyer();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    await screen.findByLabelText(/Mã xác thực email/);
    fireEvent.click(screen.getByText('Hủy đăng ký'));
    await screen.findByText('Đã hủy đăng ký. Chưa có tài khoản được tạo.');
    expect(authApi.cancelRegistration).toHaveBeenCalledWith('first');
    expect(screen.getByLabelText(/^Mật khẩu/)).toHaveValue('');
    expect(screen.getByLabelText(/Xác nhận mật khẩu/)).toHaveValue('');
    expect(auth.verifyRegistration).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });

  it('completes post-OTP seller onboarding across 03 -> 04 address -> bank and saves settings', async () => {
    const success = vi.fn();
    render(<RegisterForm onSuccess={success} />);
    enterBuyer();
    await completeOtpToSellerPrompt();

    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký bán hàng ngay' }));
    expect(screen.getByRole('heading', { name: 'Thiết lập địa chỉ lấy hàng' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Tên cửa hàng/), { target: { value: 'Test Store' } });
    fireEvent.change(screen.getByLabelText(/Số điện thoại liên hệ/), { target: { value: '0914 405 241' } });
    const pickup = within(screen.getByRole('group', { name: 'Địa chỉ lấy hàng' }));
    for (const [label, value] of [['Tỉnh / Thành phố', 'TP. Hồ Chí Minh'], ['Quận / Huyện', 'Quận 1'], ['Phường / Xã', 'Phường Bến Nghé'], ['Địa chỉ chi tiết', '12 Lê Lợi']]) {
      fireEvent.change(pickup.getByLabelText(new RegExp(label)), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục →' }));

    expect(screen.getByRole('heading', { name: 'Thiết lập tài khoản ngân hàng' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Ngân hàng/), { target: { value: 'Vietcombank' } });
    fireEvent.change(screen.getByLabelText(/Số tài khoản ngân hàng/), { target: { value: '123456789' } });
    fireEvent.change(screen.getByLabelText(/Tên chủ tài khoản/), { target: { value: 'NGUYEN VAN A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất đăng ký bán hàng' }));

    await waitFor(() => expect(success).toHaveBeenCalledWith(expect.objectContaining({ nextStep: 'SELLER_VERIFICATION' })));
    expect(profileApiMock.createAddress).toHaveBeenCalledTimes(1);
    expect(sellerSettingsApiMock.updateSettings).toHaveBeenCalledWith({
      storeName: 'Test Store',
      contactPhone: '0914405241',
      pickupAddressId: 42,
      returnAddressId: 42,
    });
    expect(profileApiMock.updateBankAccount).toHaveBeenCalledWith({
      bankName: 'Vietcombank',
      bankAccountNumber: '123456789',
      bankAccountHolder: 'NGUYEN VAN A',
    });
  });

  it('shows validation error when passwords do not match and prevents transition', () => {
    render(<RegisterForm />);
    fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: 'Test User' } });
    fireEvent.change(screen.getByLabelText(/Địa chỉ Email/), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Số điện thoại/), { target: { value: '0901234567' } });
    fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Password123@' } });
    fireEvent.change(screen.getByLabelText(/Xác nhận mật khẩu/), { target: { value: 'Mismatch123@' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    expect(screen.getByText('Xác nhận mật khẩu không khớp.')).toBeInTheDocument();
    expect(auth.register).not.toHaveBeenCalled();
  });

  it('toggles password visibility with accessible button', () => {
    render(<RegisterForm />);
    const passwordInput = screen.getByLabelText(/^Mật khẩu/);
    expect(passwordInput).toHaveAttribute('type', 'password');
    const toggleButtons = screen.getAllByLabelText('Hiện mật khẩu');
    fireEvent.click(toggleButtons[0]);
    expect(passwordInput).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByLabelText('Ẩn mật khẩu'));
    expect(passwordInput).toHaveAttribute('type', 'password');
  });

  it('blocks passwords longer than the BCrypt UTF-8 limit', () => {
    render(<RegisterForm />);
    enterBuyer('ắ'.repeat(25));
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    expect(auth.register).not.toHaveBeenCalled();
    expect(acceptsNewPassword('ắ'.repeat(24))).toBe(true);
    expect(acceptsNewPassword('ắ'.repeat(25))).toBe(false);
  });

  it('allows returning from email verification confirmation without calling register API', () => {
    render(<RegisterForm />);
    enterBuyer();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    expect(screen.getByText('buyer@example.invalid')).toBeInTheDocument();
    expect(auth.register).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại sửa thông tin' }));
    expect(screen.getByLabelText(/Địa chỉ Email/)).toHaveValue('buyer@example.invalid');
    expect(auth.register).not.toHaveBeenCalled();
  });
});

