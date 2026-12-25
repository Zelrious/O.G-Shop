import { Icon } from '../../../shared/components/Icon/Icon';
import React, { useState, useRef, useEffect } from 'react';
import { UserProfile, profileApi, ChangePhoneModal } from '../index';
import { useAuth } from '../../auth';
import { Alert, Button, Badge } from '../../../shared/components';

interface ProfileInfoTabProps {
  profile: UserProfile;
  onProfileUpdated: (updated: UserProfile) => void;
}

export const ProfileInfoTab: React.FC<ProfileInfoTabProps> = ({ profile, onProfileUpdated }) => {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const { user, reloadCurrentUser } = useAuth();
  const [fullName, setFullName] = useState(profile.fullName || '');
  const [phoneNumber, setPhoneNumber] = useState(profile.phoneNumber || '');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Phone Change Security Modal State
  const [showPhoneModal, setShowPhoneModal] = useState<boolean>(false);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(selectedFile);
    setPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedFile]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Ảnh đại diện tối đa 5 MiB.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const extension = file.name.split('.').pop()?.toLowerCase();
    const allowedExts = ['jpg', 'jpeg', 'png', 'webp'];
    if (!allowedTypes.includes(file.type) && (!extension || !allowedExts.includes(extension))) {
      setErrorMsg('Chọn ảnh JPEG, PNG hoặc WebP tĩnh hợp lệ.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setErrorMsg(null);
    setSelectedFile(file);
  };

  const handleCancelSelection = () => {
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleOpenPhoneModal = () => {
    setShowPhoneModal(true);
  };

  const handlePhoneChangeSuccess = async (newPhone: string) => {
    setPhoneNumber(newPhone);
    setSuccessMsg('Đổi số điện thoại chính thành công!');
    try {
      const refreshed = await profileApi.getProfile();
      onProfileUpdated(refreshed);
      await reloadCurrentUser();
    } catch {
      // fallback local update
      onProfileUpdated({ ...profile, phoneNumber: newPhone });
    }
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setErrorMsg('Vui lòng nhập họ và tên.');
      return;
    }

    setIsSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      let updated: UserProfile;
      if (selectedFile) {
        updated = await profileApi.updateProfileWithAvatar(
          { fullName: fullName.trim() },
          selectedFile
        );
      } else {
        updated = await profileApi.updateProfile({
          fullName: fullName.trim(),
          phoneNumber: profile.phoneNumber || undefined,
          avatarUrl: profile.avatarUrl || undefined,
        });
      }

      onProfileUpdated(updated);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setSuccessMsg('Cập nhật thông tin hồ sơ thành công!');

      try {
        await reloadCurrentUser();
      } catch (authErr) {
        console.warn('Lỗi khi đồng bộ thông tin phiên làm việc:', authErr);
      }

      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Cập nhật thất bại. Vui lòng thử lại.');
    } finally {
      setIsSaving(false);
    }
  };

  const avatar = previewUrl ?? (profile.avatarUrl && failedAvatarUrl !== profile.avatarUrl ? profile.avatarUrl : null);

  return (
    <>
      {successMsg && <Alert type="success">{successMsg}</Alert>}
      {errorMsg && <Alert type="danger">{errorMsg}</Alert>}

      <form className="og-panel og-form" onSubmit={handleSubmit}>
        <div className="og-avatar-edit">
          <span className="og-avatar-edit__photo">
            {avatar ? (
              <img
                src={avatar}
                alt={previewUrl ? 'Xem trước ảnh đại diện' : 'Ảnh đại diện'}
                onError={() => { if (!previewUrl) setFailedAvatarUrl(profile.avatarUrl ?? null); }}
              />
            ) : <Icon name="user" size={32} />}
          </span>
          <div className="og-avatar-edit__side">
            <div className="og-rows__actions">
              <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>Chọn ảnh mới</Button>
              {selectedFile && <Button type="button" variant="ghost" size="sm" onClick={handleCancelSelection}>Bỏ chọn</Button>}
            </div>
            <input hidden type="file" data-testid="avatar-file-input" ref={fileInputRef} onChange={handleFileChange} accept="image/jpeg,image/png,image/webp" />
            <p className="og-muted">JPEG, PNG hoặc WebP, tối đa 5 MB.</p>
          </div>
        </div>

        <div className="og-form__row">
          <label>Họ và tên<input className="og-input" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" required /></label>
          <label>Email<input className="og-input" value={profile.email} disabled /></label>
        </div>
        <div className="og-flow__actions"><Button type="submit" isLoading={isSaving}>Lưu thay đổi</Button></div>
      </form>

      <section className="og-panel">
        <ul className="og-rows"><li>
          <div className="og-rows__text"><strong>Số điện thoại</strong><span>{phoneNumber || 'Bạn chưa thêm số điện thoại'}</span></div>
          <Badge variant={profile.phoneNumber ? 'success' : 'warning'}>{profile.phoneNumber ? 'Đã xác thực' : 'Chưa có'}</Badge>
          <Button type="button" variant="outline" size="sm" onClick={handleOpenPhoneModal}>Đổi số điện thoại</Button>
        </li></ul>
      </section>

      <ChangePhoneModal
        isOpen={showPhoneModal}
        onClose={() => setShowPhoneModal(false)}
        onSuccess={handlePhoneChangeSuccess}
        currentPhoneNumber={profile.phoneNumber}
        currentFullName={profile.fullName}
        accountEmail={profile.email}
        isVerifiedSeller={user?.verifiedSeller ?? false}
      />
    </>
  );
};
