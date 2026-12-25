import React, { useState, useEffect } from 'react';
import { Alert, Button, Modal } from '../../../shared/components';
import { UserProfile } from '../types';
import { profileApi } from '../profileApi';
import { QuickFaceAuthModal } from '../../verification/components/QuickFaceAuthModal';
import { BankSelect } from '../../auth';
import { IdentityMethodStep, IdentityOtpStep } from './securityModalShared';

export interface ChangeBankModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (updatedProfile: UserProfile) => void;
  currentBankName?: string | null;
  currentBankAccountNumberMasked?: string | null;
  currentBankAccountHolder?: string | null;
  accountEmail?: string | null;
  isVerifiedSeller?: boolean;
}

type BankModalStep = 'SELECT_METHOD' | 'OTP_INPUT' | 'ENTER_NEW_BANK';

const BANK_COOLDOWN_KEY = 'og_bank_otp_resend_until';
const BANK_CHALLENGE_KEY = 'og_bank_challenge_id';

function getStoredBankCooldown(): { secondsLeft: number; challengeId: string | null } {
  try {
    const rawUntil = sessionStorage.getItem(BANK_COOLDOWN_KEY);
    const challengeId = sessionStorage.getItem(BANK_CHALLENGE_KEY);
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

function setStoredBankCooldown(seconds: number, challengeId: string) {
  try {
    sessionStorage.setItem(BANK_COOLDOWN_KEY, String(Date.now() + seconds * 1000));
    sessionStorage.setItem(BANK_CHALLENGE_KEY, challengeId);
  } catch {
    // ignore
  }
}

function clearStoredBankCooldown() {
  try {
    sessionStorage.removeItem(BANK_COOLDOWN_KEY);
    sessionStorage.removeItem(BANK_CHALLENGE_KEY);
  } catch {
    // ignore
  }
}

export const ChangeBankModal: React.FC<ChangeBankModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  currentBankName,
  currentBankAccountHolder,
  accountEmail,
  isVerifiedSeller = false,
}) => {
  const [step, setStep] = useState<BankModalStep>('SELECT_METHOD');
  const [showQuickFaceModal, setShowQuickFaceModal] = useState<boolean>(false);

  // OTP State
  const [bankChallengeId, setBankChallengeId] = useState<string | null>(null);
  const [bankOtpCode, setBankOtpCode] = useState<string>('');
  const [maskedEmail, setMaskedEmail] = useState<string>('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isRequestingOtp, setIsRequestingOtp] = useState<boolean>(false);
  const [resendCooldown, setResendCooldown] = useState<number>(0);

  // Form State
  const [bankName, setBankName] = useState<string>(currentBankName || '');
  const [bankAccountNumber, setBankAccountNumber] = useState<string>('');
  const [bankAccountHolder, setBankAccountHolder] = useState<string>(currentBankAccountHolder || '');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Verified Credentials
  const [verifiedQuickAuthResultId, setVerifiedQuickAuthResultId] = useState<string | null>(null);
  const [verifiedOtpCredentials, setVerifiedOtpCredentials] = useState<{ challengeId: string; code: string } | null>(null);

  // Timer cooldown
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const requestOtpDirectly = async () => {
    setIsRequestingOtp(true);
    setOtpError(null);
    try {
      const res = await profileApi.requestBankChangeOtp();
      const email = res.maskedEmail || accountEmail || 'email đăng ký';
      setBankChallengeId(res.challengeId);
      setMaskedEmail(email);
      setResendCooldown(60);
      setStoredBankCooldown(60, res.challengeId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không thể gửi mã xác thực OTP qua Email.';
      setOtpError(msg);
      if (msg.includes('đợi') || msg.includes('trước khi') || msg.includes('429')) {
        const stored = getStoredBankCooldown();
        if (stored.secondsLeft <= 0) {
          setResendCooldown(60);
          setStoredBankCooldown(60, bankChallengeId || '');
        }
      }
    } finally {
      setIsRequestingOtp(false);
    }
  };

  // Handle open / reset & auto OTP for unverified users with cooldown persistence
  useEffect(() => {
    if (!isOpen) return;

    setBankOtpCode('');
    setOtpError(null);
    setFormError(null);
    setSuccessMessage(null);
    setBankAccountNumber('');
    setBankName(currentBankName || '');
    setBankAccountHolder(currentBankAccountHolder || '');
    setVerifiedQuickAuthResultId(null);
    setVerifiedOtpCredentials(null);

    const stored = getStoredBankCooldown();
    if (stored.secondsLeft > 0) {
      setResendCooldown(stored.secondsLeft);
      if (stored.challengeId) setBankChallengeId(stored.challengeId);
    } else {
      setResendCooldown(0);
    }

    if (isVerifiedSeller) {
      setStep('SELECT_METHOD');
    } else {
      // Unverified account -> check if cooldown & challenge exists
      setStep('OTP_INPUT');
      if (stored.secondsLeft > 0 && stored.challengeId) {
        // Already requested recently, don't fire request again
      } else {
        void requestOtpDirectly();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isVerifiedSeller]);

  const handleRequestEmailOtp = async () => {
    if (resendCooldown > 0) {
      // Cooldown is active; proceed to OTP input directly
      setStep('OTP_INPUT');
      return;
    }
    setStep('OTP_INPUT');
    await requestOtpDirectly();
  };

  const handleVerifyOtp = () => {
    if (!bankChallengeId || bankOtpCode.trim().length !== 6) {
      setOtpError('Vui lòng nhập đủ mã OTP 6 chữ số.');
      return;
    }
    setVerifiedOtpCredentials({
      challengeId: bankChallengeId,
      code: bankOtpCode.trim(),
    });
    setOtpError(null);
    setStep('ENTER_NEW_BANK');
  };

  const handleFaceAuthSuccess = (resultId: string) => {
    setShowQuickFaceModal(false);
    setVerifiedQuickAuthResultId(resultId);
    setFormError(null);
    setStep('ENTER_NEW_BANK');
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBank = bankName.trim();
    const cleanAcc = bankAccountNumber.trim();
    const cleanHolder = bankAccountHolder.trim().toUpperCase();

    if (!cleanBank || !cleanAcc || !cleanHolder) {
      setFormError('Vui lòng điền đầy đủ Tên ngân hàng, Số tài khoản và Tên chủ tài khoản.');
      return;
    }

    setIsSaving(true);
    setFormError(null);

    try {
      const updated = await profileApi.updateBankAccount({
        bankName: cleanBank,
        bankAccountNumber: cleanAcc,
        bankAccountHolder: cleanHolder,
        quickAuthResultId: verifiedQuickAuthResultId || undefined,
        challengeId: verifiedOtpCredentials?.challengeId || undefined,
        otpCode: verifiedOtpCredentials?.code || undefined,
      });

      clearStoredBankCooldown();
      setSuccessMessage('Cập nhật tài khoản ngân hàng thành công!');
      setTimeout(() => {
        onSuccess(updated);
        onClose();
      }, 1000);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Cập nhật tài khoản thất bại.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  if (showQuickFaceModal) {
    return (
      <QuickFaceAuthModal
        isOpen
        purpose="CHANGE_BANK"
        onClose={() => setShowQuickFaceModal(false)}
        onSuccess={handleFaceAuthSuccess}
      />
    );
  }

  const locked = isSaving || successMessage !== null;
  return (
    <Modal
      title="Đổi tài khoản ngân hàng"
      closeLabel="Đóng cửa sổ"
      busy={locked}
      onClose={onClose}
      footer={step === 'ENTER_NEW_BANK' ? <>
        <Button variant="ghost" type="button" onClick={onClose} disabled={locked}>Hủy</Button>
        <Button type="submit" form="change-bank" disabled={locked || !bankName.trim() || !bankAccountNumber.trim() || !bankAccountHolder.trim()}>{isSaving ? 'Đang lưu…' : 'Lưu tài khoản ngân hàng'}</Button>
      </> : undefined}
    >
      {step === 'SELECT_METHOD' && (
        <IdentityMethodStep canUseFace={isVerifiedSeller} onFace={() => setShowQuickFaceModal(true)} onEmail={handleRequestEmailOtp} onEnterCode={() => setStep('OTP_INPUT')} resendCooldown={resendCooldown} isRequesting={isRequestingOtp} error={otpError} />
      )}
      {step === 'OTP_INPUT' && (
        <IdentityOtpStep email={maskedEmail || accountEmail} code={bankOtpCode} onCode={setBankOtpCode} onVerify={handleVerifyOtp} onResend={requestOtpDirectly} onBack={() => { if (isVerifiedSeller) setStep('SELECT_METHOD'); else onClose(); }} resendCooldown={resendCooldown} isRequesting={isRequestingOtp} error={otpError} />
      )}
      {step === 'ENTER_NEW_BANK' && (
        <form id="change-bank" className="og-form" onSubmit={handleSaveBank}>
          {formError && <Alert type="danger">{formError}</Alert>}
          {successMessage && <Alert type="success">{successMessage}</Alert>}
          <BankSelect id="change-bank-select" label="Ngân hàng" value={bankName} onChange={(selected) => setBankName(selected)} placeholder="Tìm ngân hàng, ví dụ MB Bank, Vietcombank" required />
          <label>Số tài khoản<input className="og-input" inputMode="numeric" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value.replace(/\D/g, ''))} required /></label>
          <label>Tên chủ tài khoản<input className="og-input" value={bankAccountHolder} onChange={(e) => setBankAccountHolder(e.target.value.toUpperCase())} placeholder="NGUYEN VAN A" required /></label>
        </form>
      )}
    </Modal>
  );
};
