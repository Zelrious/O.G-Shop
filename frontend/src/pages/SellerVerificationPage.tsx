import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BankSelect, useAuth } from '../features/auth';
import { ekycApi, CccdData, EkycStatus, verificationApi, FaceScanner, SecureAssetImage } from '../features/verification';
import { QuickFaceAuthModal } from '../features/verification/components/QuickFaceAuthModal';
import { returnCaseApi } from '../features/disputes/returnCaseApi';
import { Alert, Button, Modal, PriceTag, Select } from '../shared/components';
import './storefront.css';
import { Icon } from '../shared/components/Icon/Icon';
import { sellerSettingsApi, SellerSettings } from '../features/seller/sellerSettingsApi';
import { AddressFormDialog, profileApi, UserAddress, UserProfile } from '../features/profile';
import { EkycExpiryNotice } from '../features/verification/components/EkycExpiryNotice';

export const SellerVerificationPage: React.FC = () => {
  const { user, reloadCurrentUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isSeller = Boolean(user?.roles?.includes('SELLER'));
  const resumeNotificationId = Number(new URLSearchParams(location.search).get('resumeNotificationId')) || null;

  // State and refs to guard against infinite re-render loops
  const hasReloadedOnVerifiedRef = useRef<boolean>(false);
  const statusLoadedRef = useRef<boolean>(false);

  // Mode: Full eKYC workflow vs MVP Bypass
  const [showFullEkyc, setShowFullEkyc] = useState<boolean>(() => Boolean(user?.sellerApprovalRequired));
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showReverifyQuickAuth, setShowReverifyQuickAuth] = useState<boolean>(false);
  const [reverifyQuickAuthResultId, setReverifyQuickAuthResultId] = useState<string | null>(null);

  // Full eKYC state
  const [status, setStatus] = useState<EkycStatus | null>(null);
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  // Step 2: Upload CCCD 2 mặt & Chân dung tham chiếu
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [portraitFile, setPortraitFile] = useState<File | null>(null);
  const [frontPreview, setFrontPreview] = useState<string | null>(null);
  const [backPreview, setBackPreview] = useState<string | null>(null);
  const [portraitPreview, setPortraitPreview] = useState<string | null>(null);
  const [frontAssetId, setFrontAssetId] = useState<number | null>(null);
  const [backAssetId, setBackAssetId] = useState<number | null>(null);
  const [portraitAssetId, setPortraitAssetId] = useState<number | null>(null);

  // Step 3: Form data
  const [formData, setFormData] = useState<CccdData>({
    cccdNumber: '',
    fullName: '',
    dob: '',
    gender: 'Nam',
    hometown: '',
    address: '',
  });

  // Step 4: Face match webcam
  const [faceStage, setFaceStage] = useState<'CAPTURE' | 'PREVIEW'>('CAPTURE');
  const [capturedSelfie, setCapturedSelfie] = useState<string | null>(null);
  const [capturedSamples, setCapturedSamples] = useState<string[]>([]);
  const [isManualCapture, setIsManualCapture] = useState<boolean>(false);
  const [matchDetails, setMatchDetails] = useState<{
    distance: number;
    confidence: number;
    isMatch?: boolean;
    message?: string;
    thresholdUsed?: number;
  } | null>(null);

  // Complaint modal state (real UC49 system-issues API)
  const [showComplaintModal, setShowComplaintModal] = useState<boolean>(false);
  const [complaintTitle, setComplaintTitle] = useState<string>('');
  const [complaintContent, setComplaintContent] = useState<string>('');
  const [complaintCommandKey, setComplaintCommandKey] = useState<string>('');
  const [isSubmittingComplaint, setIsSubmittingComplaint] = useState<boolean>(false);
  const [complaintError, setComplaintError] = useState<string | null>(null);
  const [complaintSuccess, setComplaintSuccess] = useState<{ caseId: number; message: string } | null>(null);

  // Seller Store Registration State (for eKYC-verified users)
  const [sellerSettings, setSellerSettings] = useState<SellerSettings | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [addresses, setAddresses] = useState<UserAddress[]>([]);
  const [storeName, setStoreName] = useState<string>('');
  const [contactPhone, setContactPhone] = useState<string>('');
  const [pickupAddressId, setPickupAddressId] = useState<number | ''>('');
  const [returnAddressId, setReturnAddressId] = useState<number | ''>('');
  const [sameAddress, setSameAddress] = useState<boolean>(true);
  const [termsAccepted, setTermsAccepted] = useState<boolean>(false);
  const [isSubmittingSeller, setIsSubmittingSeller] = useState<boolean>(false);
  const [sellerFormError, setSellerFormError] = useState<string | null>(null);
  const [sellerFormSuccess, setSellerFormSuccess] = useState<string | null>(null);

  // Bank Info state if not linked yet
  const [newBankName, setNewBankName] = useState<string>('');
  const [newBankAccountNumber, setNewBankAccountNumber] = useState<string>('');
  const [newBankAccountHolder, setNewBankAccountHolder] = useState<string>('');

  const [showAddAddress, setShowAddAddress] = useState<boolean>(false);

  const loadSellerRegistrationData = useCallback(async () => {
    try {
      const [sett, addrs, prof] = await Promise.all([
        sellerSettingsApi.getSettings().catch(() => null),
        profileApi.getAddresses().catch(() => []),
        profileApi.getProfile().catch(() => null),
      ]);
      if (prof) {
        setUserProfile(prof);
      }
      if (sett) {
        setSellerSettings(sett);
        setStoreName(sett.storeName || (user?.fullName ? `${user.fullName}'s Shop` : ''));
        setContactPhone(sett.hotlinePhone || user?.phoneNumber || '');
        if (sett.pickupAddressId) setPickupAddressId(sett.pickupAddressId);
        else if (addrs.length > 0) setPickupAddressId(addrs[0].id);
        if (sett.returnAddressId) setReturnAddressId(sett.returnAddressId);
        else if (addrs.length > 0) setReturnAddressId(addrs[0].id);
      } else {
        setStoreName(user?.fullName ? `${user.fullName}'s Shop` : '');
        setContactPhone(user?.phoneNumber || '');
        if (addrs.length > 0) {
          setPickupAddressId(addrs[0].id);
          setReturnAddressId(addrs[0].id);
        }
      }
      setAddresses(addrs);
    } catch (err) {
      console.warn('Cannot load seller settings or addresses:', err);
    }
  }, [user]);

  const loadStatus = useCallback(async () => {
    if (!statusLoadedRef.current) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const data = await ekycApi.getStatus();
      statusLoadedRef.current = true;
      setStatus(data);
      if (data.hasProfile || data.hasVerifiedProfile) {
        setShowFullEkyc(true);
      }
      if (!isSeller && (data.state === 'PENDING' || data.state === 'VERIFIED')) {
        setCurrentStep(5);
        if (data.state === 'VERIFIED' && !hasReloadedOnVerifiedRef.current) {
          hasReloadedOnVerifiedRef.current = true;
          void reloadCurrentUser();
        }
      } else if (data.submittedData) {
        setFormData(data.submittedData);
        if (data.frontAssetId) setFrontAssetId(data.frontAssetId);
        if (data.backAssetId) setBackAssetId(data.backAssetId);
      }
    } catch (err: unknown) {
      // In mock/test environments, ignore backend connect error unless explicitly triggered
      console.warn('Cannot load eKYC status:', err);
    } finally {
      setIsLoading(false);
    }
  }, [isSeller, reloadCurrentUser]);

  const userId = user?.userId;

  useEffect(() => {
    if (!userId) {
      navigate('/login');
      return;
    }
    const sp = new URLSearchParams(location.search);
    if (sp.get('step') === '2') {
      setCurrentStep(2);
    }
    if (sp.get('reverify') === 'true' && sp.get('step') !== '2') {
      setShowReverifyQuickAuth(true);
    }
    if (showFullEkyc || user?.sellerApprovalRequired || user?.verifiedSeller || Boolean(resumeNotificationId)) {
      void loadStatus();
    }
    void loadSellerRegistrationData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, showFullEkyc, location.search, navigate]);

  useEffect(() => {
    const isReverify = location.search.includes('reverify');
    if (
      resumeNotificationId &&
      isSeller &&
      !isReverify &&
      (currentStep === 1 || currentStep === 5) &&
      status?.state !== 'IN_PROGRESS'
    ) {
      navigate(`/notifications?resumeNotificationId=${resumeNotificationId}`, { replace: true });
    }
  }, [resumeNotificationId, isSeller, location.search, currentStep, status?.state, navigate]);

  const handleOpenComplaint = () => {
    const profileTag = status?.profileId ? `Hồ sơ #${status.profileId}` : 'Hồ sơ eKYC';
    setComplaintTitle(`Khiếu nại kết quả xét duyệt eKYC (${profileTag})`);
    setComplaintContent('');
    setComplaintError(null);
    setComplaintSuccess(null);
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setComplaintCommandKey(`EKYC-REJECT:${status?.profileId ?? 'NA'}:${randomPart}`);
    setShowComplaintModal(true);
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || isSubmittingComplaint) return;
    const trimmedContent = complaintContent.trim();
    if (trimmedContent.length < 10) {
      setComplaintError('Nội dung khiếu nại cần ít nhất 10 ký tự để kỹ thuật viên có đủ thông tin.');
      return;
    }

    const titlePrefix = complaintTitle.trim() || 'Khiếu nại kết quả xét duyệt eKYC';
    const revisionMeta = status?.profileId
      ? `Hồ sơ eKYC #${status.profileId} (phiên bản #${status.revisionNo || 1})`
      : 'Hồ sơ eKYC';
    const fullDescription = `[${titlePrefix}] ${trimmedContent}`;
    const evidenceText = status?.rejectionReason
      ? `${revisionMeta} - Lý do từ chối ghi nhận: ${status.rejectionReason}`
      : revisionMeta;

    setIsSubmittingComplaint(true);
    setComplaintError(null);
    try {
      const createdCase = await returnCaseApi.createSystemIssue(
        fullDescription,
        {},
        evidenceText,
        complaintCommandKey || `EKYC-REJECT:${status?.profileId ?? 'NA'}:${Date.now()}`,
      );
      setShowComplaintModal(false);
      setComplaintSuccess({
        caseId: createdCase.caseId,
        message: `Khiếu nại #${createdCase.caseId} của bạn đã được gửi.`,
      });
    } catch (err: unknown) {
      setComplaintError(
        err instanceof Error ? err.message : 'Không thể gửi khiếu nại lúc này. Vui lòng thử lại.',
      );
    } finally {
      setIsSubmittingComplaint(false);
    }
  };

  const handleCloseReverifyQuickAuth = useCallback(() => {
    setShowReverifyQuickAuth(false);
    if (location.search.includes('reverify')) {
      navigate(isSeller ? '/seller/verification' : '/profile', { replace: true });
    }
  }, [isSeller, location.search, navigate]);

  const handleNeedEkycReverify = useCallback(() => {
    setShowReverifyQuickAuth(false);
    setCurrentStep(2);
  }, []);

  const handleReverifyQuickAuthSuccess = useCallback(async (quickAuthResultId: string) => {
    setReverifyQuickAuthResultId(quickAuthResultId);
    setShowReverifyQuickAuth(false);
    setIsLoading(true);
    setError(null);
    try {
      const res = await ekycApi.startOrResume(quickAuthResultId);
      setStatus((prev) => prev ? {
        ...prev,
        state: 'IN_PROGRESS',
        profileId: res.profileId,
        revisionNo: res.revisionNo,
        rejectionReason: undefined,
      } : {
        hasProfile: true,
        canSubmit: true,
        isSeller: false,
        nonmatchCount: 0,
        state: 'IN_PROGRESS',
        profileId: res.profileId,
        revisionNo: res.revisionNo,
      });
      setFrontFile(null);
      setBackFile(null);
      setPortraitFile(null);
      setFrontPreview(null);
      setBackPreview(null);
      setPortraitPreview(null);
      setFrontAssetId(null);
      setBackAssetId(null);
      setPortraitAssetId(null);
      setFormData({
        cccdNumber: '',
        fullName: '',
        dob: '',
        gender: 'Nam',
        hometown: '',
        address: '',
      });
      setCapturedSelfie(null);
      setCapturedSamples([]);
      setMatchDetails(null);
      setFaceStage('CAPTURE');
      setCurrentStep(2);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể khởi tạo phiên xác thực lại.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleStartReverification = async () => {
    // eKYC đã hết hạn thì không còn ảnh mẫu để quét khuôn mặt nhanh: làm lại thẳng (đúng CCCD cũ, KTV duyệt).
    if (!status?.referenceExpired && (status?.state === 'VERIFIED' || user?.verifiedSeller)) {
      setShowReverifyQuickAuth(true);
      return;
    }
    setIsLoading(true);
    setError(null);
    setReverifyQuickAuthResultId(null); // Clear previous result
    try {
      const res = await ekycApi.startOrResume();
      if (res.state === 'QUICK_AUTH_REQUIRED') {
        setShowReverifyQuickAuth(true);
        return;
      }
      setStatus((prev) => prev ? {
        ...prev,
        state: 'IN_PROGRESS',
        profileId: res.profileId,
        revisionNo: res.revisionNo,
        rejectionReason: undefined,
      } : null);
      setFrontFile(null);
      setBackFile(null);
      setPortraitFile(null);
      setFrontPreview(null);
      setBackPreview(null);
      setPortraitPreview(null);
      setFrontAssetId(null);
      setBackAssetId(null);
      setPortraitAssetId(null);
      setFormData({
        cccdNumber: '',
        fullName: '',
        dob: '',
        gender: 'Nam',
        hometown: '',
        address: '',
      });
      setCapturedSelfie(null);
      setCapturedSamples([]);
      setMatchDetails(null);
      setFaceStage('CAPTURE');
      setCurrentStep(2);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể khởi tạo phiên xác thực lại.');
    } finally {
      setIsLoading(false);
    }
  };

  if (!user) {
    navigate('/login');
    return null;
  }

  // MVP Activation Handler
  const handleActivate = async () => {
    if (isLoading || isSeller) return;

    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      await verificationApi.activateMvpSeller();
      await reloadCurrentUser();
      setSuccessMessage(
        'Kích hoạt quyền Người bán thành công!'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Kích hoạt quyền Người bán thất bại.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitSellerRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setSellerFormError(null);
    if (!storeName.trim() || storeName.trim().length < 3) {
      setSellerFormError('Tên cửa hàng tối thiểu 3 ký tự.');
      return;
    }
    const phoneRegex = /^(0|\+84)[35789][0-9]{8}$/;
    if (!contactPhone.trim() || !phoneRegex.test(contactPhone.trim())) {
      setSellerFormError('Số điện thoại chưa đúng, cần 10 số như 0901234567.');
      return;
    }
    if (!pickupAddressId) {
      setSellerFormError('Vui lòng chọn nơi lấy hàng.');
      return;
    }
    if (!termsAccepted) {
      setSellerFormError('Vui lòng đồng ý với quy định bán hàng.');
      return;
    }

    setIsSubmittingSeller(true);
    try {
      // 1. If bank info was provided for the first time, save bank account
      const hasBank = Boolean(sellerSettings?.bankAccountNumberMasked || userProfile?.bankAccountNumberMasked || userProfile?.bankName);
      if (!hasBank && newBankName.trim() && newBankAccountNumber.trim() && newBankAccountHolder.trim()) {
        await profileApi.updateBankAccount({
          bankName: newBankName.trim(),
          bankAccountNumber: newBankAccountNumber.trim(),
          bankAccountHolder: newBankAccountHolder.trim().toUpperCase(),
        }).catch(() => null);
      }

      // 2. Save seller settings
      const finalReturnId = sameAddress ? pickupAddressId : (returnAddressId || pickupAddressId);
      await sellerSettingsApi.updateSettings({
        storeName: storeName.trim(),
        pickupAddressId: Number(pickupAddressId),
        returnAddressId: Number(finalReturnId),
      });

      // 3. Activate SELLER role on backend
      await verificationApi.activateMvpSeller();

      // 4. Reload user session
      await reloadCurrentUser();

      setSellerFormSuccess('Cửa hàng đã mở. Đang chuyển vào kênh người bán…');
      setSuccessMessage('Đang chuyển vào kênh người bán…');
      setTimeout(() => {
        navigate(resumeNotificationId ? `/notifications?resumeNotificationId=${resumeNotificationId}` : '/seller/products', { replace: Boolean(resumeNotificationId) });
      }, 1500);
    } catch (err: unknown) {
      setSellerFormError(err instanceof Error ? err.message : 'Kích hoạt quyền Người bán thất bại.');
    } finally {
      setIsSubmittingSeller(false);
    }
  };

  // eKYC Handlers
  const handleStartEkyc = async () => {
    if (!status?.referenceExpired && (status?.state === 'VERIFIED' || user?.verifiedSeller)) {
      setShowReverifyQuickAuth(true);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await ekycApi.startOrResume();
      if (res.state === 'QUICK_AUTH_REQUIRED') {
        setShowReverifyQuickAuth(true);
        return;
      }
      setCurrentStep(2);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể bắt đầu phiên eKYC.');
    } finally {
      setIsLoading(false);
    }
  };

  const invalidateOcrResult = () => {
    setFrontAssetId(null);
    setBackAssetId(null);
    setPortraitAssetId(null);
    setFormData({
      cccdNumber: '',
      fullName: '',
      dob: '',
      gender: 'Nam',
      hometown: '',
      address: '',
    });
    setCapturedSelfie(null);
    setCapturedSamples([]);
    setMatchDetails(null);
    setFaceStage('CAPTURE');
    setCurrentStep(2);
    setSuccessMessage(null);
  };

  const handleFrontFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      invalidateOcrResult();
      setFrontFile(file);
      try {
        setFrontPreview(URL.createObjectURL(file));
      } catch {
        setFrontPreview('blob:front-preview');
      }
      setError(null);
    }
  };

  const handleBackFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      invalidateOcrResult();
      setBackFile(file);
      try {
        setBackPreview(URL.createObjectURL(file));
      } catch {
        setBackPreview('blob:back-preview');
      }
      setError(null);
    }
  };

  const handlePortraitFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      invalidateOcrResult();
      setPortraitFile(file);
      try {
        setPortraitPreview(URL.createObjectURL(file));
      } catch {
        setPortraitPreview('blob:portrait-preview');
      }
      setError(null);
    }
  };

  const handleScanOcr = async () => {
    if (!frontFile || !backFile || !portraitFile) {
      setError('Vui lòng tải lên đầy đủ cả 3 ảnh bắt buộc: Mặt trước CCCD, Mặt sau CCCD và Ảnh thẻ chân dung 3x4 / 4x6.');
      return;
    }

    invalidateOcrResult();
    setIsLoading(true);
    setError(null);

    try {
      const res = await ekycApi.uploadCccd(frontFile, backFile, portraitFile);
      setFrontAssetId(res.frontAssetId);
      setBackAssetId(res.backAssetId ?? null);
      setPortraitAssetId(res.portraitAssetId ?? null);
      setFormData(res.ocrData);
      setCurrentStep(3);
    } catch (err: unknown) {
      invalidateOcrResult();
      setError(err instanceof Error ? err.message : 'Chưa đọc được thông tin trên CCCD. Thử lại với ảnh rõ hơn.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleProceedToStep4 = () => {
    setCurrentStep(4);
    setFaceStage('CAPTURE');
    setCapturedSelfie(null);
    setCapturedSamples([]);
    setIsManualCapture(false);
    setMatchDetails(null);
    setError(null);
    setSuccessMessage(null);
  };

  const handleScanSuccess = (
    validPhoto: string,
    details: { distance: number; confidence: number; isMatch: boolean; message?: string; thresholdUsed?: number; isManualCapture?: boolean }
  ) => {
    setCapturedSelfie(validPhoto);
    setIsManualCapture(Boolean(details.isManualCapture));
    setCapturedSamples((prev) => (prev.includes(validPhoto) ? prev : [...prev, validPhoto].slice(-5)));
    setMatchDetails({
      distance: details.distance,
      confidence: details.confidence,
      isMatch: true,
      message: details.message || (details.isManualCapture
        ? 'Đã chụp ảnh khuôn mặt thành công để gửi KTV xét duyệt thủ công.'
        : 'Xác thực khuôn mặt thành công!'),
      thresholdUsed: details.thresholdUsed || 0.50,
    });
    setFaceStage('PREVIEW');
    setSuccessMessage(
      details.isManualCapture
        ? 'Đã chụp ảnh khuôn mặt. Kỹ thuật viên sẽ đối chiếu khi duyệt hồ sơ.'
        : 'Khuôn mặt khớp với hồ sơ.'
    );
  };

  const handleRetakeFace = () => {
    setCapturedSelfie(null);
    setCapturedSamples([]);
    setIsManualCapture(false);
    setMatchDetails(null);
    setError(null);
    setSuccessMessage(null);
    setFaceStage('CAPTURE');
  };

  const handleSubmitProfile = async () => {
    if (!frontAssetId) {
      setError('Thiếu ảnh mặt trước CCCD. Vui lòng quay lại bước 2 để tải lên.');
      return;
    }
    if (!capturedSelfie) {
      setError('Chưa có ảnh chân dung sinh trắc học. Vui lòng chụp ảnh khuôn mặt trước.');
      return;
    }
    if (matchDetails && !matchDetails.isMatch) {
      setError('Khuôn mặt chưa đạt yêu cầu. Vui lòng chụp lại ảnh hợp lệ trước khi gửi duyệt.');
      return;
    }
    if (!frontAssetId || !backAssetId || !portraitAssetId) {
      setError('Thiếu thông tin ảnh định danh (Mặt trước CCCD, Mặt sau CCCD hoặc Ảnh chân dung). Vui lòng tải lại ảnh hợp lệ.');
      return;
    }

    // Lấy quickAuthResultId nếu đang làm lại eKYC (đã có hồ sơ VERIFIED)
    const needsQuickAuth = !status?.referenceExpired && (status?.state === 'VERIFIED' || user?.verifiedSeller);
    const quickAuthResultId = needsQuickAuth ? (reverifyQuickAuthResultId || undefined) : undefined;

    setIsLoading(true);
    setError(null);

    try {
      const res = await ekycApi.submitVerification(
        formData,
        capturedSelfie,
        frontAssetId,
        backAssetId,
        quickAuthResultId,
        capturedSamples.filter((sample) => sample !== capturedSelfie),
        portraitAssetId,
        isManualCapture
      );

      setStatus((prev) => ({
        hasProfile: true,
        canSubmit: false,
        isSeller: false,
        nonmatchCount: 0,
        ...prev,
        state: 'PENDING',
        profileId: res.profileId,
        matchDistance: res.distance,
        confidenceScore: res.confidenceScore,
        submittedData: formData,
      }));
      setMatchDetails({
        distance: res.distance,
        confidence: res.confidenceScore,
        isMatch: true,
        message: res.message,
      });
      setCurrentStep(5);
      setSuccessMessage('Hồ sơ eKYC của bạn đã được gửi thành công. Kỹ thuật viên sẽ xem trong 24 giờ làm việc.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Nộp hồ sơ định danh thất bại.');
    } finally {
      setIsLoading(false);
    }
  };

  const isVerifiedEkyc = Boolean(
    user?.verifiedSeller ||
    status?.hasVerifiedProfile ||
    status?.state === 'VERIFIED' ||
    sellerSettings?.verifiedSeller
  );

  // Người bán cũ có thể chưa có hồ sơ eKYC còn hạn; chỉ kết luận khi máy chủ đã trả lời.
  const needsVerification = !isVerifiedEkyc && sellerSettings?.verifiedSeller === false;

  const isReverifyMode = location.search.includes('reverify');
  const isReverifying = isReverifyMode || currentStep > 1 || status?.state === 'IN_PROGRESS';

  const quickAuthModal = (
    <QuickFaceAuthModal
      isOpen={showReverifyQuickAuth}
      onClose={handleCloseReverifyQuickAuth}
      onSuccess={handleReverifyQuickAuthSuccess}
      onNeedEkyc={handleNeedEkycReverify}
      title="Quét khuôn mặt"
      description="Xác nhận đây là bạn trước khi gửi CCCD mới."
    />
  );
  const resumeNotice = resumeNotificationId && (
    <div className="og-notice og-notice--warning">
      <Icon name="bell" size={18} />
      <p>Hoàn tất bước này để tiếp tục mở thông báo #{resumeNotificationId}.</p>
      <Link to="/notifications" className="og-button og-button--outline og-button--sm">Về danh sách thông báo</Link>
    </div>
  );
  const coinsNotice = location.state?.registrationCoins === 3000 && <Alert type="success">Đăng ký thành công. Bạn đã nhận 3,000 xu.</Alert>;

  // A. Đã là Người bán, không trong luồng xác minh lại
  if (isSeller && !isReverifying && currentStep === 1) {
    return (
      <div className="og-verify">
        <section className="og-panel og-verify__status">
          <PriceTag size="lg">{needsVerification ? 'Chưa xác minh' : 'Đã xác minh'}</PriceTag>
          <h1 className="og-title-m">{needsVerification ? 'Xác minh danh tính để bán hàng' : 'Cửa hàng của bạn đang mở'}</h1>
          <p>{sellerSettings?.storeName || `${user.fullName}'s Shop`}</p>
          <div className="og-flow__actions">
            {!needsVerification ? <>
              <Button onClick={() => navigate('/seller/dashboard')}>Vào kênh người bán</Button>
              <Button variant="outline" onClick={handleStartReverification} isLoading={isLoading}>Đổi CCCD khác</Button>
            </> : <>
              <Button onClick={handleStartReverification} isLoading={isLoading}>Bắt đầu xác minh</Button>
              <Button variant="outline" onClick={() => navigate('/seller/dashboard')}>Vào kênh người bán</Button>
            </>}
            <Button variant="ghost" onClick={() => navigate('/profile')}>Về hồ sơ</Button>
          </div>
        </section>
        {error && <Alert type="danger">{error}</Alert>}
        <EkycExpiryNotice status={status} onRenew={handleStartReverification} isLoading={isLoading} />
        {quickAuthModal}
      </div>
    );
  }

  // B. Đã xác minh danh tính, chưa mở cửa hàng
  if (isVerifiedEkyc && !isSeller && !isReverifyMode && currentStep === 1) {
    const linkedBank = sellerSettings?.bankAccountNumberMasked || userProfile?.bankAccountNumberMasked;
    const hasLinkedBank = Boolean(linkedBank || userProfile?.bankName);
    const addressOptions = addresses.map((addr) => ({
      value: String(addr.id),
      label: `${addr.recipientName}, ${addr.phoneNumber}`,
      description: `${addr.detailAddress}, ${addr.ward}, ${addr.district}, ${addr.province}`,
    }));

    return (
      <div className="og-verify">
        <h1 className="og-title-l">Mở cửa hàng</h1>
        {resumeNotice}
        <div className="og-notice og-notice--success">
          <Icon name="check" size={18} />
          <p>Danh tính đã xác minh. Điền thông tin cửa hàng là bạn bán được ngay.</p>
          <Button variant="ghost" size="sm" type="button" onClick={handleStartReverification} isLoading={isLoading}>Đổi CCCD khác</Button>
        </div>
        {error && <Alert type="danger">{error}</Alert>}
        {sellerFormSuccess && <Alert type="success">{sellerFormSuccess}</Alert>}
        {sellerFormError && <Alert type="danger">{sellerFormError}</Alert>}

        <form className="og-return" onSubmit={handleSubmitSellerRegistration}>
          <section className="og-panel og-form">
            <h2 className="og-title-s">Tên và số liên hệ</h2>
            <div className="og-form__row">
              <label>Tên cửa hàng<input className="og-input" value={storeName} onChange={(e) => setStoreName(e.target.value)} required /></label>
              <label>Số điện thoại<input className="og-input" type="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="0901234567" required /></label>
            </div>
          </section>

          <section className="og-panel og-form">
            <h2 className="og-title-s">Nơi lấy và nhận hàng</h2>
            {addresses.length > 0 ? <>
              <Select
                label="Nơi lấy hàng"
                value={String(pickupAddressId)}
                options={addressOptions}
                onChange={(value) => {
                  setPickupAddressId(Number(value));
                  if (sameAddress) setReturnAddressId(Number(value));
                }}
              />
              <label className="og-check">
                <input
                  type="checkbox"
                  checked={sameAddress}
                  onChange={(e) => {
                    setSameAddress(e.target.checked);
                    if (e.target.checked && pickupAddressId) setReturnAddressId(pickupAddressId);
                  }}
                />
                Nhận hàng trả tại cùng địa chỉ
              </label>
              {!sameAddress && <Select label="Nơi nhận hàng trả" value={String(returnAddressId)} options={addressOptions} onChange={(value) => setReturnAddressId(Number(value))} />}
            </> : <p>Bạn chưa có địa chỉ nào.</p>}
            <div className="og-flow__actions"><Button variant={addresses.length ? 'outline' : 'primary'} type="button" onClick={() => setShowAddAddress(true)}>Thêm địa chỉ mới</Button></div>
          </section>

          <section className="og-panel og-form">
            <h2 className="og-title-s">Tài khoản nhận tiền</h2>
            {hasLinkedBank ? (
              <dl className="og-facts">
                <div><dt>Ngân hàng</dt><dd>{sellerSettings?.bankName || userProfile?.bankName}</dd></div>
                {linkedBank && <div><dt>Số tài khoản</dt><dd>{linkedBank}</dd></div>}
                <div><dt>Chủ tài khoản</dt><dd>{sellerSettings?.bankAccountHolder || userProfile?.bankAccountHolder || user?.fullName}</dd></div>
              </dl>
            ) : <>
              <BankSelect id="open-shop-bank" label="Ngân hàng" value={newBankName} onChange={setNewBankName} required />
              <div className="og-form__row">
                <label>Số tài khoản<input className="og-input" inputMode="numeric" value={newBankAccountNumber} onChange={(e) => setNewBankAccountNumber(e.target.value)} required /></label>
                <label>Tên chủ tài khoản<input className="og-input" value={newBankAccountHolder} onChange={(e) => setNewBankAccountHolder(e.target.value)} placeholder="NGUYEN VAN A" required /></label>
              </div>
            </>}
          </section>

          <section className="og-panel og-form">
            <h2 className="og-title-s">Quy định bán hàng</h2>
            <ul>
              <li>O.G Shop giữ tiền tới khi người mua nhận và ưng món đồ, rồi chuyển cho bạn.</li>
              <li>Chụp ảnh thật, kể rõ tình trạng và phụ kiện đi kèm.</li>
              <li>Không bán hàng giả, không nhận chuyển khoản ngoài O.G Shop.</li>
            </ul>
            <label className="og-check"><input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} required />Tôi đồng ý và sẽ làm đúng các quy định này</label>
          </section>

          <div className="og-flow__actions">
            <Button size="lg" type="submit" isLoading={isSubmittingSeller}>Mở cửa hàng</Button>
            <Button variant="ghost" type="button" onClick={() => navigate('/profile')} disabled={isSubmittingSeller}>Để sau</Button>
          </div>
        </form>

        {showAddAddress && (
          <AddressFormDialog
            defaultChecked={addresses.length === 0}
            onClose={() => setShowAddAddress(false)}
            onSaved={(created) => {
              setAddresses((prev) => [created, ...prev]);
              setPickupAddressId(created.id);
              if (sameAddress) setReturnAddressId(created.id);
              setSellerFormError(null);
              setShowAddAddress(false);
            }}
          />
        )}
        {quickAuthModal}
      </div>
    );
  }

  // C. Xác minh danh tính
  if (isVerifiedEkyc || showFullEkyc || (user.sellerApprovalRequired && !isSeller)) {
    const done = status?.state === 'VERIFIED' || isSeller;
    const submitted = status?.submittedData ?? formData;
    const setField = (field: keyof CccdData) => (e: React.ChangeEvent<HTMLInputElement>) => setFormData({ ...formData, [field]: e.target.value });
    const flowStep = currentStep >= 2 && currentStep <= 4 ? currentStep - 1 : 0;

    return (
      <div className="og-verify">
        <h1 className="og-title-l">Xác minh danh tính</h1>
        {resumeNotice}
        {coinsNotice}

        {status?.state === 'REJECTED' ? <>
          <section className="og-panel og-verify__status">
            <PriceTag size="lg" tone="muted">Chưa được duyệt</PriceTag>
            <h2 className="og-title-m">Hồ sơ cần làm lại</h2>
            <p>{status.rejectionReason || 'Thông tin hoặc ảnh giấy tờ chưa đạt yêu cầu.'}</p>
            <div className="og-flow__actions">
              <Button type="button" onClick={handleStartReverification} isLoading={isLoading}>Làm lại hồ sơ</Button>
              <Button variant="outline" type="button" onClick={handleOpenComplaint}>Khiếu nại kết quả</Button>
              <Button variant="ghost" type="button" onClick={() => navigate(-1)}>Quay lại</Button>
            </div>
          </section>
          {error && <Alert type="danger">{error}</Alert>}
          {complaintSuccess && <Alert type="success">{complaintSuccess.message}{' '}<Link to="/system-complaints">Theo dõi khiếu nại</Link></Alert>}
          <section className="og-panel og-return">
            <h2 className="og-title-s">Hồ sơ đã gửi</h2>
            <dl className="og-facts">
              <div><dt>Số CCCD</dt><dd>{submitted.cccdNumber || 'Chưa có'}</dd></div>
              <div><dt>Họ và tên</dt><dd>{submitted.fullName || 'Chưa có'}</dd></div>
              <div><dt>Ngày sinh</dt><dd>{submitted.dob || 'Chưa có'}</dd></div>
              <div><dt>Giới tính</dt><dd>{submitted.gender || 'Chưa có'}</dd></div>
              <div><dt>Quê quán</dt><dd>{submitted.hometown || 'Chưa có'}</dd></div>
              <div><dt>Nơi thường trú</dt><dd>{submitted.address || 'Chưa có'}</dd></div>
            </dl>
            <div className="og-id-photos">
              {([['Mặt trước CCCD', status.frontAssetId || frontAssetId], ['Mặt sau CCCD', status.backAssetId || backAssetId], ['Ảnh chân dung', status.portraitAssetId || portraitAssetId], ['Ảnh khuôn mặt', status.liveAssetId]] as const).map(([label, id]) => (
                <figure key={label}><SecureAssetImage assetId={id} alt={label} style={{ width: '100%', height: '100%', objectFit: 'contain' }} fallbackText="Chưa có ảnh" /><figcaption>{label}</figcaption></figure>
              ))}
            </div>
          </section>

          {showComplaintModal && (
            <Modal
              title="Khiếu nại kết quả"
              busy={isSubmittingComplaint}
              onClose={() => setShowComplaintModal(false)}
              footer={<><Button variant="ghost" type="button" onClick={() => setShowComplaintModal(false)} disabled={isSubmittingComplaint}>Hủy</Button><Button type="submit" form="ekyc-complaint" isLoading={isSubmittingComplaint}>Gửi khiếu nại</Button></>}
            >
              <form id="ekyc-complaint" className="og-form" onSubmit={handleSubmitComplaint}>
                {complaintError && <Alert type="danger">{complaintError}</Alert>}
                <label>Tiêu đề<input className="og-input" value={complaintTitle} onChange={(e) => setComplaintTitle(e.target.value)} required disabled={isSubmittingComplaint} /></label>
                <label>Vì sao hồ sơ của bạn hợp lệ?<textarea className="og-input" rows={4} value={complaintContent} onChange={(e) => setComplaintContent(e.target.value)} required disabled={isSubmittingComplaint} placeholder="Ít nhất 10 ký tự" /></label>
                <p>Đừng ghi số CCCD, số điện thoại hay email.</p>
              </form>
            </Modal>
          )}
        </> : <>
          {flowStep > 0 && (
            <div className="og-verify__steps">
              <p>Bước {flowStep} trên 3</p>
              <div className="og-verify__bar" aria-hidden="true">{[1, 2, 3].map((n) => <span key={n} className={n <= flowStep ? 'is-on' : ''} />)}</div>
            </div>
          )}
          {error && <Alert type="danger">{error}</Alert>}
          {successMessage && <Alert type="success">{successMessage}</Alert>}

          {currentStep === 1 && (
            <section className="og-panel og-return">
              <h2 className="og-title-m">Chuẩn bị khoảng 3 phút</h2>
              <ul>
                <li>CCCD gắn chip bản gốc, còn hạn.</li>
                <li>Một ảnh chân dung 3x4 hoặc 4x6, chụp thẳng, rõ mặt.</li>
                <li>Camera và chỗ đủ sáng, không đeo khẩu trang hay kính râm.</li>
              </ul>
              <p className="og-muted">Kỹ thuật viên duyệt hồ sơ trong 24 giờ làm việc. Trong lúc chờ bạn vẫn mua hàng bình thường.</p>
              <div className="og-flow__actions">
                <Button onClick={handleStartEkyc} isLoading={isLoading}>Bắt đầu xác minh</Button>
                <Button variant="ghost" onClick={() => navigate('/profile')}>Để sau</Button>
              </div>
            </section>
          )}

          {currentStep === 2 && (
            <section className="og-panel og-return">
              <h2 className="og-title-m">Chụp giấy tờ</h2>
              <div className="og-id-uploads">
                <IdUpload id="frontCccdInput" label="Mặt trước CCCD" note="Đủ 4 góc, không lóa" preview={frontPreview} onChange={handleFrontFileChange} />
                <IdUpload id="backCccdInput" label="Mặt sau CCCD" note="Rõ chip và dòng mã dưới cùng" preview={backPreview} onChange={handleBackFileChange} />
                <IdUpload id="portraitInput" label="Ảnh chân dung" note="Nhìn thẳng, rõ mặt" preview={portraitPreview} onChange={handlePortraitFileChange} />
              </div>
              <div className="og-flow__actions">
                <Button onClick={handleScanOcr} isLoading={isLoading} disabled={!frontFile || !backFile || !portraitFile}>Tiếp tục</Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (isSeller) {
                      navigate('/seller/verification');
                    } else if (isReverifyMode) {
                      navigate('/profile');
                    } else {
                      setCurrentStep(1);
                    }
                  }}
                >
                  Quay lại
                </Button>
              </div>
            </section>
          )}

          {currentStep === 3 && (
            <section className="og-panel og-form">
              <h2 className="og-title-m">Kiểm tra thông tin</h2>
              <p>{formData.mrzVerified ? 'Mặt trước và mặt sau khớp nhau. Sửa lại nếu có chỗ sai.' : 'Thông tin đọc từ CCCD, sửa lại nếu có chỗ sai.'}</p>
              <div className="og-form__row">
                <label>Số CCCD<input className="og-input" inputMode="numeric" value={formData.cccdNumber} onChange={setField('cccdNumber')} required /></label>
                <label>Họ và tên<input className="og-input" value={formData.fullName} onChange={setField('fullName')} required /></label>
                <label>Ngày sinh<input className="og-input" value={formData.dob} onChange={setField('dob')} required /></label>
                <Select label="Giới tính" value={formData.gender} options={[{ value: 'Nam', label: 'Nam' }, { value: 'Nữ', label: 'Nữ' }]} onChange={(gender) => setFormData({ ...formData, gender })} />
              </div>
              <label>Quê quán<input className="og-input" value={formData.hometown} onChange={setField('hometown')} /></label>
              <label>Nơi thường trú<input className="og-input" value={formData.address} onChange={setField('address')} required /></label>
              <div className="og-flow__actions">
                <Button onClick={handleProceedToStep4} disabled={!formData.cccdNumber || !formData.fullName || !formData.dob}>Thông tin đúng, tiếp tục</Button>
                <Button variant="ghost" onClick={() => setCurrentStep(2)}>Chụp lại giấy tờ</Button>
              </div>
            </section>
          )}

          {currentStep === 4 && (
            <section className="og-panel og-return">
              <h2 className="og-title-m">Quét khuôn mặt</h2>
              {faceStage === 'CAPTURE' ? (
                <FaceScanner frontAssetId={frontAssetId} portraitAssetId={portraitAssetId} onScanSuccess={handleScanSuccess} onBack={() => setCurrentStep(3)} />
              ) : <>
                {!matchDetails?.isMatch && <Alert type="danger">{matchDetails?.message || 'Khuôn mặt chưa khớp với giấy tờ.'}</Alert>}
                <div className="og-id-photos">
                  {([['Mặt trước CCCD', frontPreview], ['Mặt sau CCCD', backPreview], ['Ảnh chân dung', portraitPreview], ['Ảnh khuôn mặt', capturedSelfie]] as const).map(([label, src]) => src && <figure key={label}><img src={src} alt={label} /><figcaption>{label}</figcaption></figure>)}
                </div>
                <div className="og-flow__actions">
                  {matchDetails?.isMatch && <Button onClick={handleSubmitProfile} isLoading={isLoading}>Gửi hồ sơ</Button>}
                  <Button variant={matchDetails?.isMatch ? 'outline' : 'primary'} onClick={handleRetakeFace} disabled={isLoading}>Chụp lại khuôn mặt</Button>
                  <Button variant="ghost" onClick={() => setCurrentStep(3)} disabled={isLoading}>Quay lại</Button>
                </div>
              </>}
            </section>
          )}

          {currentStep === 5 && (
            <section className="og-panel og-verify__status">
              <PriceTag size="lg">{done ? 'Đã xác minh' : 'Đang chờ duyệt'}</PriceTag>
              <h2 className="og-title-m">{done ? 'Danh tính của bạn đã được xác minh' : 'Hồ sơ đã gửi'}</h2>
              {!done && <p>Kỹ thuật viên thường duyệt trong 24 giờ làm việc. Bạn vẫn mua hàng bình thường.</p>}
              <div className="og-flow__actions">
                {status?.state === 'PENDING' && <Button onClick={() => void loadStatus()} isLoading={isLoading}>Kiểm tra lại trạng thái</Button>}
                {done && (isSeller
                  ? <Button onClick={() => navigate('/seller/dashboard')}>Vào kênh người bán</Button>
                  : <Button onClick={() => setCurrentStep(1)}>Mở cửa hàng</Button>)}
                {done && <Button variant="outline" onClick={handleStartReverification} isLoading={isLoading}>Đổi CCCD khác</Button>}
                <Button variant="ghost" onClick={() => navigate('/profile')}>Về hồ sơ</Button>
              </div>
            </section>
          )}
        </>}
        {quickAuthModal}
      </div>
    );
  }

  // D. Chưa xác minh: xác minh thật, hoặc kích hoạt nhanh khi máy chủ bật chế độ thử nghiệm
  return (
    <div className="og-verify">
      <h1 className="og-title-l">Mở cửa hàng</h1>
      {resumeNotice}
      {coinsNotice}
      {error && <Alert type="danger">{error}</Alert>}
      {successMessage && <Alert type="success">{successMessage}</Alert>}
      {isSeller ? (
        <section className="og-panel og-verify__status">
          <PriceTag size="lg">Đã là người bán</PriceTag>
          <h2 className="og-title-m">Cửa hàng của bạn đang mở</h2>
          <div className="og-flow__actions"><Button onClick={() => navigate('/seller/dashboard')}>Vào kênh người bán</Button></div>
        </section>
      ) : (
        <section className="og-panel og-return">
          <h2 className="og-title-m">Xác minh danh tính trước khi bán</h2>
          <p className="og-muted">Chuẩn bị CCCD gắn chip và một ảnh chân dung, mất khoảng 3 phút.</p>
          <div className="og-flow__actions">
            <Button onClick={() => setShowFullEkyc(true)} disabled={isLoading}>Xác minh danh tính</Button>
            <Button variant="outline" onClick={handleActivate} isLoading={isLoading}>Kích hoạt quyền Người bán</Button>
            <Button variant="ghost" onClick={() => navigate('/profile')} disabled={isLoading}>Để sau</Button>
          </div>
          <p className="og-muted">Kích hoạt nhanh chỉ dùng khi thử nghiệm, chưa thay cho xác minh danh tính.</p>
        </section>
      )}
    </div>
  );
};

interface IdUploadProps {
  id: string;
  label: string;
  note: string;
  preview: string | null;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}

function IdUpload({ id, label, note, preview, onChange }: IdUploadProps) {
  return (
    <div className="og-id-upload">
      <label className="og-id-upload__drop">
        {preview ? <img src={preview} alt={label} /> : <><Icon name="image" size={24} />Chọn ảnh</>}
        <input id={id} type="file" accept="image/*" aria-label={label} onChange={onChange} />
      </label>
      <strong>{label}</strong>
      <small>{note}</small>
    </div>
  );
}

export const IdentityVerificationPage = SellerVerificationPage;
