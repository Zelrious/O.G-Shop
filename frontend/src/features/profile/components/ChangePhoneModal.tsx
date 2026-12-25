import React, { useState, useEffect } from 'react';
import { Alert, Button, Modal } from '../../../shared/components';
import { profileApi } from '../profileApi';
import { QuickFaceAuthModal } from '../../verification/components/QuickFaceAuthModal';
import { IdentityMethodStep, IdentityOtpStep } from './securityModalShared';

export interface ChangePhoneModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newPhoneNumber: string) => void;
  currentPhoneNumber?: string | null;
  currentFullName?: string | null;
  accountEmail?: string | null;
  isVerifiedSeller?: boolean;
}

type ModalStep = 'SELECT_METHOD' | 'OTP_INPUT' | 'ENTER_NEW_PHONE';

const PHONE_COOLDOWN_KEY = 'og_phone_otp_resend_until';
const PHONE_CHALLENGE_KEY = 'og_phone_challenge_id';

function getStoredPhoneCooldown(): { secondsLeft: number; challengeId: string | null } {
  try {
    const rawUntil = sessionStorage.getItem(PHONE_COOLDOWN_KEY);
    const challengeId = sessionStorage.getItem(PHONE_CHALLENGE_KEY);
    if (!rawUntil) return { secondsLeft: 0, challengeId: null };
    const diff = Math.ceil((Number(rawUntil) - Date.now()) / 1000);
    return {
      secondsLeft: diff > 0 ? diff : 0,
      challengeId: diff > 0 ? challengeId : null,
    };
  } catch {
    return { secondsLeft: 0, challengeId: null };
  }
}

function setStoredPhoneCooldown(seconds: number, challengeId: string) {
  try {
    sessionStorage.setItem(PHONE_COOLDOWN_KEY, String(Date.now() + seconds * 1000));
    sessionStorage.setItem(PHONE_CHALLENGE_KEY, challengeId);
  } catch {
    // ignore
  }
}

function clearStoredPhoneCooldown() {
  try {
    sessionStorage.removeItem(PHONE_COOLDOWN_KEY);
    sessionStorage.removeItem(PHONE_CHALLENGE_KEY);
  } catch {
    // ignore
  }
}

export const ChangePhoneModal: React.FC<ChangePhoneModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  currentPhoneNumber,
  currentFullName,
  accountEmail,
  isVerifiedSeller = false,
}) => {
  const [step, setStep] = useState<ModalStep>('SELECT_METHOD');
  const [showQuickFaceModal, setShowQuickFaceModal] = useState<boolean>(false);

  // OTP State
  const [phoneChallengeId, setPhoneChallengeId] = useState<string | null>(null);
  const [phoneOtpCode, setPhoneOtpCode] = useState<string>('');
  const [maskedEmail, setMaskedEmail] = useState<string>('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isRequestingOtp, setIsRequestingOtp] = useState<boolean>(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState<boolean>(false);
  const [resendCooldown, setResendCooldown] = useState<number>(0);

  // New Phone & Real-time Validation State
  const [newPhone, setNewPhone] = useState<string>('');
  const [phoneInputError, setPhoneInputError] = useState<string | null>(null);
  const [isPhoneValidFormat, setIsPhoneValidFormat] = useState<boolean>(false);
  const [isSavingPhone, setIsSavingPhone] = useState<boolean>(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Verified Credentials from Step 1
  const [verifiedQuickAuthResultId, setVerifiedQuickAuthResultId] = useState<string | null>(null);
  const [verifiedOtpCredentials, setVerifiedOtpCredentials] = useState<{ challengeId: string; code: string } | null>(null);

  // Cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Reset state when modal opens with cooldown persistence
  useEffect(() => {
    if (!isOpen) return;
    setStep('SELECT_METHOD');
    setShowQuickFaceModal(false);
    setPhoneOtpCode('');
    setOtpError(null);
    setNewPhone('');
    setPhoneInputError(null);
    setIsPhoneValidFormat(false);
    setServerError(null);
    setSuccessMessage(null);
    setVerifiedQuickAuthResultId(null);
    setVerifiedOtpCredentials(null);

    const stored = getStoredPhoneCooldown();
    if (stored.secondsLeft > 0) {
      setResendCooldown(stored.secondsLeft);
      if (stored.challengeId) setPhoneChallengeId(stored.challengeId);
    } else {
      setResendCooldown(0);
      setPhoneChallengeId(null);
    }
  }, [isOpen]);

  // Real-time phone input validation
  const handlePhoneInputChange = (rawVal: string) => {
    // Only allow numeric characters
    const numeric = rawVal.replace(/\D/g, '');
    setNewPhone(numeric);
    setServerError(null);

    if (!numeric) {
      setPhoneInputError('Vui lòng nhập số điện thoại muốn đổi.');
      setIsPhoneValidFormat(false);
      return;
    }

    // Check Vietnamese mobile length & prefix
    if (!numeric.startsWith('0')) {
      setPhoneInputError('Số điện thoại di động phải bắt đầu bằng chữ số 0 (ví dụ: 0912345678).');
      setIsPhoneValidFormat(false);
      return;
    }

    if (numeric.length > 1 && !/^(0[35789])/.test(numeric)) {
      setPhoneInputError('Đầu số không hợp lệ. Vui lòng nhập đầu số di động Việt Nam (03, 05, 07, 08, 09).');
      setIsPhoneValidFormat(false);
      return;
    }

    if (numeric.length < 10) {
      setPhoneInputError(`Số điện thoại cần đủ 10 chữ số (hiện có ${numeric.length}/10 số)...`);
      setIsPhoneValidFormat(false);
      return;
    }

    if (numeric.length > 10) {
      setPhoneInputError('Số điện thoại không được vượt quá 10 chữ số.');
      setIsPhoneValidFormat(false);
      return;
    }

    // Check if same as current phone
    const cleanCurrent = (currentPhoneNumber || '').replace(/\D/g, '');
    if (cleanCurrent && numeric === cleanCurrent) {
      setPhoneInputError('Số điện thoại mới trùng với số điện thoại bạn đang sử dụng hiện tại.');
      setIsPhoneValidFormat(false);
      return;
    }

    // Valid format!
    setPhoneInputError(null);
    setIsPhoneValidFormat(true);
  };

  // Step 1: Request Email OTP
  const handleRequestEmailOtp = async () => {
    if (resendCooldown > 0) {
      setStep('OTP_INPUT');
      return;
    }
    setIsRequestingOtp(true);
    setOtpError(null);
    try {
      const res = await profileApi.requestPhoneChangeOtp();
      const email = res.maskedEmail || accountEmail || 'email đăng ký';
      setPhoneChallengeId(res.challengeId);
      setMaskedEmail(email);
      setStep('OTP_INPUT');
      setResendCooldown(60);
      setStoredPhoneCooldown(60, res.challengeId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không thể gửi mã xác thực OTP qua Email.';
      setOtpError(msg);
      if (msg.includes('đợi') || msg.includes('trước khi') || msg.includes('429')) {
        const stored = getStoredPhoneCooldown();
        if (stored.secondsLeft <= 0) {
          setResendCooldown(60);
          setStoredPhoneCooldown(60, phoneChallengeId || '');
        }
      }
    } finally {
      setIsRequestingOtp(false);
    }
  };

  // Step 2: Confirm OTP
  const handleVerifyOtp = async () => {
    if (!phoneChallengeId || phoneOtpCode.trim().length !== 6) {
      setOtpError('Vui lòng nhập đủ mã OTP 6 chữ số.');
      return;
    }
    setIsVerifyingOtp(true);
    setOtpError(null);
    try {
      await profileApi.verifyPhoneOtp({
        challengeId: phoneChallengeId,
        code: phoneOtpCode.trim(),
      });
      setVerifiedOtpCredentials({
        challengeId: phoneChallengeId,
        code: phoneOtpCode.trim(),
      });
      setStep('ENTER_NEW_PHONE');
    } catch (err: unknown) {
      setOtpError(err instanceof Error ? err.message : 'Mã OTP không chính xác hoặc đã hết hạn.');
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  // Face Auth Success
  const handleFaceAuthSuccess = (resultId: string) => {
    setShowQuickFaceModal(false);
    setVerifiedQuickAuthResultId(resultId);
    setServerError(null);
    setStep('ENTER_NEW_PHONE');
  };

  // Step 3: Save New Phone & Check Database Conflicts
  const handleSavePhone = async () => {
    if (!isPhoneValidFormat || !newPhone.trim()) {
      setPhoneInputError('Vui lòng nhập số điện thoại hợp lệ gồm 10 chữ số.');
      return;
    }

    const cleanCurrent = (currentPhoneNumber || '').replace(/\D/g, '');
    if (cleanCurrent && newPhone.trim() === cleanCurrent) {
      setServerError('Số điện thoại này trùng với số điện thoại bạn đang sử dụng hiện tại.');
      return;
    }

    setIsSavingPhone(true);
    setServerError(null);

    try {
      // 1. Kiểm tra tính khả dụng với máy chủ trước
      const checkRes = await profileApi.checkPhoneAvailability(newPhone.trim());
      if (!checkRes.available) {
        if (checkRes.reason === 'SAME_AS_CURRENT') {
          setServerError('Số điện thoại này trùng với số điện thoại bạn đang sử dụng hiện tại.');
        } else if (checkRes.reason === 'ALREADY_EXISTS') {
          setServerError('Số điện thoại này đã được đăng ký bởi một người khác. Vui lòng nhập số khác.');
        } else {
          setServerError(checkRes.message || 'Số điện thoại này không khả dụng.');
        }
        setIsSavingPhone(false);
        return;
      }

      // 2. Thực hiện cập nhật số điện thoại
      await profileApi.updateProfile({
        fullName: currentFullName?.trim() || undefined,
        phoneNumber: newPhone.trim(),
        quickAuthResultId: verifiedQuickAuthResultId || undefined,
        challengeId: verifiedOtpCredentials?.challengeId || undefined,
        otpCode: verifiedOtpCredentials?.code || undefined,
      });
      clearStoredPhoneCooldown();
      setSuccessMessage('Đã cập nhật số điện thoại thành công!');
      setTimeout(() => {
        onSuccess(newPhone.trim());
        onClose();
      }, 1000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Cập nhật số điện thoại thất bại.';
      if (msg.includes('đã được sử dụng') || msg.includes('trùng')) {
        setServerError('Số điện thoại này đã được đăng ký bởi một người khác. Vui lòng sử dụng số điện thoại khác.');
      } else {
        setServerError(msg);
      }
    } finally {
      setIsSavingPhone(false);
    }
  };

  if (!isOpen) return null;

  if (showQuickFaceModal) {
    return (
      <QuickFaceAuthModal
        isOpen
        onClose={() => setShowQuickFaceModal(false)}
        onSuccess={handleFaceAuthSuccess}
        title="Quét khuôn mặt"
        description="Nhìn thẳng và giữ yên khoảng 2 giây."
      />
    );
  }

  const locked = isSavingPhone || successMessage !== null;
  return (
    <Modal
      title="Đổi số điện thoại"
      closeLabel="Đóng cửa sổ"
      busy={locked}
      onClose={onClose}
      footer={step === 'ENTER_NEW_PHONE' ? <>
        <Button variant="ghost" type="button" onClick={onClose} disabled={locked}>Hủy</Button>
        <Button type="button" onClick={handleSavePhone} disabled={!isPhoneValidFormat || locked}>{isSavingPhone ? 'Đang lưu…' : 'Lưu số điện thoại'}</Button>
      </> : undefined}
    >
      {step === 'SELECT_METHOD' && (
        <IdentityMethodStep canUseFace={isVerifiedSeller} onFace={() => setShowQuickFaceModal(true)} onEmail={handleRequestEmailOtp} onEnterCode={() => setStep('OTP_INPUT')} resendCooldown={resendCooldown} isRequesting={isRequestingOtp} error={otpError} />
      )}
      {step === 'OTP_INPUT' && (
        <IdentityOtpStep email={maskedEmail || accountEmail} code={phoneOtpCode} onCode={setPhoneOtpCode} onVerify={handleVerifyOtp} onResend={handleRequestEmailOtp} onBack={() => setStep('SELECT_METHOD')} resendCooldown={resendCooldown} isRequesting={isRequestingOtp} isVerifying={isVerifyingOtp} error={otpError} />
      )}
      {step === 'ENTER_NEW_PHONE' && (
        <div className="og-form">
          {serverError && <Alert type="danger">{serverError}</Alert>}
          {successMessage && <Alert type="success">{successMessage}</Alert>}
          <label>Số điện thoại mới
            <input className="og-input" type="tel" value={newPhone} onChange={(e) => handlePhoneInputChange(e.target.value)} placeholder="VD: 0912345678" maxLength={10} disabled={locked} aria-invalid={Boolean(phoneInputError)} aria-describedby="new-phone-note" />
          </label>
          <p id="new-phone-note" className={phoneInputError ? 'og-field-error' : 'og-muted'}>{phoneInputError || 'Số di động Việt Nam gồm 10 chữ số.'}</p>
        </div>
      )}
    </Modal>
  );
};
