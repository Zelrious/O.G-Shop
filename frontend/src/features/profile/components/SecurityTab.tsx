import React, { useCallback, useContext, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { profileApi } from '../index';
import type { TwoFactorOtpResponse, TwoFactorStatusResponse } from '../types';
import { Alert, Button, Input } from '../../../shared/components';
import { acceptsNewPassword, NEW_PASSWORD_HINT } from '../../auth/passwordPolicy';
import { authApi, SESSION_EXPIRED_EVENT } from '../../auth/authApi';
import { AuthContext } from '../../auth/context';
import { QuickFaceAuthModal } from '../../verification/components/QuickFaceAuthModal';

export const SecurityTab: React.FC = () => {
  const navigate = useNavigate();
  const authContext = useContext(AuthContext);
  const userRoles = authContext?.user?.roles ?? [];
  const isStaff = userRoles.some((r) => r === 'ADMIN' || r === 'KTV');
  const isCustomer = !isStaff && (userRoles.length === 0 || userRoles.some((r) => r === 'BUYER' || r === 'SELLER'));

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // UC09 — Email 2FA state
  const [twoFaStatus, setTwoFaStatus] = useState<TwoFactorStatusResponse | null>(null);
  const [twoFaLoading, setTwoFaLoading] = useState<boolean>(false);
  const [twoFaError, setTwoFaError] = useState<string | null>(null);
  const [twoFaSuccess, setTwoFaSuccess] = useState<string | null>(null);

  const [pendingTarget, setPendingTarget] = useState<boolean | null>(null);
  const [faceModalOpen, setFaceModalOpen] = useState<boolean>(false);
  const [activeFaceResultId, setActiveFaceResultId] = useState<string | null>(null);
  const [otpChallenge, setOtpChallenge] = useState<TwoFactorOtpResponse | null>(null);
  const [otpCode, setOtpCode] = useState<string>('');
  const [otpBusy, setOtpBusy] = useState<boolean>(false);
  const [resendRemainingSec, setResendRemainingSec] = useState<number>(0);

  const loadTwoFactorStatus = useCallback(async () => {
    if (!isCustomer) return;
    setTwoFaLoading(true);
    setTwoFaError(null);
    try {
      const data = await profileApi.getTwoFactorStatus();
      setTwoFaStatus(data);
    } catch (err: unknown) {
      setTwoFaError(err instanceof Error ? err.message : 'Không thể tải trạng thái xác thực hai lớp.');
    } finally {
      setTwoFaLoading(false);
    }
  }, [isCustomer]);

  useEffect(() => {
    void loadTwoFactorStatus();
  }, [loadTwoFactorStatus]);

  useEffect(() => {
    if (!otpChallenge?.resendAt) {
      setResendRemainingSec(0);
      return;
    }
    const updateCountdown = () => {
      const diff = Math.ceil((Date.parse(otpChallenge.resendAt) - Date.now()) / 1000);
      setResendRemainingSec(Math.max(0, diff));
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [otpChallenge?.resendAt]);

  const sendOtpForAction = useCallback(async (targetEnabled: boolean, faceResultId: string) => {
    setOtpBusy(true);
    setTwoFaError(null);
    setTwoFaSuccess(null);
    try {
      const res = await profileApi.requestTwoFactorOtp({
        targetEnabled,
        quickAuthResultId: faceResultId,
      });
      setActiveFaceResultId(faceResultId);
      setPendingTarget(targetEnabled);
      setOtpChallenge(res);
      setOtpCode('');
    } catch (err: unknown) {
      setTwoFaError(err instanceof Error ? err.message : 'Không thể gửi mã OTP xác thực.');
    } finally {
      setOtpBusy(false);
    }
  }, []);

  const handleStartToggleTwoFactor = () => {
    if (!twoFaStatus) return;
    setTwoFaError(null);
    setTwoFaSuccess(null);

    if (!twoFaStatus.hasValidEkyc) {
      setTwoFaError('Tài khoản chưa có hồ sơ eKYC hợp lệ. Vui lòng hoàn tất xác minh danh tính (UC06) trước khi đổi thiết lập 2FA.');
      return;
    }

    const nextTarget = !twoFaStatus.enabled;
    setPendingTarget(nextTarget);

    if (twoFaStatus.hasValidFaceAuth && twoFaStatus.validQuickAuthResultId) {
      void sendOtpForAction(nextTarget, twoFaStatus.validQuickAuthResultId);
      return;
    }

    setFaceModalOpen(true);
  };

  const handleFaceAuthSuccess = (resultId: string) => {
    setFaceModalOpen(false);
    if (pendingTarget === null) return;
    void sendOtpForAction(pendingTarget, resultId);
  };

  const handleConfirmOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChallenge || !activeFaceResultId || pendingTarget === null) return;
    const trimmed = otpCode.trim();
    if (!trimmed) {
      setTwoFaError('Vui lòng nhập mã OTP đã gửi tới email của bạn.');
      return;
    }
    setOtpBusy(true);
    setTwoFaError(null);
    setTwoFaSuccess(null);
    try {
      const updated = await profileApi.confirmTwoFactorChange({
        targetEnabled: pendingTarget,
        quickAuthResultId: activeFaceResultId,
        challengeId: otpChallenge.challengeId,
        code: trimmed,
      });
      setTwoFaStatus(updated);
      setOtpChallenge(null);
      setOtpCode('');
      setPendingTarget(null);
      setTwoFaSuccess(
        updated.enabled
          ? 'Đã bật xác thực hai lớp qua email. Các lần đăng nhập tiếp theo (mật khẩu và Google) sẽ yêu cầu mã OTP.'
          : 'Đã tắt xác thực hai lớp qua email. Các lần đăng nhập tiếp theo sẽ không yêu cầu bước OTP 2FA.'
      );
    } catch (err: unknown) {
      setTwoFaError(err instanceof Error ? err.message : 'Xác nhận mã OTP thất bại.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleResendOtp = () => {
    if (pendingTarget === null || !activeFaceResultId || resendRemainingSec > 0) return;
    void sendOtpForAction(pendingTarget, activeFaceResultId);
  };

  const handleCancelOtp = async () => {
    if (otpChallenge) {
      setOtpBusy(true);
      try {
        await profileApi.cancelTwoFactorOtp(otpChallenge.challengeId);
      } catch {
        // ignore cancel failure when resetting UI state
      } finally {
        setOtpBusy(false);
      }
    }
    setOtpChallenge(null);
    setOtpCode('');
    setPendingTarget(null);
    setTwoFaError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      setErrorMsg('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (!acceptsNewPassword(newPassword)) {
      setErrorMsg(NEW_PASSWORD_HINT);
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg('Mật khẩu mới không được trùng với mật khẩu cũ.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Mật khẩu xác nhận không khớp với mật khẩu mới.');
      return;
    }

    setIsSubmitting(true);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      await profileApi.changePassword({
        currentPassword,
        newPassword,
      });
      setSuccessMsg('Đổi mật khẩu thành công. Hãy đăng nhập lại bằng mật khẩu mới.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await authApi.logout().catch(() => undefined);
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      navigate('/login', { replace: true, state: { notice: 'Đổi mật khẩu thành công. Các phiên cũ đã bị thu hồi. Hãy đăng nhập bằng mật khẩu mới.' } });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Đổi mật khẩu thất bại. Vui lòng kiểm tra lại mật khẩu hiện tại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="og-profile-tab">
      <section
        data-testid="email-2fa-section"
        style={{
          marginBottom: '28px',
          padding: '20px',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
          background: 'var(--og-color-surface-subtle)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px', fontSize: '1.15rem', color: 'var(--og-color-text-primary)' }}>
              Xác thực hai lớp qua Email (2FA)
            </h3>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
              Khi bật, mọi lần đăng nhập bằng mật khẩu hoặc Google sẽ yêu cầu nhập mã OTP gửi tới email đang dùng.
            </p>
          </div>
          {isCustomer && twoFaStatus && (
            <span
              data-testid="twofa-status-badge"
              style={{
                padding: '4px 12px',
                borderRadius: '999px',
                fontSize: '0.82rem',
                fontWeight: 700,
                background: twoFaStatus.enabled ? '#def7ec' : 'var(--og-color-border)',
                color: twoFaStatus.enabled ? '#03543f' : 'var(--og-color-text-secondary)',
              }}
            >
              {twoFaStatus.enabled ? 'Đang bật' : 'Đang tắt'}
            </span>
          )}
        </div>

        {!isCustomer ? (
          <Alert type="info">
            Thiết lập xác thực hai lớp qua email chỉ áp dụng cho tài khoản Người mua và Người bán (UC09).
          </Alert>
        ) : twoFaLoading && !twoFaStatus ? (
          <p style={{ margin: '8px 0', color: 'var(--og-color-text-secondary)' }}>Đang tải trạng thái bảo mật...</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '12px' }}>
            {twoFaSuccess && <Alert type="success">{twoFaSuccess}</Alert>}
            {twoFaError && <Alert type="danger">{twoFaError}</Alert>}

            {twoFaStatus && (
              <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div>
                  Email nhận mã OTP: <strong style={{ color: 'var(--og-color-text-primary)' }}>{twoFaStatus.maskedEmail}</strong>
                </div>
                <div>
                  Xác thực khuôn mặt (UC08):{' '}
                  <strong style={{ color: twoFaStatus.hasValidFaceAuth ? '#15803d' : 'var(--og-color-text-primary)' }}>
                    {!twoFaStatus.hasValidEkyc
                      ? 'Chưa có hồ sơ eKYC hợp lệ'
                      : twoFaStatus.hasValidFaceAuth
                        ? 'Đã xác thực và còn hiệu lực'
                        : 'Cần quét khuôn mặt khi thay đổi'}
                  </strong>
                </div>
              </div>
            )}

            {twoFaStatus && !twoFaStatus.hasValidEkyc && (
              <div data-testid="twofa-ekyc-guide" style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.86rem', color: '#92400e' }}>
                  Bạn cần hoàn tất xác minh danh tính eKYC (UC06) trước khi bật hoặc tắt 2FA.
                </span>
                <Link to="/verification/ekyc" className="og-button og-button--outline og-button--sm">
                  Đi tới xác minh eKYC
                </Link>
              </div>
            )}

            {!otpChallenge ? (
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {twoFaStatus && (
                  <Button
                    type="button"
                    variant={twoFaStatus.enabled ? 'outline' : 'primary'}
                    data-testid="twofa-toggle-btn"
                    disabled={otpBusy || !twoFaStatus.hasValidEkyc}
                    onClick={handleStartToggleTwoFactor}
                  >
                    {otpBusy
                      ? 'Đang gửi mã OTP...'
                      : twoFaStatus.enabled
                        ? 'Tắt xác thực hai lớp'
                        : 'Bật xác thực hai lớp'}
                  </Button>
                )}
                {!twoFaStatus && !twoFaLoading && (
                  <Button type="button" variant="outline" onClick={() => void loadTwoFactorStatus()}>
                    Thử tải lại
                  </Button>
                )}
              </div>
            ) : (
              <form
                onSubmit={handleConfirmOtp}
                data-testid="twofa-otp-form"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  padding: '14px',
                  borderRadius: '10px',
                  border: '1px solid var(--og-color-border)',
                  background: 'var(--og-color-surface)',
                  maxWidth: '460px',
                }}
              >
                <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>
                  Mã OTP xác nhận <strong>{pendingTarget ? 'bật' : 'tắt'} 2FA</strong> đã gửi tới{' '}
                  <strong>{otpChallenge.maskedEmail}</strong>.
                </div>
                <div>
                  <label htmlFor="twofa-otp-input" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
                    Mã xác thực OTP
                  </label>
                  <Input
                    id="twofa-otp-input"
                    data-testid="twofa-otp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Nhập mã 6 chữ số"
                    disabled={otpBusy}
                  />
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <Button type="submit" variant="primary" data-testid="twofa-confirm-btn" disabled={otpBusy}>
                    {otpBusy ? 'Đang xác nhận...' : 'Xác nhận'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="twofa-resend-btn"
                    disabled={otpBusy || resendRemainingSec > 0}
                    onClick={handleResendOtp}
                  >
                    {resendRemainingSec > 0 ? `Gửi lại mã (${resendRemainingSec}s)` : 'Gửi lại mã'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="twofa-cancel-btn"
                    disabled={otpBusy}
                    onClick={() => void handleCancelOtp()}
                  >
                    Hủy
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>

      <h3 style={{ margin: '0 0 16px', fontSize: '1.2rem', color: 'var(--og-color-text-primary)' }}>
        Đổi mật khẩu
      </h3>

      {successMsg && <Alert type="success">{successMsg}</Alert>}
      {errorMsg && <Alert type="danger">{errorMsg}</Alert>}

      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px', maxWidth: '480px' }}>
        <div>
          <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 600, marginBottom: '6px' }}>
            Mật khẩu hiện tại <span style={{ color: 'var(--og-color-danger)' }}>*</span>
          </label>
          <Input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Nhập mật khẩu đang dùng"
            required
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 600, marginBottom: '6px' }}>
            Mật khẩu mới <span style={{ color: 'var(--og-color-danger)' }}>*</span>
          </label>
          <Input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Tối thiểu 8 ký tự"
            required
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 600, marginBottom: '6px' }}>
            Xác nhận mật khẩu mới <span style={{ color: 'var(--og-color-danger)' }}>*</span>
          </label>
          <Input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Nhập lại mật khẩu mới"
            required
          />
        </div>

        <div style={{ marginTop: '10px' }}>
          <Button variant="primary" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Đang cập nhật...' : 'Cập nhật mật khẩu'}
          </Button>
        </div>
      </form>

      <QuickFaceAuthModal
        isOpen={faceModalOpen}
        onClose={() => {
          setFaceModalOpen(false);
          setPendingTarget(null);
        }}
        onSuccess={handleFaceAuthSuccess}
        onNeedEkyc={() => {
          setFaceModalOpen(false);
          setPendingTarget(null);
          navigate('/verification/ekyc');
        }}
        purpose="SECURITY_SETTING"
        title="Xác thực khuôn mặt (UC08)"
        description="Xác thực khuôn mặt trước khi gửi mã OTP thay đổi thiết lập xác thực hai lớp."
      />
    </div>
  );
};
