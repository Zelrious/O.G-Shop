import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import * as auth from '../features/auth';

vi.mock('../features/auth', async (load) => ({ ...(await load<typeof auth>()), useAuth: vi.fn() }));

const signIn = (role: auth.UserRole) =>
  vi.mocked(auth.useAuth).mockReturnValue({
    user: { userId: 1, fullName: 'Tài khoản thử', email: 'x@example.com', roles: [role] },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  } as unknown as ReturnType<typeof auth.useAuth>);

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
});
afterEach(() => {
  vi.restoreAllMocks();
  window.history.pushState({}, '', '/');
});

it.each(['/ktv', '/ktv/kyc', '/ktv/chat-moderation', '/ktv/complaints/5'])('sends an Admin without the KTV role from %s to the Admin console', async (path) => {
  signIn('ADMIN');
  window.history.pushState({}, '', path);
  render(<App />);
  await waitFor(() => expect(window.location.pathname).toBe('/admin'));
});

it('keeps listing moderation open to an Admin and the work queue open to a KTV', async () => {
  signIn('ADMIN');
  window.history.pushState({}, '', '/ktv/moderation');
  const { unmount } = render(<App />);
  expect(await screen.findByRole('heading', { name: 'Kiểm duyệt tin đăng' })).toBeInTheDocument();
  unmount();
  signIn('KTV');
  window.history.pushState({}, '', '/ktv');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Việc cần làm' })).toBeInTheDocument();
});
