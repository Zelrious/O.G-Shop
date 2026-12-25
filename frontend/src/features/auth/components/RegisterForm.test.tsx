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
  updateAddress: vi.fn(),
  getProfile: vi.fn(),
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
function fillPickup(detail = '12 Lê Lợi') {
  const pickup = within(screen.getByRole('group', { name: 'Địa chỉ lấy hàng' }));
  for (const [label, value] of [['Tỉnh / Thành phố', 'TP. Hồ Chí Minh'], ['Quận / Huyện', 'Quận 1'], ['Phường / Xã', 'Phường Bến Nghé'], ['Địa chỉ chi tiết', detail]]) {
    fireEvent.change(pickup.getByLabelText(new RegExp(label)), { target: { value } });
  }
}
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
const finish = () => fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất đăng ký bán hàng' }));
async function openBankStep(onSuccess = vi.fn()) {
  render(<RegisterForm onSuccess={onSuccess} />);
  enterBuyer();
  await completeOtpToSellerPrompt();
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký bán hàng ngay' }));
  fillPickup();
  next();
  fireEvent.change(screen.getByLabelText(/^Ngân hàng/), { target: { value: 'Vietcombank' } });
  fireEvent.change(screen.getByLabelText(/Số tài khoản ngân hàng/), { target: { value: '123456789' } });
  fireEvent.change(screen.getByLabelText(/Tên chủ tài khoản/), { target: { value: 'NGUYEN VAN A' } });
  return onSuccess;
}
beforeEach(() => {
  vi.resetAllMocks();
  auth.register.mockResolvedValue(pending());
  auth.verifyRegistration.mockResolvedValue(completed);
  auth.reloadCurrentUser.mockResolvedValue(undefined);
  profileApiMock.createAddress.mockResolvedValue({ id: 42 });
  profileApiMock.updateAddress.mockResolvedValue({ id: 42 });
  profileApiMock.getProfile.mockResolvedValue({ bankName: null, bankAccountHolder: null, bankAccountNumberMasked: null });
  profileApiMock.getProvinces.mockResolvedValue([]);
  profileApiMock.getDistricts.mockResolvedValue([]);
  profileApiMock.getWards.mockResolvedValue([]);
  sellerSettingsApiMock.updateSettings.mockResolvedValue({});
  profileApiMock.updateBankAccount.mockResolvedValue({});
});
afterEach(() => vi.useRealTimers());
// Nút trong bước; nút mũi tên ở đầu thẻ cũng tên "Quay lại".
const stepBack = () => screen.getAllByRole('button', { name: 'Quay lại' }).at(-1)!;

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
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));

    expect(screen.getByRole('heading', { name: 'Thiết lập tài khoản ngân hàng' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Ngân hàng/), { target: { value: 'Vietcombank' } });
    fireEvent.change(screen.getByLabelText(/Số tài khoản ngân hàng/), { target: { value: '123456789' } });
    fireEvent.change(screen.getByLabelText(/Tên chủ tài khoản/), { target: { value: 'NGUYEN VAN A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất đăng ký bán hàng' }));

    await waitFor(() => expect(success).toHaveBeenCalledWith(expect.objectContaining({ nextStep: 'SELLER_VERIFICATION' })));
    expect(profileApiMock.createAddress).toHaveBeenCalledTimes(1);
    // Số liên hệ riêng chỉ nằm ở địa chỉ lấy hàng; hotline vẫn theo số tài khoản.
    expect(profileApiMock.createAddress).toHaveBeenCalledWith(expect.objectContaining({ phoneNumber: '0914405241' }));
    expect(sellerSettingsApiMock.updateSettings).toHaveBeenCalledWith({
      storeName: 'Test Store',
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

describe('seller onboarding retries', () => {
  it('does not repeat finished steps when the bank step fails once', async () => {
    profileApiMock.updateBankAccount.mockRejectedValueOnce(new Error('Lỗi ngân hàng'));
    const success = await openBankStep();
    finish();
    await screen.findByText('Lỗi ngân hàng');
    finish();
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    expect(profileApiMock.createAddress).toHaveBeenCalledTimes(1);
    expect(sellerSettingsApiMock.updateSettings).toHaveBeenCalledTimes(1);
    expect(profileApiMock.updateBankAccount).toHaveBeenCalledTimes(2);
  });

  it('updates the saved address instead of creating another when it is edited after a failure', async () => {
    profileApiMock.updateBankAccount.mockRejectedValueOnce(new Error('Lỗi ngân hàng'));
    const success = await openBankStep();
    finish();
    await screen.findByText('Lỗi ngân hàng');
    fireEvent.click(stepBack());
    fillPickup('99 Nguyễn Huệ');
    next();
    finish();
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    expect(profileApiMock.createAddress).toHaveBeenCalledTimes(1);
    expect(profileApiMock.updateAddress).toHaveBeenCalledWith(42, expect.objectContaining({ detailAddress: '99 Nguyễn Huệ' }));
  });

  it('only reloads the session again when everything was already saved', async () => {
    auth.reloadCurrentUser.mockRejectedValueOnce(new Error('Mất kết nối'));
    const success = await openBankStep();
    finish();
    await screen.findByText('Mất kết nối');
    expect(screen.getByText(/Thông tin bán hàng đã được lưu/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Số tài khoản ngân hàng/)).toBeDisabled();
    expect(stepBack()).toBeDisabled();
    finish();
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    expect(profileApiMock.createAddress).toHaveBeenCalledTimes(1);
    expect(profileApiMock.updateBankAccount).toHaveBeenCalledTimes(1);
    expect(auth.reloadCurrentUser).toHaveBeenCalledTimes(2);
  });

  it('does not resend the bank account when the first response was lost but it was saved', async () => {
    profileApiMock.updateBankAccount.mockRejectedValueOnce(new Error('Failed to fetch'));
    const success = await openBankStep();
    finish();
    await screen.findByText('Failed to fetch');
    profileApiMock.getProfile.mockResolvedValue({ bankName: 'Vietcombank', bankAccountHolder: 'NGUYEN VAN A', bankAccountNumberMasked: '*****6789' });
    finish();
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    expect(profileApiMock.updateBankAccount).toHaveBeenCalledTimes(1);
  });

  it('keeps the account that was already saved when the user edits it after a lost response', async () => {
    profileApiMock.updateBankAccount.mockRejectedValueOnce(new Error('Failed to fetch'));
    const success = await openBankStep();
    finish();
    await screen.findByText('Failed to fetch');
    profileApiMock.getProfile.mockResolvedValue({ bankName: 'Vietcombank', bankAccountHolder: 'NGUYEN VAN A', bankAccountNumberMasked: '*****6789' });
    fireEvent.change(screen.getByLabelText(/Số tài khoản ngân hàng/), { target: { value: '5555000011' } });
    finish();
    expect(await screen.findByText(/nhập lần trước đã được lưu/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Số tài khoản ngân hàng/)).toHaveValue('*****6789');
    expect(screen.getByLabelText(/Số tài khoản ngân hàng/)).toBeDisabled();
    expect(success).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    expect(profileApiMock.updateBankAccount).toHaveBeenCalledTimes(1);
  });

  it('blocks an invalid contact phone at the address step', async () => {
    render(<RegisterForm />);
    enterBuyer();
    await completeOtpToSellerPrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký bán hàng ngay' }));
    fillPickup();
    const phone = screen.getByLabelText(/Số điện thoại liên hệ/);
    fireEvent.change(phone, { target: { value: '123' } });
    next();
    expect(screen.getByRole('heading', { name: 'Thiết lập địa chỉ lấy hàng' })).toBeInTheDocument();
    expect(screen.getByText(/Số điện thoại liên hệ không đúng định dạng/)).toBeInTheDocument();
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(phone, { target: { value: '0914 405 241' } });
    expect(phone).toHaveAttribute('aria-invalid', 'false');
    next();
    expect(screen.getByRole('heading', { name: 'Thiết lập tài khoản ngân hàng' })).toBeInTheDocument();
  });

  it('blocks a bank account number that is not 6 to 30 digits', async () => {
    await openBankStep();
    fireEvent.change(screen.getByLabelText(/Số tài khoản ngân hàng/), { target: { value: '12ab' } });
    finish();
    expect(screen.getByText(/phải gồm 6 đến 30 chữ số/)).toBeInTheDocument();
    expect(profileApiMock.createAddress).not.toHaveBeenCalled();
  });

  it('keeps entered data when moving back and forth between seller steps', async () => {
    await openBankStep();
    fireEvent.click(stepBack());
    expect(screen.getByLabelText(/Địa chỉ chi tiết/)).toHaveValue('12 Lê Lợi');
    fireEvent.click(stepBack());
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký bán hàng ngay' }));
    expect(screen.getByLabelText(/Địa chỉ chi tiết/)).toHaveValue('12 Lê Lợi');
    next();
    expect(screen.getByLabelText(/Số tài khoản ngân hàng/)).toHaveValue('123456789');
    expect(screen.getByLabelText(/Tên chủ tài khoản/)).toHaveValue('NGUYEN VAN A');
  });

  it('starts a new registration without the previous wrong-code state', async () => {
    auth.verifyRegistration.mockRejectedValueOnce(new AuthRequestError('Mã không đúng', 'OTP_INVALID'));
    vi.mocked(authApi.cancelRegistration).mockResolvedValue();
    render(<RegisterForm />);
    enterBuyer();
    const openOtp = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
      fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
      return screen.findByLabelText(/Mã xác thực email/);
    };
    const code = await openOtp();
    fireEvent.change(code, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận và tạo tài khoản' }));
    await screen.findByText('Mã không đúng');
    expect(code).toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByText('Hủy đăng ký'));
    await screen.findByText('Đã hủy đăng ký. Chưa có tài khoản được tạo.');
    enterBuyer();
    expect(await openOtp()).not.toHaveAttribute('aria-invalid', 'true');
  });
});
