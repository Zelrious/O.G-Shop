import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../features/auth';
import {
  UserProfile,
  profileApi,
  ProfileInfoTab,
  AddressBookTab,
  SecurityTab,
  SellerBankTab,
} from '../features/profile';
import { Button, Alert } from '../shared/components';

type TabKey = 'info' | 'addresses' | 'security' | 'seller';

const TITLES: Record<TabKey, string> = {
  info: 'Hồ sơ',
  addresses: 'Sổ địa chỉ',
  security: 'Bảo mật',
  seller: 'Danh tính và ngân hàng',
};

export const ProfilePage: React.FC = () => {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [params] = useSearchParams();
  const requested = params.get('tab');
  const activeTab: TabKey = requested && requested in TITLES ? (requested as TabKey) : 'info';
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    setIsLoading(true);
    profileApi
      .getProfile()
      .then((data) => {
        if (!ignore) {
          setProfile(data);
          setErrorMsg(null);
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setErrorMsg(err instanceof Error ? err.message : 'Không thể tải thông tin hồ sơ.');
        }
      })
      .finally(() => {
        if (!ignore) {
          setIsLoading(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleProfileUpdated = (updated: UserProfile) => {
    setProfile(updated);
  };

  if (isLoading) {
    return <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải hồ sơ…</p></div>;
  }

  if (errorMsg || !profile) {
    return (
      <>
        <div className="og-page-head"><h1 className="og-title-l">{TITLES[activeTab]}</h1></div>
        <Alert type="danger">{errorMsg || 'Không tìm thấy hồ sơ người dùng.'}</Alert>
        <div className="og-store__actions">
          <Button variant="outline" onClick={() => window.location.reload()}>Tải lại</Button>
          <Button variant="ghost" onClick={handleLogout}>Đăng xuất</Button>
        </div>
      </>
    );
  }

  return (
    <>
      {location.state?.registrationCoins === 3000 && <Alert type="success">Đăng ký thành công. Bạn đã nhận 3,000 xu.</Alert>}
      <div className="og-page-head">
        <h1 className="og-title-l">{TITLES[activeTab]}</h1>
        {activeTab === 'info' && <div className="og-page-head__actions">
          <Link className="og-button og-button--ghost" to="/blocked">Danh sách chặn</Link>
          <Button variant="outline" onClick={handleLogout}>Đăng xuất</Button>
        </div>}
      </div>
      {activeTab === 'info' && <ProfileInfoTab profile={profile} onProfileUpdated={handleProfileUpdated} />}
      {activeTab === 'addresses' && <AddressBookTab />}
      {activeTab === 'security' && <SecurityTab />}
      {activeTab === 'seller' && <SellerBankTab profile={profile} onProfileUpdated={handleProfileUpdated} />}
    </>
  );
};
