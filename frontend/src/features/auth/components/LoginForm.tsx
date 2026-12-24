import { useEffect, useState } from 'react';
import { useAuth } from '../useAuth';
import type { UserPrincipal, AuthChallenge, GoogleRegistration, GoogleResponse } from '../types';
import { authApi, AuthRequestError } from '../authApi';
import { AuthOtpForm } from './AuthOtpForm';
import { GoogleSignInButton } from './GoogleSignInButton';
import { Input, Button, Alert } from '../../../shared/components';
import { PasswordInput } from './PasswordInput';

interface LoginFormProps {
  onSuccess?: (user: UserPrincipal) => void;
  onNavigateToRegister?: (registration?: GoogleRegistration) => void;
  onNavigateToForgot?: () => void;
  onChallengeChange?: (active: boolean) => void;
}

const MAIL_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" strokeWidth="1.8" />
    <path d="M3 7L12 13L21 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const LOCK_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect x="4" y="11" width="16" height="10" rx="2" stroke="currentColor" strokeWidth="1.8" />
    <path d="M8 11V7C8 4.79086 9.79086 3 12 3C14.2091 3 16 4.79086 16 7V11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const LoginForm: React.FC<LoginFormProps> = ({
  onSuccess,
  onNavigateToRegister,
  onNavigateToForgot,
  onChallengeChange,
}) => {
  const { login, reloadCurrentUser } = useAuth();
  const [pending, setPending] = useState<AuthChallenge | null>(null);
  useEffect(() => { onChallengeChange?.(pending !== null); }, [pending, onChallengeChange]);
  const [restriction, setRestriction] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<{ email?: boolean; password?: boolean }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRestriction(null);
    setInvalid({});

    if (!email.trim() || !password) {
      setInvalid({ email: !email.trim(), password: !password });
      setError('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }

    setIsSubmitting(true);
    try {
      const loggedUser = await login({ email: email.trim(), password });
      if ('challengeId' in loggedUser) { setPending(loggedUser); setPassword(''); return; }
      onSuccess?.(loggedUser);
    } catch (err: unknown) {
      const wrongCredentials = err instanceof AuthRequestError && err.code === 'AUTHENTICATION_FAILED';
      if (wrongCredentials) setInvalid({ password: true });
      setError(wrongCredentials ? 'Email hoặc mật khẩu chưa đúng. Kiểm tra lại hoặc đặt mật khẩu mới.'
        : err instanceof Error ? err.message : 'Đăng nhập không thành công. Vui lòng thử lại.');
      setRestriction(err instanceof AuthRequestError && err.code === 'ACCOUNT_RESTRICTED'
        ? `${err.details?.accountStatus || ''}. ${err.details?.supportInstruction || ''} Chức năng hiện có: liên hệ hỗ trợ.` : null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const complete = async (result: GoogleResponse) => {
    if ('registrationTicket' in result) { onNavigateToRegister?.(result); return; }
    if ('challengeId' in result) { setPending(result); return; }
    await reloadCurrentUser(); onSuccess?.(result.user);
  };

  if (pending) {
    return (
      <AuthOtpForm
        key={pending.challengeId}
        challenge={pending}
        onChange={setPending}
        onVerify={async (code) => complete(await authApi.verifyLogin(pending, code))}
        onCancel={() => {
          setPending(null);
          setPassword('');
          setError(null);
        }}
      />
    );
  }

  return (
    <div className="og-register-form-stack">
      <header className="og-lawful-heading">
        <h1>Đăng nhập O.G Shop</h1>
        <p>Chào mừng bạn quay lại với sàn đồ cũ đáng tin cậy.</p>
      </header>

      <form key="credentials" onSubmit={handleSubmit} className="og-register-form-stack" noValidate>
        {error && <Alert type="danger">{error}</Alert>}
        {restriction && <Alert type="info">{restriction}</Alert>}

        <Input
          label="Địa chỉ Email"
          type="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setInvalid((v) => ({ ...v, email: false })); }}
          aria-invalid={Boolean(invalid.email)}
          placeholder="Nhập địa chỉ email của bạn"
          startIcon={MAIL_ICON}
          required
          autoComplete="email"
        />

        <PasswordInput
          label="Mật khẩu"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setInvalid((v) => ({ ...v, password: false })); }}
          aria-invalid={Boolean(invalid.password)}
          placeholder="Nhập mật khẩu"
          startIcon={LOCK_ICON}
          required
          autoComplete="current-password"
          toggleAriaLabel="Hiển thị ký tự"
        />

        {onNavigateToForgot && (
          <div className="og-lawful-forgot-row">
            <button
              type="button"
              className="og-button og-button--ghost"
              style={{ padding: '0', minHeight: '24px', fontSize: '13px', fontWeight: 600, color: 'var(--og-color-primary)' }}
              onClick={onNavigateToForgot}
            >
              Quên mật khẩu?
            </button>
          </div>
        )}

        <Button type="submit" variant="primary" fullWidth isLoading={isSubmitting}>
          Đăng nhập
        </Button>
      </form>

      <GoogleSignInButton onResult={complete} showDivider dividerText="hoặc" />
    </div>
  );
};
