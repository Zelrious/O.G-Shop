import { Icon } from '../../../shared/components/Icon/Icon';
import React, { useEffect, useState } from 'react';
import { Alert, Button, Input } from '../../../shared/components';
import { authApi, AuthRequestError } from '../authApi';
import { acceptsNewPassword, NEW_PASSWORD_HINT } from '../passwordPolicy';
import type { AuthChallenge } from '../types';
import { AuthOtpForm } from './AuthOtpForm';
import { PasswordInput } from './PasswordInput';

interface ForgotPasswordFormProps {
  onSuccess?: () => void;
  onNavigateToLogin?: () => void;
  onStepChange?: (step: 1 | 2 | 3) => void;
}

export const ForgotPasswordForm: React.FC<ForgotPasswordFormProps> = ({
  onNavigateToLogin,
  onSuccess,
  onStepChange,
}) => {
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState<AuthChallenge | null>(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  const wait = Math.max(0, Math.ceil((retryAt - now) / 1000));

  const currentStep: 1 | 2 | 3 = done || !challenge
    ? 1
    : challenge.status === 'OTP_REQUIRED'
    ? 2
    : 3;

  useEffect(() => {
    onStepChange?.(currentStep);
  }, [currentStep, onStepChange]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể đặt lại mật khẩu. Hãy thử lại.');
      if (e instanceof AuthRequestError && e.retryAfter) {
        const t = Date.now();
        setNow(t);
        setRetryAt(t + e.retryAfter * 1000);
      }
    } finally {
      setBusy(false);
    }
  };

  const hasMinLen = acceptsNewPassword(password);
  const matchesConfirm = password.length > 0 && password === confirmation;

  if (done) {
    return (
      <div className="og-step-enter og-register-form-stack">
        <Alert type="success">
          Đã đặt lại mật khẩu. Các phiên đăng nhập cũ đã bị thu hồi. Hãy đăng nhập bằng mật khẩu mới.
        </Alert>
        <Button
          type="button"
          fullWidth
          onClick={() => {
            onSuccess?.();
            if (!onSuccess) onNavigateToLogin?.();
          }}
        >
          Đăng nhập
        </Button>
      </div>
    );
  }

  return (
    <div className="og-register-form-stack">
      {error && <Alert type="danger">{error}</Alert>}

      {/* STEP 05b: VERIFY OTP */}
      {challenge?.status === 'OTP_REQUIRED' ? (
        <div className="og-step-enter og-register-form-stack">
          <div className="og-lawful-mail">
            <img src="/auth/email-verify-illustration.svg" alt="" width={164} height={106} />
          </div>
          <header className="og-lawful-heading">
            <h1>Xác thực mã OTP</h1>
            <p>
              Nhập mã OTP 6 chữ số đã được gửi đến<br />
              <strong>{challenge.email}</strong>
            </p>
          </header>
          <AuthOtpForm
            key={challenge.challengeId}
            challenge={challenge}
            onChange={setChallenge}
            genericNotice
            onVerify={async (code) => {
              setChallenge(await authApi.verifyReset(challenge.challengeId, code));
            }}
            onCancel={() => {
              setChallenge(null);
              setError('');
            }}
          />
        </div>
      ) : challenge ? (
        /* STEP 05c: NEW PASSWORD (MATCHES FIGMA 05c + 3-ITEM REPO POLICY CHECKLIST) */
        <form
          key="new-password"
          className="og-step-enter og-register-form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!acceptsNewPassword(password)) {
              setError(NEW_PASSWORD_HINT);
              return;
            }
            if (password !== confirmation) {
              setError('Xác nhận mật khẩu không khớp.');
              return;
            }
            void run(async () => {
              await authApi.finishReset(challenge.challengeId, password, confirmation);
              setPassword('');
              setConfirmation('');
              setDone(true);
            });
          }}
        >
          <div className="og-auth-badge-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M14 3L23 6.8V14.2C23 20.4 19.2 25.7 14 27.8C8.8 25.7 5 20.4 5 14.2V6.8L14 3Z" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round"/>
              <rect x="10.5" y="14" width="7" height="5.5" rx="1.4" fill="currentColor"/>
              <path d="M12 14V12.2C12 11.1 12.9 10.2 14 10.2C15.1 10.2 16 11.1 16 12.2V14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </div>
          <header className="og-lawful-heading">
            <h1>Thiết lập mật khẩu mới</h1>
            <p>
              Tạo mật khẩu mới cho tài khoản của bạn.<br />
              Đảm bảo mật khẩu đáp ứng các yêu cầu bên dưới.
            </p>
          </header>

          <PasswordInput
            label="Mật khẩu mới"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="new-password"
            placeholder="Mật khẩu mới"
            disabled={busy}
          />
          <PasswordInput
            label="Xác nhận mật khẩu mới"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            required
            autoComplete="new-password"
            placeholder="Nhập lại mật khẩu mới"
            disabled={busy}
          />

          <div className="og-reset-checklist">
            <p className="og-reset-checklist-title">Mật khẩu của bạn cần có:</p>
            <ul className="og-reset-checklist-items" aria-label="Yêu cầu mật khẩu mới">
              <li className={`og-reset-check-item${hasMinLen ? ' is-met' : ''}`}>
                <span className="og-reset-check-circle" aria-hidden="true">{hasMinLen && <Icon name="tick" size={12} />}</span>
                <span>Ít nhất 8 ký tự (không chỉ gồm khoảng trắng)</span>
              </li>
              <li className="og-reset-check-item">
                <span className="og-reset-check-circle" aria-hidden="true" />
                <span>Không trùng với mật khẩu cũ</span>
              </li>
              <li className={`og-reset-check-item${matchesConfirm ? ' is-met' : ''}`}>
                <span className="og-reset-check-circle" aria-hidden="true">{matchesConfirm && <Icon name="tick" size={12} />}</span>
                <span>Xác nhận mật khẩu trùng khớp</span>
              </li>
            </ul>
          </div>

          <Button type="submit" fullWidth isLoading={busy}>
            Lưu mật khẩu mới
          </Button>
        </form>
      ) : (
        /* STEP 05a: ENTER EMAIL */
        <form
          key="email"
          className="og-step-enter og-register-form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!wait) {
              void run(async () => {
                setChallenge(await authApi.startReset(email.trim()));
              });
            }
          }}
        >
          <div className="og-auth-badge-icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="10.5" cy="10.5" r="5.5" stroke="currentColor" strokeWidth="2.2"/>
              <path d="M14.5 14.5L22 22M18.5 18.5L21.5 15.5M16 21L19 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <header className="og-lawful-heading">
            <h1>Khôi phục mật khẩu</h1>
            <p>
              Nhập địa chỉ email đã đăng ký để nhận mã<br />
              xác minh OTP đặt lại mật khẩu.
            </p>
          </header>

          <Input
            label="Địa chỉ Email"
            type="email"
            maxLength={320}
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
            placeholder="Nhập địa chỉ email của bạn"
          />

          <div className="og-register-btn-stack">
            <Button
              type="submit"
              fullWidth
              aria-label="Gửi mã đặt lại mật khẩu"
              isLoading={busy}
              disabled={wait > 0}
            >
              {wait > 0 ? `Gửi lại sau ${wait} giây` : 'Gửi mã đặt lại mật khẩu'}
            </Button>

            {wait > 0 && (
              <p role="timer" aria-live="off" style={{ color: 'var(--og-color-text-secondary)', textAlign: 'center', margin: 0 }}>
                Vui lòng chờ {wait} giây trước khi gửi lại.
              </p>
            )}

            <Button
              type="button"
              variant="outline"
              fullWidth
              disabled={busy}
              onClick={onNavigateToLogin}
            >
              Quay lại đăng nhập
            </Button>
          </div>
        </form>
      )}
    </div>
  );
};
