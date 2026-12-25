import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Select } from '../../shared/components';
import { Icon } from '../../shared/components/Icon/Icon';
import { AddressFormDialog, UserAddress, profileApi, ChangePhoneModal, ChangeBankModal } from '../../features/profile';
import { useAuth } from '../../features/auth';
import { SellerSettings, sellerSettingsApi } from '../../features/seller/sellerSettingsApi';

export const SellerSettingsPage: React.FC = () => {
  const { user, reloadCurrentUser } = useAuth();

  const [settings, setSettings] = useState<SellerSettings | null>(null);
  const [addresses, setAddresses] = useState<UserAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSavingStore, setIsSavingStore] = useState(false);
  const [isSavingAddresses, setIsSavingAddresses] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Store form state
  const [storeName, setStoreName] = useState('');
  const [pickupAddressId, setPickupAddressId] = useState<number | ''>('');
  const [returnAddressId, setReturnAddressId] = useState<number | ''>('');
  const [allowPublicAvatar, setAllowPublicAvatar] = useState(false);
  const [isSavingPrivacy, setIsSavingPrivacy] = useState(false);

  const [newAddressFor, setNewAddressFor] = useState<'PICKUP' | 'RETURN' | null>(null);

  // Phone & Bank Change Security Modal States (Using unified modals)
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [showBankModal, setShowBankModal] = useState(false);

  // Load initial data
  const loadData = async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const [sett, addrs] = await Promise.all([
        sellerSettingsApi.getSettings(),
        profileApi.getAddresses(),
      ]);
      setSettings(sett);
      setAddresses(addrs);
      setStoreName(sett.storeName || '');
      setPickupAddressId(sett.pickupAddressId || (addrs.length > 0 ? addrs[0].id : ''));
      setReturnAddressId(sett.returnAddressId || (addrs.length > 0 ? addrs[0].id : ''));
      setAllowPublicAvatar(Boolean(sett.allowPublicAvatar));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Chưa tải được thông tin cửa hàng.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleAddressCreated = async (created: UserAddress) => {
    const isPickup = newAddressFor === 'PICKUP';
    setNewAddressFor(null);
    setErrorMsg(null);
    setAddresses((current) => [created, ...current.filter((item) => item.id !== created.id)]);
    if (isPickup) setPickupAddressId(created.id);
    else setReturnAddressId(created.id);
    try {
      setSettings(await sellerSettingsApi.updateSettings(isPickup ? { pickupAddressId: created.id } : { returnAddressId: created.id }));
      setSuccessMsg(isPickup ? 'Đã đổi nơi lấy hàng.' : 'Đã đổi nơi nhận hàng trả.');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Đã thêm địa chỉ nhưng chưa gán được cho cửa hàng.');
    }
  };

  const handleSaveStoreName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeName.trim()) {
      setErrorMsg('Nhập tên cửa hàng.');
      return;
    }
    setIsSavingStore(true);
    setErrorMsg(null);
    try {
      const updated = await sellerSettingsApi.updateSettings({ storeName: storeName.trim() });
      setSettings(updated);
      setSuccessMsg('Đã lưu tên cửa hàng.');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Chưa lưu được tên cửa hàng.');
    } finally {
      setIsSavingStore(false);
    }
  };

  const handleSaveAddresses = async () => {
    if (!pickupAddressId || !returnAddressId) {
      setErrorMsg('Chọn nơi lấy hàng và nơi nhận hàng trả.');
      return;
    }
    setIsSavingAddresses(true);
    setErrorMsg(null);
    try {
      const updated = await sellerSettingsApi.updateSettings({
        pickupAddressId: Number(pickupAddressId),
        returnAddressId: Number(returnAddressId),
      });
      setSettings(updated);
      setSuccessMsg('Đã lưu địa chỉ.');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Chưa lưu được địa chỉ.');
    } finally {
      setIsSavingAddresses(false);
    }
  };

  const handleTogglePublicAvatar = async (nextValue: boolean) => {
    setIsSavingPrivacy(true);
    setErrorMsg(null);
    try {
      const updated = await sellerSettingsApi.updateSettings({ allowPublicAvatar: nextValue });
      setSettings(updated);
      setAllowPublicAvatar(Boolean(updated.allowPublicAvatar));
      setSuccessMsg(
        nextValue
          ? 'Ảnh đại diện đang hiện trên trang cửa hàng.'
          : 'Đã ẩn ảnh đại diện khỏi trang cửa hàng.'
      );
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Chưa đổi được cách hiện ảnh.');
    } finally {
      setIsSavingPrivacy(false);
    }
  };

  if (loading && !settings) {
    return <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải thông tin cửa hàng…</p></div>;
  }
  if (!settings) {
    return <>
      <div className="og-page-head"><h1 className="og-title-l">Cửa hàng</h1></div>
      <Alert type="danger">{errorMsg ?? 'Chưa tải được thông tin cửa hàng.'}</Alert>
      <div className="og-flow__actions"><Button variant="outline" onClick={() => void loadData()}>Thử lại</Button></div>
    </>;
  }

  const isEkycVerified = settings.verifiedSeller ?? false;
  const hasStoreInfo = settings.hasStoreInfo ?? (
    !!settings.storeName &&
    !!settings.pickupAddressId &&
    !!settings.returnAddressId &&
    !!settings.bankAccountNumberMasked
  );
  const phone = settings.hotlinePhone || user?.phoneNumber;
  const addressOptions = addresses.map((address) => ({
    value: String(address.id),
    label: `${address.recipientName}, ${address.phoneNumber}`,
    description: `${address.detailAddress}, ${address.ward}, ${address.district}, ${address.province}`,
    badge: address.ghnDistrictId ? undefined : 'Cần chọn lại phường xã',
  }));

  return (
    <>
      <div className="og-page-head">
        <h1 className="og-title-l">Cửa hàng</h1>
        {user?.userId && <Link className="og-button og-button--outline" to={`/sellers/${user.userId}`} data-testid="preview-public-seller-profile-link">Xem trang cửa hàng</Link>}
      </div>

      {successMsg && <Alert type="success">{successMsg}</Alert>}
      {errorMsg && <Alert type="danger">{errorMsg}</Alert>}

      {!isEkycVerified && (
        <div className="og-notice og-notice--warning">
          <Icon name="shield" size={18} />
          <p>{settings.ekycState === 'PENDING' ? 'Hồ sơ xác minh đang chờ duyệt.' : settings.ekycState === 'REJECTED' ? 'Hồ sơ xác minh chưa được duyệt, bạn cần gửi lại.' : 'Xác minh danh tính để bắt đầu bán.'}</p>
          <Link className="og-button og-button--outline og-button--sm" to="/ekyc/verification">{settings.ekycState === 'PENDING' ? 'Xem hồ sơ' : 'Xác minh danh tính'}</Link>
        </div>
      )}
      {isEkycVerified && !hasStoreInfo && (
        <div className="og-notice"><Icon name="info" size={18} /><p>Điền tên cửa hàng, nơi lấy hàng và tài khoản nhận tiền là bạn đăng bán được.</p></div>
      )}

      <section className="og-panel og-return">
        <h2 className="og-title-s">Tên và ảnh</h2>
        <form className="og-form" onSubmit={handleSaveStoreName}>
          <label>Tên cửa hàng<input className="og-input" value={storeName} onChange={(e) => setStoreName(e.target.value)} required /></label>
          <div className="og-flow__actions"><Button type="submit" disabled={isSavingStore || storeName.trim() === (settings.storeName ?? '')}>{isSavingStore ? 'Đang lưu…' : 'Lưu tên'}</Button></div>
        </form>
        <label className="og-check">
          <input type="checkbox" data-testid="toggle-allow-public-avatar" checked={allowPublicAvatar} disabled={isSavingPrivacy} onChange={(e) => handleTogglePublicAvatar(e.target.checked)} />
          <span>Hiện ảnh đại diện của tôi trên trang cửa hàng</span>
        </label>
        <ul className="og-rows"><li>
          <span className="og-rows__text"><small>Số điện thoại liên hệ</small><strong>{phone || 'Chưa có'}</strong></span>
          <Button variant="outline" size="sm" type="button" onClick={() => setShowPhoneModal(true)}>Đổi số</Button>
        </li></ul>
      </section>

      <section className="og-panel og-form">
        <h2 className="og-title-s">Nơi lấy và nhận hàng</h2>
        {addresses.length === 0 ? <p>Bạn chưa có địa chỉ nào.</p> : <>
          <Select label="Nơi lấy hàng" value={String(pickupAddressId)} options={addressOptions} onChange={(value) => setPickupAddressId(Number(value))} />
          <Select label="Nơi nhận hàng trả" value={String(returnAddressId)} options={addressOptions} onChange={(value) => setReturnAddressId(Number(value))} />
        </>}
        <div className="og-flow__actions">
          {addresses.length > 0 && <Button type="button" onClick={handleSaveAddresses} disabled={isSavingAddresses}>{isSavingAddresses ? 'Đang lưu…' : 'Lưu địa chỉ'}</Button>}
          <Button variant="outline" type="button" onClick={() => setNewAddressFor('PICKUP')}>Thêm nơi lấy hàng</Button>
          <Button variant="outline" type="button" onClick={() => setNewAddressFor('RETURN')}>Thêm nơi nhận hàng trả</Button>
        </div>
      </section>

      <section className="og-panel">
        <div className="og-panel__head"><h2 className="og-title-s">Tài khoản nhận tiền</h2></div>
        <ul className="og-rows"><li>
          {settings.bankAccountNumberMasked
            ? <span className="og-rows__text"><strong>{settings.bankName}, {settings.bankAccountNumberMasked}</strong><small>{settings.bankAccountHolder}</small></span>
            : <span className="og-rows__text">Chưa có tài khoản ngân hàng.</span>}
          <Button variant="outline" size="sm" type="button" onClick={() => setShowBankModal(true)}>{settings.bankAccountNumberMasked ? 'Đổi tài khoản' : 'Thêm tài khoản'}</Button>
        </li></ul>
      </section>

      {newAddressFor && <AddressFormDialog defaultChecked={addresses.length === 0} onClose={() => setNewAddressFor(null)} onSaved={(created) => void handleAddressCreated(created)} />}
      <ChangePhoneModal
        isOpen={showPhoneModal}
        onClose={() => setShowPhoneModal(false)}
        onSuccess={async () => {
          setSuccessMsg('Đã đổi số điện thoại.');
          await reloadCurrentUser();
          await loadData();
          setTimeout(() => setSuccessMsg(null), 4000);
        }}
        currentPhoneNumber={settings?.hotlinePhone || user?.phoneNumber}
        currentFullName={user?.fullName}
        accountEmail={user?.email}
        isVerifiedSeller={settings?.verifiedSeller ?? false}
      />

      <ChangeBankModal
        isOpen={showBankModal}
        onClose={() => setShowBankModal(false)}
        onSuccess={async () => {
          setSuccessMsg('Đã đổi tài khoản nhận tiền.');
          await loadData();
          setTimeout(() => setSuccessMsg(null), 4000);
        }}
        currentBankName={settings?.bankName}
        currentBankAccountNumberMasked={settings?.bankAccountNumberMasked}
        currentBankAccountHolder={settings?.bankAccountHolder}
        accountEmail={user?.email}
        isVerifiedSeller={settings?.verifiedSeller ?? false}
      />
    </>
  );
};
