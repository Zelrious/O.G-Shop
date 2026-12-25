import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Alert } from '../../../shared/components';
import { ekycApi, EkycStatus } from '../ekycApi';
import { SecureAssetImage } from './SecureAssetImage';
import { QuickFaceAuthModal } from './QuickFaceAuthModal';

export interface EkycProfileDetailsCardProps {
  user?: {
    fullName?: string;
    roles?: string[];
    verifiedSeller?: boolean;
    sellerApprovalRequired?: boolean;
  } | null;
  ekycStatus?: EkycStatus | null;
  onStatusUpdated?: () => void;
  title?: string;
}

export const EkycProfileDetailsCard: React.FC<EkycProfileDetailsCardProps> = ({
  user,
  ekycStatus: propStatus,
  onStatusUpdated,
  title,
}) => {
  const navigate = useNavigate();
  const [internalStatus, setInternalStatus] = useState<EkycStatus | null>(propStatus || null);
  const [showReverifyModal, setShowReverifyModal] = useState(false);
  const [reverifyError, setReverifyError] = useState<string | null>(null);
  const [isStartingReverify, setIsStartingReverify] = useState(false);

  // Synchronize propStatus
  useEffect(() => {
    if (propStatus !== undefined) {
      setInternalStatus(propStatus);
    }
  }, [propStatus]);

  // Fetch status if not provided
  useEffect(() => {
    if (propStatus === undefined) {
      void (async () => {
        try {
          const data = await ekycApi.getStatus();
          setInternalStatus(data);
        } catch {
          // Fallback if status API not reachable
        }
      })();
    }
  }, [propStatus]);

  const maskCccd = (num?: string) => {
    if (!num) return 'Đã được mã hóa';
    const clean = num.trim();
    if (clean.length <= 4) return '****';
    return clean.slice(0, 3) + '******' + clean.slice(-3);
  };

  const isVerified = Boolean(
    user?.verifiedSeller ||
    internalStatus?.hasVerifiedProfile ||
    internalStatus?.state === 'VERIFIED'
  );
  const isPending = internalStatus?.state === 'PENDING' || (internalStatus?.state as string) === 'NEEDS_REVIEW';
  const isRejected = internalStatus?.state === 'REJECTED';

  const handleStartReverification = () => {
    setReverifyError(null);
    setShowReverifyModal(true);
  };

  const handleReverifySuccess = useCallback(async (resultId: string) => {
    setShowReverifyModal(false);
    setIsStartingReverify(true);
    setReverifyError(null);
    try {
      await ekycApi.startOrResume(resultId);
      if (onStatusUpdated) onStatusUpdated();
      navigate('/ekyc/verification?reverify=true&step=2');
    } catch (err: unknown) {
      setReverifyError(err instanceof Error ? err.message : 'Không thể khởi tạo phiên cập nhật hồ sơ eKYC.');
    } finally {
      setIsStartingReverify(false);
    }
  }, [navigate, onStatusUpdated]);

  const data = internalStatus?.submittedData;
  const facts: [string, string | undefined][] = [
    ['Họ và tên', data?.fullName || user?.fullName],
    ['Số CCCD', maskCccd(data?.cccdNumber)],
    ['Ngày sinh', data?.dob],
    ['Giới tính', data?.gender],
    ['Quê quán', data?.hometown],
    ['Nơi thường trú', data?.address],
  ];
  const photos: [string, number | null | undefined][] = [
    ['Mặt trước CCCD', internalStatus?.frontAssetId],
    ['Mặt sau CCCD', internalStatus?.backAssetId],
    ['Ảnh chân dung', internalStatus?.portraitAssetId],
    ['Ảnh khuôn mặt', internalStatus?.liveAssetId],
  ];
  const shownPhotos = photos.filter(([, id]) => Boolean(id));

  return (
    <>
      <section className="og-panel og-return">
        <div className="og-panel__head">
          <h2 className="og-title-s">{title || 'Danh tính'}</h2>
          <Badge variant={isVerified ? 'success' : isRejected ? 'danger' : 'warning'}>
            {isVerified ? 'Đã xác minh' : isPending ? 'Đang chờ duyệt' : isRejected ? 'Chưa được duyệt' : 'Chưa xác minh'}
          </Badge>
        </div>
        {reverifyError && <Alert type="danger">{reverifyError}</Alert>}

        {isVerified ? <>
          <dl className="og-facts">{facts.filter(([, value]) => Boolean(value)).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          {shownPhotos.length > 0 && <div className="og-id-photos">
            {shownPhotos.map(([label, id]) => <figure key={label}><SecureAssetImage assetId={id} alt={label} style={{ width: '100%', height: '100%', objectFit: 'contain' }} fallbackText={label} /><figcaption>{label}</figcaption></figure>)}
          </div>}
          <div className="og-flow__actions"><Button variant="outline" type="button" onClick={handleStartReverification} isLoading={isStartingReverify}>Đổi CCCD khác</Button></div>
        </> : isPending ? (
          <p className="og-muted">Kỹ thuật viên đang xem hồ sơ của bạn, thường xong trong 24 giờ làm việc.</p>
        ) : <>
          <p className="og-muted">{isRejected ? internalStatus?.rejectionReason || 'Thông tin hoặc ảnh CCCD chưa hợp lệ.' : 'Xác minh CCCD và khuôn mặt để mở cửa hàng và đổi thông tin quan trọng của tài khoản.'}</p>
          <div className="og-flow__actions"><Button onClick={() => navigate(isRejected ? '/ekyc/verification?reverify=true&step=2' : '/ekyc/verification?step=2')}>{isRejected ? 'Gửi lại hồ sơ' : 'Xác minh danh tính'}</Button></div>
        </>}
      </section>

      {showReverifyModal && (
        <QuickFaceAuthModal
          isOpen={showReverifyModal}
          onClose={() => setShowReverifyModal(false)}
          onSuccess={handleReverifySuccess}
          onNeedEkyc={() => {
            setShowReverifyModal(false);
            navigate('/ekyc/verification?reverify=true&step=2');
          }}
          title="Quét khuôn mặt"
          description="Xác nhận đây là bạn trước khi gửi CCCD mới."
        />
      )}
    </>
  );
};
