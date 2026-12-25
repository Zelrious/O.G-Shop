import React, { useCallback, useContext, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { profileApi } from '../index';
import type { TwoFactorOtpResponse, TwoFactorStatusResponse } from '../types';
import { Alert, Badge, Button } from '../../../shared/components';
import { acceptsNewPassword, NEW_PASSWORD_HINT } from '../../auth/passwordPolicy';
import { authApi, SESSION_EXPIRED_EVENT } from '../../auth/authApi';
import { Icon } from '../../../shared/components/Icon/Icon';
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
      setTwoFaError('Tài khoản chưa có hồ sơ eKYC hợp lệ. Vui lòng hoàn tất xác minh danh tính trước khi đổi thiết lập 2FA.');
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
    <>
      <section className="og-panel og-return" data-testid="email-2fa-section">
        <div className="og-panel__head">
          <h2 className="og-title-s">Xác thực hai lớp</h2>
          {isCustomer && twoFaStatus && (
            <span data-testid="twofa-status-badge"><Badge variant={twoFaStatus.enabled ? 'success' : 'neutral'}>{twoFaStatus.enabled ? 'Đang bật' : 'Đang tắt'}</Badge></span>
          )}
        </div>

        {!isCustomer ? (
          <Alert type="info">Xác thực hai lớp chỉ áp dụng cho tài khoản Người mua và Người bán.</Alert>
        ) : twoFaLoading && !twoFaStatus ? (
          <p className="og-muted" role="status">Đang tải trạng thái bảo mật…</p>
        ) : (
          <>
            {twoFaSuccess && <Alert type="success">{twoFaSuccess}</Alert>}
            {twoFaError && <Alert type="danger">{twoFaError}</Alert>}
            {twoFaStatus && <p className="og-muted">Khi bật, mỗi lần đăng nhập cần mã gửi tới <strong>{twoFaStatus.maskedEmail}</strong>.{twoFaStatus.hasValidEkyc && !twoFaStatus.hasValidFaceAuth && ' Bạn sẽ quét khuôn mặt trước khi đổi.'}</p>}

            {twoFaStatus && !twoFaStatus.hasValidEkyc && (
              <div data-testid="twofa-ekyc-guide" className="og-notice og-notice--warning">
                <Icon name="shield" size={18} />
                <p>Xác minh danh tính trước khi bật hoặc tắt.</p>
                <Link to="/ekyc/verification" className="og-button og-button--outline og-button--sm">Xác minh</Link>
              </div>
            )}

            {!otpChallenge ? (
              <div className="og-flow__actions">
                {twoFaStatus && (
                  <Button
                    type="button"
                    variant={twoFaStatus.enabled ? 'outline' : 'primary'}
                    data-testid="twofa-toggle-btn"
                    disabled={otpBusy || !twoFaStatus.hasValidEkyc}
                    onClick={handleStartToggleTwoFactor}
                  >
                    {otpBusy ? 'Đang gửi mã…' : twoFaStatus.enabled ? 'Tắt xác thực hai lớp' : 'Bật xác thực hai lớp'}
                  </Button>
                )}
                {!twoFaStatus && !twoFaLoading && <Button type="button" variant="outline" onClick={() => void loadTwoFactorStatus()}>Thử tải lại</Button>}
              </div>
            ) : (
              <form className="og-form" onSubmit={handleConfirmOtp} data-testid="twofa-otp-form">
                <label>Mã xác thực để {pendingTarget ? 'bật' : 'tắt'}, đã gửi tới {otpChallenge.maskedEmail}
                  <input
                    className="og-input"
                    data-testid="twofa-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="6 chữ số"
                    disabled={otpBusy}
                  />
                </label>
                <div className="og-flow__actions">
                  <Button type="submit" data-testid="twofa-confirm-btn" disabled={otpBusy}>{otpBusy ? 'Đang xác nhận…' : 'Xác nhận'}</Button>
                  <Button type="button" variant="outline" data-testid="twofa-resend-btn" disabled={otpBusy || resendRemainingSec > 0} onClick={handleResendOtp}>
                    {resendRemainingSec > 0 ? `Gửi lại mã (${resendRemainingSec}s)` : 'Gửi lại mã'}
                  </Button>
                  <Button type="button" variant="ghost" data-testid="twofa-cancel-btn" disabled={otpBusy} onClick={() => void handleCancelOtp()}>Hủy</Button>
                </div>
              </form>
            )}
          </>
        )}
      </section>

      <section className="og-panel og-return">
        <h2 className="og-title-s">Đổi mật khẩu</h2>
        {successMsg && <Alert type="success">{successMsg}</Alert>}
        {errorMsg && <Alert type="danger">{errorMsg}</Alert>}
        <form className="og-form" onSubmit={handleSubmit}>
          <label>Mật khẩu hiện tại<input className="og-input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Nhập mật khẩu đang dùng" required /></label>
          <div className="og-form__row">
            <label>Mật khẩu mới<input className="og-input" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Tối thiểu 8 ký tự" required /></label>
            <label>Nhập lại mật khẩu mới<input className="og-input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Nhập lại mật khẩu mới" required /></label>
          </div>
          <p className="og-muted">Đổi xong, mọi thiết bị sẽ phải đăng nhập lại.</p>
          <div className="og-flow__actions"><Button type="submit" isLoading={isSubmitting}>Cập nhật mật khẩu</Button></div>
        </form>
      </section>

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
          navigate('/ekyc/verification');
        }}
        purpose="SECURITY_SETTING"
        title="Xác thực khuôn mặt"
        description="Xác thực khuôn mặt trước khi gửi mã OTP thay đổi thiết lập xác thực hai lớp."
      />
    </>
  );
};
