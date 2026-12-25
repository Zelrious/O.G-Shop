import React, { useEffect, useState } from 'react';
import { UserProfile } from '../index';
import { Alert, Button } from '../../../shared/components';
import { ekycApi, EkycStatus, EkycProfileDetailsCard } from '../../verification';
import { VIETNAMESE_BANKS } from '../../auth';
import { ChangeBankModal } from './ChangeBankModal';

interface SellerBankTabProps {
  profile: UserProfile;
  onProfileUpdated: (updated: UserProfile) => void;
}

export const SellerBankTab: React.FC<SellerBankTabProps> = ({ profile, onProfileUpdated }) => {
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showBankModal, setShowBankModal] = useState(false);

  // eKYC Details State
  const [ekycStatus, setEkycStatus] = useState<EkycStatus | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const data = await ekycApi.getStatus();
        setEkycStatus(data);
      } catch {
        // Fallback if status API is not available
      }
    })();
  }, []);

  const handleOpenBankModal = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setShowBankModal(true);
  };

  const handleBankModalSuccess = (updated: UserProfile) => {
    onProfileUpdated(updated);
    setSuccessMsg('Cập nhật tài khoản ngân hàng thành công!');
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const bankKey = profile.bankName?.toLowerCase().trim() ?? '';
  const bankInfo = bankKey
    ? VIETNAMESE_BANKS.find((b) => [b.shortName, b.code, b.name].some((name) => name.toLowerCase() === bankKey) || bankKey.includes(b.shortName.toLowerCase()) || bankKey.includes(b.code.toLowerCase()))
    : null;

  return (
    <>
      <EkycProfileDetailsCard
        user={profile}
        ekycStatus={ekycStatus}
        onStatusUpdated={() => {
          void ekycApi.getStatus().then((data) => setEkycStatus(data)).catch(() => {});
        }}
      />

      <section className="og-panel og-return">
        <h2 className="og-title-s">Tài khoản nhận tiền</h2>
        {successMsg && <Alert type="success">{successMsg}</Alert>}
        {errorMsg && <Alert type="danger">{errorMsg}</Alert>}
        {profile.bankAccountNumberMasked ? (
          <div className="og-bank">
            {bankInfo?.logo && <span className="og-bank__logo"><img src={bankInfo.logo} alt="" /></span>}
            <dl className="og-facts">
              <div><dt>Ngân hàng</dt><dd>{profile.bankName}</dd></div>
              <div><dt>Số tài khoản</dt><dd>{profile.bankAccountNumberMasked}</dd></div>
              <div><dt>Chủ tài khoản</dt><dd>{profile.bankAccountHolder}</dd></div>
            </dl>
          </div>
        ) : <p className="og-muted">Bạn chưa có tài khoản nhận tiền khi bán hàng hoặc được hoàn tiền.</p>}
        <div className="og-flow__actions">
          <Button variant={profile.bankAccountNumberMasked ? 'outline' : 'primary'} onClick={handleOpenBankModal}>
            {profile.bankAccountNumberMasked ? 'Thay đổi tài khoản ngân hàng' : 'Thêm tài khoản ngân hàng'}
          </Button>
        </div>
      </section>

      <ChangeBankModal
        isOpen={showBankModal}
        onClose={() => setShowBankModal(false)}
        onSuccess={handleBankModalSuccess}
        currentBankName={profile.bankName}
        currentBankAccountNumberMasked={profile.bankAccountNumberMasked}
        currentBankAccountHolder={profile.bankAccountHolder}
        accountEmail={profile.email}
        isVerifiedSeller={profile.verifiedSeller ?? false}
      />
    </>
  );
};
