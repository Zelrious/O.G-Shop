import React, { useEffect, useCallback, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

import { Alert } from '../shared/components';
import { LoginForm, RegisterVisualPanel, useAuth, UserPrincipal } from '../features/auth';
import { notificationHomePath } from '../features/notifications/notificationApi';
import { PENDING_RESUME_STORAGE_KEY } from '../features/notifications/useNotificationRouting';
import './register.css';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice;
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const [twoFactor, setTwoFactor] = useState(false);
  const { user, isAuthenticated, isLoading } = useAuth();

  const resolveRedirectPath = useCallback((targetUser: UserPrincipal) => {
    let pendingResumeId: string | null = null;
    try {
      pendingResumeId = window.sessionStorage.getItem(PENDING_RESUME_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    if (from?.search && new URLSearchParams(from.search).has('resumeNotificationId')) {
      return `${notificationHomePath(targetUser.roles)}${from.search}`;
    }
    if (pendingResumeId && /^\d+$/.test(pendingResumeId)) {
      return `${notificationHomePath(targetUser.roles)}?resumeNotificationId=${pendingResumeId}`;
    }
    if (targetUser.roles.includes('ADMIN')) {
      return '/admin';
    }
    if (targetUser.roles.includes('KTV')) {
      return '/ktv';
    }
    if (from?.pathname && from.pathname !== '/login' && from.pathname !== '/profile') {
      return `${from.pathname}${from.search || ''}`;
    }
    return '/marketplace';
  }, [from]);

  // If already authenticated, redirect according to role (regular users go to Mall / Marketplace)
  useEffect(() => {
    if (!isLoading && isAuthenticated && user) {
      navigate(resolveRedirectPath(user), { replace: true });
    }
  }, [user, isAuthenticated, isLoading, navigate, resolveRedirectPath]);


  return (
    <div className="og-lawful-register" data-screen="login">
      <div className="og-lawful-card">
        <RegisterVisualPanel tag={twoFactor ? { id: '2fa', icon: 'shield', title: <>Thêm một <br />lớp khóa</> } : undefined} />
        <div className="og-lawful-panel">
          <header className="og-lawful-nav">
            <button
              type="button"
              className="og-lawful-back"
              onClick={() => navigate('/')}
              aria-label="Quay lại"
            >
              <img src="/auth/lawful-back.svg" alt="" />
            </button>
            <button
              type="button"
              className="og-lawful-brand"
              onClick={() => navigate('/')}
              title="Old but Gold (O.G Shop) — Về trang chủ"
            >
              <span className="og-lawful-mark" aria-hidden="true">OG</span>
              O.G Shop
            </button>
            <button
              type="button"
              className="og-lawful-close"
              onClick={() => navigate('/')}
              aria-label="Đóng đăng nhập"
            >
              <img src="/auth/lawful-close.svg" alt="" />
            </button>
          </header>

          <div className="og-lawful-content">
            {notice && <Alert type="success">{notice}</Alert>}
            <LoginForm
              onChallengeChange={setTwoFactor}
              onSuccess={(loggedInUser) => {
                navigate(resolveRedirectPath(loggedInUser), { replace: true });
              }}
              onNavigateToRegister={googleRegistration => navigate('/register', { state: { googleRegistration } })}
              onNavigateToForgot={() => navigate('/forgot-password')}
            />
          </div>

          <footer className="og-lawful-login">
            Chưa có tài khoản?{' '}
            <button type="button" onClick={() => navigate('/register')}>
              Đăng ký ngay
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
};
