import React, { useEffect, useState, useRef } from 'react';
import { useAuth } from '../useAuth';
import { authApi, AuthRequestError } from '../authApi';
import { acceptsNewPassword, NEW_PASSWORD_HINT } from '../passwordPolicy';
import type { RegistrationAddress, RegistrationChallenge, RegistrationCompletion, SellerRegistration, GoogleRegistration, GoogleResponse, AuthChallenge } from '../types';
import { GoogleSignInButton } from './GoogleSignInButton';
import { AuthOtpForm } from './AuthOtpForm';
import { Input, Button, Alert } from '../../../shared/components';
import { SellerAddressStep } from './SellerAddressStep';
import { SellerBankStep } from './SellerBankStep';
import { PasswordInput } from './PasswordInput';
import { OtpBoxes } from './OtpBoxes';
import { emptySeller } from '../registrationDraft';
import { RegisterVisualPanel, type AuthTag } from './RegisterVisualPanel';
import { profileApi } from '../../profile/profileApi';
import type { UpdateBankPayload, UserProfile } from '../../profile/types';
import { sellerSettingsApi } from '../../seller/sellerSettingsApi';

const VN_PHONE = /^(0|\+84)[35789][0-9]{8}$/;
const PHONE_FORMAT_ERROR = 'không đúng định dạng Việt Nam (ví dụ: 0912345678).';
const normalizePhone = (value: string) => value.replace(/[\s\-().]/g, '');
const normalizeAccount = (value: string) => value.replace(/\s/g, '');

/** API chỉ trả số tài khoản đã che, nên so tên ngân hàng, chủ tài khoản và 4 số cuối. */
const isSameBank = (profile: UserProfile, bank: UpdateBankPayload) =>
  profile.bankName === bank.bankName
  && profile.bankAccountHolder === bank.bankAccountHolder
  && Boolean(profile.bankAccountNumberMasked?.endsWith(bank.bankAccountNumber.slice(-4)));

interface SavedSellerSteps {
  pickup?: { id: number; key: string };
  return?: { id: number; key: string };
  settings?: string;
  bankAttempted?: boolean;
}

interface RegisterFormProps {
  onSuccess?: (result: RegistrationCompletion) => void;
  onNavigateToLogin?: () => void;
  onNavigateHome?: () => void;
  onStepChange?: (step: number, role: 'BUYER' | 'SELLER') => void;
  googleRegistration?: GoogleRegistration;
}

export const RegisterForm: React.FC<RegisterFormProps> = ({
  onSuccess,
  onNavigateToLogin,
  onNavigateHome,
  onStepChange,
  googleRegistration,
}) => {
  const { register, verifyRegistration, reloadCurrentUser } = useAuth();
  const [googleProfile, setGoogleProfile] = useState(googleRegistration);
  const [loginChallenge, setLoginChallenge] = useState<AuthChallenge | null>(null);

  // Post-OTP seller onboarding state: null -> 'prompt' (03) -> 'address' (04) -> 'bank'
  const [sellerStep, setSellerStep] = useState<'prompt' | 'address' | 'bank' | null>(null);
  const [completedRegistration, setCompletedRegistration] = useState<RegistrationCompletion | null>(null);

  // Form Fields
  const [fullName, setFullName] = useState(googleRegistration?.fullName || '');
  const [email, setEmail] = useState(googleRegistration?.email || '');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [seller, setSeller] = useState<SellerRegistration>(emptySeller);

  // OTP Verification state (2-stage: confirmingEmail -> pending OTP)
  const [confirmingEmail, setConfirmingEmail] = useState(false);
  const [pending, setPending] = useState<RegistrationChallenge | null>(null);
  const [code, setCode] = useState('');
  const [badCode, setBadCode] = useState(false);
  // Các bước đã lưu xong khi thiết lập bán hàng, để bấm lại sau lỗi không gửi trùng.
  const savedSteps = useRef<SavedSellerSteps>({});
  const [bankSaved, setBankSaved] = useState(false);
  const [checkedStep, setCheckedStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [retryAt, setRetryAt] = useState(0);
  const [exhausted, setExhausted] = useState(false);

  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeStep = sellerStep === 'bank'
      ? 5
      : sellerStep === 'address'
        ? 4
        : sellerStep === 'prompt' || pending
          ? 3
          : confirmingEmail
            ? 2
            : 1;
    onStepChange?.(activeStep, sellerStep === 'address' || sellerStep === 'bank' ? 'SELLER' : 'BUYER');
  }, [sellerStep, confirmingEmail, pending, onStepChange]);

  useEffect(() => {
    if (!pending && !retryAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pending, retryAt]);

  const scrollToTop = () => {
    if (topRef.current) {
      const rect = topRef.current.getBoundingClientRect();
      if (rect.top < 0 || rect.top > window.innerHeight) {
        topRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const showError = (err: unknown) => {
    setError(err instanceof Error ? err.message : 'Không thể xử lý yêu cầu. Vui lòng thử lại.');
    if (err instanceof AuthRequestError) {
      if (err.code === 'OTP_INVALID' || err.code === 'OTP_EXPIRED') setBadCode(true);
      // Báo ở bước xác thực, nên đánh dấu sẵn ô cần sửa cho lúc quay lại.
      if (err.code === 'EMAIL_ALREADY_REGISTERED') setInvalidFields({ email: true });
      if (err.code === 'PHONE_ALREADY_REGISTERED') setInvalidFields({ phoneNumber: true });
      if (err.retryAfter > 0) {
        const receivedAt = Date.now();
        setNow(receivedAt);
        setRetryAt(receivedAt + err.retryAfter * 1000);
      }
      if (err.code === 'OTP_ATTEMPTS_EXHAUSTED' || err.code === 'OTP_UNAVAILABLE') {
        setExhausted(true);
      }
    }
  };

  const clearInvalid = (field: string) => {
    setInvalidFields((prev) => (prev[field] ? { ...prev, [field]: false } : prev));
  };

  /** Tô đỏ cùng lúc mọi ô sai; thông báo nêu lỗi đầu tiên cần sửa. */
  const validateStep1 = (): boolean => {
    const bad = {
      fullName: !fullName.trim(),
      email: !/^\S+@\S+\.\S+$/.test(email.trim()),
      phoneNumber: !VN_PHONE.test(normalizePhone(phoneNumber)),
      password: !acceptsNewPassword(password),
      confirmPassword: !confirmPassword || password !== confirmPassword,
    };
    setInvalidFields(bad);
    const message = !fullName.trim() || !email.trim() ? 'Vui lòng nhập họ tên và email.'
      : bad.email ? 'Email không đúng định dạng (ví dụ: ten@email.com).'
      : !phoneNumber.trim() ? 'Vui lòng nhập số điện thoại.'
      : bad.phoneNumber ? `Số điện thoại ${PHONE_FORMAT_ERROR}`
      : bad.password ? NEW_PASSWORD_HINT
      : bad.confirmPassword ? 'Xác nhận mật khẩu không khớp.'
      : null;
    if (message) setError(message);
    return !message;
  };

  const validateStep2SellerAddress = (): boolean => {
    const finalStoreName = seller.storeName.trim() || fullName.trim();
    if (!finalStoreName) {
      setError('Vui lòng nhập tên hiển thị gian hàng hoặc họ tên.');
      return false;
    }
    const contact = seller.contactPhone.trim() || phoneNumber.trim();
    if (!contact) {
      setInvalidFields({ contactPhone: true });
      setError('Vui lòng nhập số điện thoại liên hệ cửa hàng.');
      return false;
    }
    if (!VN_PHONE.test(normalizePhone(contact))) {
      setInvalidFields({ contactPhone: true });
      setError(`Số điện thoại liên hệ ${PHONE_FORMAT_ERROR}`);
      return false;
    }
    const p = seller.pickupAddress;
    if (!p.province.trim() || !p.district.trim() || !p.ward.trim() || !p.detailAddress.trim()) {
      setError('Vui lòng điền đầy đủ địa chỉ lấy hàng.');
      return false;
    }
    const r = seller.returnAddress;
    if (!r.province.trim() || !r.district.trim() || !r.ward.trim() || !r.detailAddress.trim()) {
      setError('Vui lòng điền đầy đủ địa chỉ trả hàng.');
      return false;
    }
    return true;
  };

  const validateStep3SellerBank = (): boolean => {
    if (!seller.bankName.trim() || !seller.accountNumber.trim() || !seller.accountHolder.trim()) {
      setError('Vui lòng điền đầy đủ thông tin ngân hàng nhận thanh toán.');
      return false;
    }
    if (!/^[0-9]{6,30}$/.test(normalizeAccount(seller.accountNumber))) {
      setInvalidFields({ accountNumber: true });
      setError('Số tài khoản ngân hàng phải gồm 6 đến 30 chữ số.');
      return false;
    }
    return true;
  };

  const handleNextFromStep1 = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!validateStep1()) return;

    setConfirmingEmail(true);
    scrollToTop();
  };

  const handleNextFromAddress = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!validateStep2SellerAddress()) { setCheckedStep('address'); return; }
    setSellerStep('bank');
    scrollToTop();
  };

  const handleSubmitSellerOnboarding = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!bankSaved && !validateStep3SellerBank()) { setCheckedStep('bank'); return; }
    if (!completedRegistration || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const phone = normalizePhone(seller.contactPhone || phoneNumber);
      const storeName = seller.storeName.trim() || fullName.trim();
      const saved = savedSteps.current;

      /** Bấm lại sau lỗi: địa chỉ không đổi thì dùng lại, đã đổi thì sửa bản cũ, không tạo bản mới. */
      const saveAddress = async (slot: 'pickup' | 'return', address: RegistrationAddress) => {
        const payload = {
          recipientName: storeName,
          phoneNumber: phone,
          province: address.province.trim(),
          district: address.district.trim(),
          ward: address.ward.trim(),
          detailAddress: address.detailAddress.trim(),
          isDefault: slot === 'pickup',
        };
        const key = JSON.stringify(payload);
        const previous = saved[slot];
        if (previous?.key === key) return previous.id;
        const { id } = previous
          ? await profileApi.updateAddress(previous.id, payload)
          : await profileApi.createAddress(payload);
        saved[slot] = { id, key };
        return id;
      };

      if (!bankSaved) {
        const pickupAddressId = await saveAddress('pickup', seller.pickupAddress);
        const sameReturn = JSON.stringify(seller.pickupAddress) === JSON.stringify(seller.returnAddress);
        const returnAddressId = sameReturn ? pickupAddressId : await saveAddress('return', seller.returnAddress);

        const settings = { storeName, pickupAddressId, returnAddressId };
        const settingsKey = JSON.stringify(settings);
        if (saved.settings !== settingsKey) {
          await sellerSettingsApi.updateSettings(settings);
          saved.settings = settingsKey;
        }

        const bank = {
          bankName: seller.bankName.trim(),
          bankAccountNumber: normalizeAccount(seller.accountNumber),
          bankAccountHolder: seller.accountHolder.trim(),
        };
        // Lần trước có thể đã lưu nhưng mất phản hồi. Gửi lại sẽ bị coi là đổi tài khoản và đòi OTP.
        const profile = saved.bankAttempted ? await profileApi.getProfile() : null;
        if (profile?.bankAccountNumberMasked && !isSameBank(profile, bank)) {
          // Đã lưu một tài khoản khác với tài khoản vừa sửa: khóa lại theo bản đã lưu, muốn đổi phải qua OTP ở hồ sơ.
          setSeller((prev) => ({
            ...prev,
            bankName: profile.bankName ?? '',
            accountNumber: profile.bankAccountNumberMasked ?? '',
            accountHolder: profile.bankAccountHolder ?? '',
          }));
          setBankSaved(true);
          setError('Tài khoản ngân hàng nhập lần trước đã được lưu. Bạn có thể đổi tài khoản trong Hồ sơ sau khi hoàn tất.');
          return;
        }
        saved.bankAttempted = true;
        if (!profile?.bankAccountNumberMasked) await profileApi.updateBankAccount(bank);
        setBankSaved(true);
      }

      await reloadCurrentUser();
      onSuccess?.({
        ...completedRegistration,
        nextStep: 'SELLER_VERIFICATION',
      });
    } catch (err) {
      showError(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const executeRegistration = async () => {
    if (isSubmitting || retryAt > Date.now()) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const finalPhoneNumber = normalizePhone(phoneNumber);
      const result = await register({
        fullName: fullName.trim(),
        email: email.trim(),
        phoneNumber: finalPhoneNumber,
        password,
        accountType: 'BUYER',
        googleTicket: googleProfile?.registrationTicket,
      });

      setConfirmingEmail(false);
      setPending(result);
      setCode('');
      setBadCode(false);
      setPassword('');
      setConfirmPassword('');
      setExhausted(false);
      setNow(Date.now());
      scrollToTop();
    } catch (err) {
      showError(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pending || isSubmitting) return;
    setError(null);
    setNotice(null);

    if (!/^[0-9]{6}$/.test(code)) {
      setBadCode(true);
      setError('Vui lòng nhập mã gồm 6 chữ số.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await verifyRegistration(pending.challengeId, code);
      setPending(null);
      setCode('');
      setCompletedRegistration(result);
      setSellerStep('prompt');
      scrollToTop();
    } catch (err) {
      showError(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const resend = async () => {
    if (!pending || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      setPending(await authApi.resendRegistration(pending.challengeId));
      setCode('');
      setBadCode(false);
      setExhausted(false);
      setRetryAt(0);
      setNow(Date.now());
      setNotice('Đã gửi mã mới. Vui lòng dùng mã trong email mới nhất.');
    } catch (err) {
      showError(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!pending || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await authApi.cancelRegistration(pending.challengeId);
      setPending(null);
      setConfirmingEmail(false);
      setSellerStep(null);
      setCompletedRegistration(null);
      setCode('');
      setExhausted(false);
      setNotice('Đã hủy đăng ký. Chưa có tài khoản được tạo.');
      scrollToTop();
      return true;
    } catch (err) {
      showError(err);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const resendSeconds = Math.max(
    0,
    Math.ceil((Math.max(pending ? Date.parse(pending.resendAt) : 0, retryAt) - now) / 1000)
  );
  const expired = pending !== null && Date.parse(pending.expiresAt) <= now;

  const completeGoogle = async (result: GoogleResponse) => {
    if ('registrationTicket' in result) {
      setGoogleProfile(result); setEmail(result.email); setFullName(result.fullName);
      setSellerStep(null); setPassword(''); setConfirmPassword(''); return;
    }
    if ('challengeId' in result) { setLoginChallenge(result); return; }
    await reloadCurrentUser();
    onSuccess?.({ ...result, nextStep: 'PROFILE', awardedCoins: 0 });
  };
  const screen = sellerStep === 'prompt'
    ? 'seller-prompt'
    : sellerStep === 'address'
      ? 'address'
      : sellerStep === 'bank'
        ? 'bank'
        : pending
          ? 'otp'
          : confirmingEmail
            ? 'confirm'
            : 'account';
  const showLoginFooter = Boolean(onNavigateToLogin && !loginChallenge && (screen === 'account' || screen === 'confirm'));

  const finishAsBuyer = () => {
    if (completedRegistration) {
      onSuccess?.(completedRegistration);
    } else {
      onNavigateHome?.();
    }
  };

  const startSellerOnboarding = () => {
    const normalizedPhone = normalizePhone(phoneNumber);
    setError(null);
    setNotice(null);
    setSeller((prev) => ({
      ...prev,
      storeName: prev.storeName.trim() || fullName.trim(),
      contactPhone: prev.contactPhone.trim() || normalizedPhone,
    }));
    setSellerStep('address');
    scrollToTop();
  };

  const editBeforeSending = () => {
    setError(null);
    setNotice(null);
    setConfirmingEmail(false);
    scrollToTop();
  };

  const goBack = () => {
    if (loginChallenge) setLoginChallenge(null);
    else if (sellerStep === 'bank' && bankSaved) finishAsBuyer();
    else if (sellerStep === 'bank') { setError(null); setSellerStep('address'); scrollToTop(); }
    else if (sellerStep === 'address') { setError(null); setSellerStep('prompt'); scrollToTop(); }
    else if (sellerStep === 'prompt') finishAsBuyer();
    else if (pending) void cancel();
    else if (confirmingEmail) editBeforeSending();
    else onNavigateToLogin?.();
  };

  const close = async () => {
    if (completedRegistration) {
      finishAsBuyer();
      return;
    }
    if (!pending || await cancel()) onNavigateHome?.();
  };

  const content = loginChallenge ? (
    <AuthOtpForm key={loginChallenge.challengeId} challenge={loginChallenge} onChange={setLoginChallenge}
      onVerify={async value => completeGoogle(await authApi.verifyLogin(loginChallenge, value))}
      onCancel={() => setLoginChallenge(null)} />
  ) : (
    <>
      {/* ALERTS */}
      {error && <Alert type="danger">{error}</Alert>}
      {notice && <Alert type="success">{notice}</Alert>}
      {sellerStep === 'bank' && bankSaved && error && (
        <Alert type="info">Thông tin bán hàng đã được lưu. Bấm “Hoàn tất đăng ký bán hàng” để thử lại bước cuối.</Alert>
      )}
      {!pending && resendSeconds > 0 && (
        <p role="timer" aria-live="off" style={{ color: 'var(--og-color-text-secondary)', marginBottom: '12px' }}>
          Bạn có thể gửi lại mã sau <strong>{resendSeconds} giây</strong>.
        </p>
      )}

      {/* SCREEN CONTENT */}
      {sellerStep === 'prompt' ? (
        /* SCREEN 03: POST-OTP SELLER ONBOARDING PROMPT */
        <div key="seller-prompt" className="og-step-enter og-register-form-stack">
          <div className="og-lawful-mail">
            <img
              src="/auth/seller-prompt-illustration.jpg"
              alt="Minh họa mở gian hàng O.G Shop"
              className="og-seller-prompt-illus"
            />
          </div>
          <header className="og-lawful-heading">
            <h1>Bạn có muốn đăng ký bán hàng?</h1>
            <p>
              Mở gian hàng trên O.G Shop để đăng bán đồ cũ, quản lý đơn hàng và kết nối vận chuyển GHN dễ dàng.
            </p>
          </header>

          <div className="og-register-btn-stack">
            <Button type="button" fullWidth onClick={startSellerOnboarding}>
              Đăng ký bán hàng ngay
            </Button>
            <Button type="button" variant="outline" fullWidth onClick={finishAsBuyer}>
              Để sau, bắt đầu mua sắm
            </Button>
          </div>
        </div>
      ) : sellerStep === 'address' ? (
        /* SCREEN 04: SELLER PICKUP ADDRESS */
        <form key="seller-address" data-checked={checkedStep === 'address' || undefined} onSubmit={handleNextFromAddress} className="og-step-enter og-lawful-seller-form" noValidate>
          <header className="og-lawful-heading">
            <h1>Thiết lập địa chỉ lấy hàng</h1>
            <p>Cung cấp thông tin gian hàng và địa chỉ để bưu tá GHN đến nhận hàng.</p>
          </header>
          <fieldset disabled={isSubmitting} className="og-lawful-fieldset">
            <SellerAddressStep
              value={seller}
              onChange={(next) => {
                if (next.contactPhone !== seller.contactPhone) clearInvalid('contactPhone');
                setSeller(next);
              }}
              contactPhoneInvalid={Boolean(invalidFields.contactPhone)}
              disabled={isSubmitting}
              defaultFullName={fullName.trim()}
            />
          </fieldset>

          <div className="og-step-actions og-step-actions--between">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setError(null);
                setSellerStep('prompt');
                scrollToTop();
              }}
              disabled={isSubmitting}
            >
              Quay lại
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              Tiếp tục
            </Button>
          </div>
        </form>
      ) : sellerStep === 'bank' ? (
        /* POST-04: SELLER BANK ACCOUNT */
        <form key="seller-bank" data-checked={checkedStep === 'bank' || undefined} onSubmit={handleSubmitSellerOnboarding} className="og-step-enter og-lawful-seller-form" noValidate>
          <header className="og-lawful-heading">
            <h1>Thiết lập tài khoản ngân hàng</h1>
            <p>Nhập tài khoản ngân hàng để nhận tiền bán hàng an toàn từ O.G Shop Escrow.</p>
          </header>
          <fieldset disabled={isSubmitting} className="og-lawful-fieldset">
            <SellerBankStep
              value={seller}
              onChange={(next) => {
                if (next.accountNumber !== seller.accountNumber) clearInvalid('accountNumber');
                setSeller(next);
              }}
              accountNumberInvalid={Boolean(invalidFields.accountNumber)}
              disabled={isSubmitting || bankSaved}
            />
          </fieldset>

          <div className="og-step-actions og-step-actions--between">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setError(null);
                setSellerStep('address');
                scrollToTop();
              }}
              disabled={isSubmitting || bankSaved}
            >
              Quay lại
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              Hoàn tất đăng ký bán hàng
            </Button>
          </div>
        </form>
      ) : pending ? (
        /* SCREEN 2B: EMAIL OTP VERIFICATION */
        <form onSubmit={handleVerifyOtp} className="og-step-enter og-register-form-stack">
          <div className="og-lawful-mail">
            <img src="/auth/email-verify-illustration.svg" alt="" width={164} height={106} />
          </div>
          <header className="og-lawful-heading">
            <h1>Xác thực email</h1>
            <p>Nhập mã OTP 6 chữ số đã được gửi đến<br /><strong>{pending.email}</strong></p>
          </header>

          <OtpBoxes
            id="register-otp-input"
            label="Mã xác thực email"
            value={code}
            onChange={(v) => { setCode(v); setBadCode(false); }}
            invalid={badCode}
            disabled={isSubmitting || expired || exhausted}
            autoFocus
          />

          <div className="og-otp-status-row">
            <div className="og-otp-expires-text">
              {expired ? (
                <span style={{ color: 'var(--og-color-danger)' }}>Mã đã hết hạn. Hãy gửi lại để nhận mã mới.</span>
              ) : (
                <>
                  Mã có hiệu lực trong <strong>{(() => {
                    const secs = Math.max(0, Math.ceil((Date.parse(pending.expiresAt) - now) / 1000));
                    const m = Math.floor(secs / 60);
                    const s = secs % 60;
                    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
                  })()}</strong>
                </>
              )}
            </div>
          </div>

          <div className="og-register-btn-stack">
            <Button type="submit" fullWidth isLoading={isSubmitting} disabled={expired || exhausted}>
              Xác nhận và tạo tài khoản
            </Button>
            <Button
              type="button"
              variant="outline"
              fullWidth
              onClick={() => { void resend(); }}
              disabled={isSubmitting || resendSeconds > 0}
            >
              {resendSeconds > 0 ? 'Gửi lại sau ' + resendSeconds + ' giây' : 'Gửi lại mã'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              fullWidth
              onClick={() => { void cancel(); }}
              disabled={isSubmitting}
            >
              Hủy đăng ký
            </Button>
          </div>
        </form>
      ) : confirmingEmail ? (
        /* SCREEN 2A: CONFIRM SENDING EMAIL VERIFICATION CODE */
        <form
          key="verify-confirm"
          onSubmit={(event) => {
            event.preventDefault();
            void executeRegistration();
          }}
          className="og-step-enter og-register-form-stack"
          noValidate
        >
          <div className="og-lawful-mail">
            <img src="/auth/email-verify-illustration.svg" alt="" width={208} height={136} />
          </div>
          <header className="og-lawful-heading">
            <h1>Xác thực email</h1>
            <p>
              Để bắt đầu sử dụng O.G Shop,<br />
              chúng tôi cần xác thực email của bạn<br />
              <strong>{email.trim()}</strong>
            </p>
          </header>

          <div className="og-register-btn-stack">
            <Button
              type="submit"
              fullWidth
              isLoading={isSubmitting}
              disabled={resendSeconds > 0}
            >
              Gửi mã xác thực
            </Button>
            <Button
              type="button"
              variant="ghost"
              fullWidth
              disabled={isSubmitting}
              onClick={editBeforeSending}
            >
              Quay lại sửa thông tin
            </Button>
          </div>
        </form>
      ) : (
        /* SCREEN 01: ACCOUNT INFORMATION (SINGLE-COLUMN, BUYER-FIRST) */
        <form key="account" onSubmit={handleNextFromStep1} className="og-step-enter og-register-form-stack" noValidate>
          <header className="og-lawful-heading">
            <h1>Tạo tài khoản của bạn</h1>
            <p>Bắt đầu mua bán đồ cũ an toàn và tích điểm cùng O.G Shop</p>
          </header>
          <fieldset disabled={isSubmitting} className="og-register-form-stack og-lawful-fieldset">
            <Input
              label="Họ và tên"
              value={fullName}
              onChange={(event) => {
                setFullName(event.target.value);
                clearInvalid('fullName');
              }}
              aria-invalid={Boolean(invalidFields.fullName)}
              className={invalidFields.fullName ? 'og-input--error' : ''}
              required
              maxLength={120}
              autoComplete="name"
              placeholder="Nhập họ và tên của bạn"
            />

            <Input
              label="Địa chỉ Email"
              readOnly={Boolean(googleProfile)}
              type="email"
              inputMode="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                clearInvalid('email');
              }}
              aria-invalid={Boolean(invalidFields.email)}
              className={invalidFields.email ? 'og-input--error' : ''}
              required
              maxLength={320}
              autoComplete="email"
              placeholder="Nhập địa chỉ email"
            />

            <div>
              <Input
                label="Số điện thoại"
                type="tel"
                inputMode="tel"
                value={phoneNumber}
                onChange={(event) => {
                  setPhoneNumber(event.target.value);
                  clearInvalid('phoneNumber');
                }}
                aria-invalid={Boolean(invalidFields.phoneNumber)}
                className={invalidFields.phoneNumber ? 'og-input--error' : ''}
                required
                pattern="(0|\+84)[35789][0-9]{8}"
                autoComplete="tel"
                placeholder="Nhập số điện thoại (VD: 0912 345 678)"
              />
              <p className="og-register-help-text">10 chữ số bắt đầu bằng 0 (chấp nhận dấu cách).</p>
            </div>

            <PasswordInput
              label="Mật khẩu"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                clearInvalid('password');
              }}
              aria-invalid={Boolean(invalidFields.password)}
              className={invalidFields.password ? 'og-input--error' : ''}
              required
              autoComplete="new-password"
              placeholder="Tạo mật khẩu (ít nhất 8 ký tự)"
            />

            <PasswordInput
              label="Xác nhận mật khẩu"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                clearInvalid('confirmPassword');
              }}
              aria-invalid={Boolean(invalidFields.confirmPassword)}
              className={invalidFields.confirmPassword ? 'og-input--error' : ''}
              required
              autoComplete="new-password"
              placeholder="Nhập lại mật khẩu"
            />
          </fieldset>

          {/* PRIMARY ACTION BUTTON */}
          <div className="og-register-btn-stack">
            <Button
              type="submit"
              fullWidth
              isLoading={isSubmitting}
              disabled={resendSeconds > 0}
            >
              Đăng ký
            </Button>
          </div>

          {/* DIVIDER & CENTERED GOOGLE SIGN-IN */}
          {googleProfile ? (
            <div>
              <Alert type="info">
                Google đã xác minh: {googleProfile.email}. Bổ sung thông tin, đặt mật khẩu và xác thực email bằng OTP để hoàn tất đăng ký.
              </Alert>
              <Button type="button" variant="ghost" disabled={isSubmitting} onClick={() => setGoogleProfile(undefined)}>
                Đổi tài khoản Google
              </Button>
            </div>
          ) : (
            <GoogleSignInButton
              onResult={completeGoogle}
              showDivider
              dividerText="hoặc"
              mode="signup"
            />
          )}
        </form>
      )}
    </>
  );

  const shortPlace = (a: SellerRegistration['pickupAddress']) =>
    [a.district, a.province].filter(Boolean).map((v) => v.replace('TP. Hồ Chí Minh', 'TP.HCM')).join(', ');
  const row = (label: string, value: string, empty: string) => ({ label, value: value.trim() || empty, muted: !value.trim() });
  const nameRow = row('Tên', fullName, 'Tên của bạn');
  const sameReturn = JSON.stringify(seller.pickupAddress) === JSON.stringify(seller.returnAddress);
  const awardedCoins = completedRegistration?.awardedCoins ?? 0;
  const memberTitle = <>Thẻ <br />thành viên</>;
  const tag: AuthTag = loginChallenge
    ? { id: '2fa', icon: 'shield', title: <>Thêm một <br />lớp khóa</> }
    : screen === 'seller-prompt'
      ? {
          id: 'done', icon: 'check', flip: true,
          title: awardedCoins > 0 ? `+${awardedCoins.toLocaleString('en-US')} xu` : memberTitle,
          rows: [row('Chủ thẻ', fullName, 'Tên của bạn'), ...(awardedCoins > 0 ? [row('Dùng ngay', 'Giảm vào đơn đầu tiên', '')] : [])],
        }
      : screen === 'address'
        ? {
            id: 'store', title: seller.storeName.trim() || 'Tiệm của bạn',
            rows: [
              row('Lấy hàng tại', shortPlace(seller.pickupAddress), 'Chưa chọn'),
              row('Trả hàng tại', sameReturn ? 'Cùng địa chỉ' : shortPlace(seller.returnAddress), 'Chưa chọn'),
            ],
          }
        : screen === 'bank'
          ? {
              id: 'bank', title: <>Tiền bán <br />về đây</>,
              rows: [row('Ngân hàng', seller.bankName, 'Chưa chọn'), row('Chủ tài khoản', seller.accountHolder, 'Chưa nhập')],
            }
          : screen === 'account'
            ? { id: 'member', title: memberTitle, rows: [nameRow, row('Dùng để', 'Mua đồ', ''), row('Quà chào', '3,000 xu', '')] }
            : { id: 'verify', title: memberTitle, rows: [nameRow, row('Đang chờ', 'Mã xác nhận', '')] };

  return (
    <div className="og-lawful-register" data-screen={screen} ref={topRef}>
      <div className="og-lawful-card">
        <RegisterVisualPanel tag={tag} />
        <div className="og-lawful-panel">
          <header className="og-lawful-nav">
            <button type="button" className="og-lawful-back" onClick={goBack}
              disabled={isSubmitting || (screen === 'account' && !loginChallenge && !onNavigateToLogin)}
              aria-label={pending ? 'Hủy đăng ký' : 'Quay lại'}>
              <img src="/auth/lawful-back.svg" alt="" />
            </button>
            <button type="button" className="og-lawful-brand" onClick={() => { void close(); }}
              disabled={isSubmitting || !onNavigateHome} title="Old but Gold (O.G Shop) — Về trang chủ">
              <span className="og-lawful-mark" aria-hidden="true">OG</span>
              O.G Shop
            </button>
            <button type="button" className="og-lawful-close" onClick={() => { void close(); }}
              disabled={isSubmitting || !onNavigateHome} aria-label="Đóng đăng ký">
              <img src="/auth/lawful-close.svg" alt="" />
            </button>
          </header>
          <div className={`og-lawful-content${showLoginFooter ? '' : ' og-lawful-content--no-footer'}`}>
            {content}
          </div>
          {showLoginFooter && (
            <footer className="og-lawful-login">
              Đã có tài khoản?{' '}
              <button type="button" onClick={onNavigateToLogin} disabled={isSubmitting}>Đăng nhập</button>
            </footer>
          )}
        </div>
      </div>
    </div>
  );
};
