import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthRequestError } from '../authApi';
import { LoginForm } from './LoginForm';
import { OtpBoxes } from './OtpBoxes';
import { RegisterForm } from './RegisterForm';

const login = vi.fn();
vi.mock('../useAuth', () => ({ useAuth: () => ({ login, register: vi.fn(), verifyRegistration: vi.fn(), reloadCurrentUser: vi.fn() }) }));
vi.mock('./GoogleSignInButton', () => ({ GoogleSignInButton: () => null }));
beforeEach(() => { login.mockReset(); });

const submitLogin = () => {
  render(<LoginForm />);
  fireEvent.change(screen.getByLabelText(/^Địa chỉ Email/), { target: { value: 'an@example.com' } });
  fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'saimatkhau' } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
};

it('marks only the password on wrong credentials and clears it when typing', async () => {
  login.mockRejectedValue(new AuthRequestError('Phiên đăng nhập không hợp lệ.', 'AUTHENTICATION_FAILED'));
  submitLogin();
  const password = screen.getByLabelText(/^Mật khẩu/);
  await waitFor(() => expect(password).toHaveAttribute('aria-invalid', 'true'));
  expect(screen.getByLabelText(/^Địa chỉ Email/)).toHaveAttribute('aria-invalid', 'false');
  expect(screen.getByText(/Email hoặc mật khẩu chưa đúng/)).toBeInTheDocument();
  fireEvent.change(password, { target: { value: 'x' } });
  expect(password).toHaveAttribute('aria-invalid', 'false');
});

it('does not mark fields when the request fails for another reason', async () => {
  login.mockRejectedValue(new Error('Mất kết nối'));
  submitLogin();
  expect(await screen.findByText('Mất kết nối')).toBeInTheDocument();
  expect(screen.getByLabelText(/^Mật khẩu/)).toHaveAttribute('aria-invalid', 'false');
});

it('marks every wrong registration field at once', () => {
  render(<RegisterForm />);
  const field = (name: RegExp) => screen.getByLabelText(name);
  fireEvent.change(field(/^Họ và tên/), { target: { value: 'Nguyễn Minh An' } });
  fireEvent.change(field(/^Địa chỉ Email/), { target: { value: 'abc' } });
  fireEvent.change(field(/^Số điện thoại/), { target: { value: '0912' } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
  expect(field(/^Họ và tên/)).toHaveAttribute('aria-invalid', 'false');
  for (const name of [/^Địa chỉ Email/, /^Số điện thoại/, /^Mật khẩu/, /^Xác nhận mật khẩu/]) {
    expect(field(name)).toHaveAttribute('aria-invalid', 'true');
  }
  expect(screen.getByText(/Email không đúng định dạng/)).toBeInTheDocument();
});

it('marks a rejected code', () => {
  render(<OtpBoxes value="274918" onChange={() => {}} invalid />);
  expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
});
