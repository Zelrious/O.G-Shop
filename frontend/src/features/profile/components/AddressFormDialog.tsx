import { useEffect, useState, type FormEvent } from 'react';
import { profileApi } from '../profileApi';
import type { GhnDistrict, GhnProvince, GhnWard, UserAddress } from '../types';
import { Alert, Button, Modal, Select } from '../../../shared/components';

interface AddressFormDialogProps {
  /** Địa chỉ đang sửa; để trống khi thêm mới. */
  address?: UserAddress | null;
  /** Đánh dấu sẵn "mặc định" khi thêm mới. */
  defaultChecked?: boolean;
  onClose: () => void;
  onSaved: (address: UserAddress) => void;
}

/** Form địa chỉ dùng danh mục của GHN, để địa chỉ nào lưu cũng giao và lấy hàng được. */
export function AddressFormDialog({ address, defaultChecked = false, onClose, onSaved }: AddressFormDialogProps) {
  const [recipientName, setRecipientName] = useState(address?.recipientName ?? '');
  const [phoneNumber, setPhoneNumber] = useState(address?.phoneNumber ?? '');
  const [detailAddress, setDetailAddress] = useState(address?.detailAddress ?? '');
  const [isDefault, setIsDefault] = useState(address?.isDefault ?? defaultChecked);
  const [provinceId, setProvinceId] = useState(address?.ghnProvinceId ? String(address.ghnProvinceId) : '');
  const [districtId, setDistrictId] = useState(address?.ghnProvinceId && address.ghnDistrictId ? String(address.ghnDistrictId) : '');
  const [wardCode, setWardCode] = useState(address?.ghnProvinceId && address.ghnDistrictId ? address.ghnWardCode ?? '' : '');
  const [provinces, setProvinces] = useState<GhnProvince[] | null>(null);
  const [districts, setDistricts] = useState<GhnDistrict[] | null>(null);
  const [wards, setWards] = useState<GhnWard[] | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    profileApi.getProvinces().then((list) => { if (!ignore) setProvinces(list); }).catch(() => { if (!ignore) { setProvinces([]); setError('Chưa tải được danh sách tỉnh, thành phố. Đóng rồi mở lại để thử tiếp.'); } });
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    let ignore = false;
    setDistricts(null);
    if (provinceId) profileApi.getDistricts(Number(provinceId)).then((list) => { if (!ignore) setDistricts(list); }).catch(() => { if (!ignore) { setDistricts([]); setError('Chưa tải được danh sách quận, huyện.'); } });
    return () => { ignore = true; };
  }, [provinceId]);

  useEffect(() => {
    let ignore = false;
    setWards(null);
    if (districtId) profileApi.getWards(Number(districtId)).then((list) => { if (!ignore) setWards(list); }).catch(() => { if (!ignore) { setWards([]); setError('Chưa tải được danh sách phường, xã.'); } });
    return () => { ignore = true; };
  }, [districtId]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    // Form nằm trong cây React của trang gọi nó; không để sự kiện gửi nổi lên form ngoài.
    event.stopPropagation();
    if (!recipientName.trim() || !phoneNumber.trim() || !detailAddress.trim()) {
      setError('Vui lòng điền đầy đủ họ tên, số điện thoại và số nhà, tên đường.');
      return;
    }
    const province = provinces?.find((item) => String(item.provinceId) === provinceId);
    const district = districts?.find((item) => String(item.districtId) === districtId);
    const ward = wards?.find((item) => item.wardCode === wardCode);
    if (!province || !district || !ward) {
      setError('Vui lòng chọn đầy đủ tỉnh, quận và phường.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const payload = {
        recipientName: recipientName.trim(),
        phoneNumber: phoneNumber.trim(),
        province: province.provinceName,
        district: district.districtName,
        ward: ward.wardName,
        detailAddress: detailAddress.trim(),
        ghnProvinceId: province.provinceId,
        ghnDistrictId: district.districtId,
        ghnWardCode: ward.wardCode,
        isDefault,
      };
      onSaved(address ? await profileApi.updateAddress(address.id, payload) : await profileApi.createAddress(payload));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Lưu địa chỉ thất bại.');
      setIsSaving(false);
    }
  };

  const loading = 'Đang tải…';
  return (
    <Modal
      title={address ? 'Sửa địa chỉ' : 'Địa chỉ mới'}
      busy={isSaving}
      onClose={onClose}
      footer={<><Button variant="ghost" type="button" disabled={isSaving} onClick={onClose}>Hủy</Button><Button type="submit" form="address-form" isLoading={isSaving}>Lưu địa chỉ</Button></>}
    >
      <form id="address-form" className="og-form" onSubmit={(event) => void save(event)}>
        {error && <Alert type="danger">{error}</Alert>}
        <div className="og-form__row">
          <label>Họ và tên<input className="og-input" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} autoComplete="name" required /></label>
          <label>Số điện thoại<input className="og-input" type="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} autoComplete="tel" required /></label>
        </div>
        <Select
          label="Tỉnh, thành phố" searchable value={provinceId} disabled={!provinces}
          placeholder={provinces ? 'Chọn tỉnh, thành phố' : loading}
          options={(provinces ?? []).map((p) => ({ value: String(p.provinceId), label: p.provinceName }))}
          onChange={(value) => { setProvinceId(value); setDistrictId(''); setWardCode(''); }}
        />
        <Select
          label="Quận, huyện" searchable value={districtId} disabled={!districts}
          placeholder={provinceId && !districts ? loading : 'Chọn quận, huyện'}
          options={(districts ?? []).map((d) => ({ value: String(d.districtId), label: d.districtName }))}
          onChange={(value) => { setDistrictId(value); setWardCode(''); }}
        />
        <Select
          label="Phường, xã" searchable value={wardCode} disabled={!wards}
          placeholder={districtId && !wards ? loading : 'Chọn phường, xã'}
          options={(wards ?? []).map((w) => ({ value: w.wardCode, label: w.wardName }))}
          onChange={setWardCode}
        />
        <label>Số nhà, tên đường<input className="og-input" value={detailAddress} onChange={(e) => setDetailAddress(e.target.value)} required /></label>
        <label className="og-check"><input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />Dùng làm địa chỉ mặc định</label>
      </form>
    </Modal>
  );
}
