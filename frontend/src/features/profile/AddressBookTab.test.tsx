import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AddressBookTab } from './components/AddressBookTab';
import { profileApi } from './profileApi';
import { UserAddress, GhnProvince, GhnDistrict, GhnWard } from './types';

const mockAddresses: UserAddress[] = [
  {
    id: 1,
    recipientName: 'Nguyễn Văn Seller',
    phoneNumber: '0901234567',
    province: 'TP. Hồ Chí Minh',
    district: 'Quận 1',
    ward: 'Phường Bến Nghé',
    detailAddress: '123 Lê Lợi',
    ghnProvinceId: 202,
    ghnDistrictId: 1442,
    ghnWardCode: '20101',
    isDefault: true,
    createdAt: '2026-10-01T00:00:00Z',
  },
  {
    id: 2,
    recipientName: 'Trần Văn Cũ',
    phoneNumber: '0909876543',
    province: 'Hà Nội',
    district: 'Cầu Giấy',
    ward: 'Dịch Vọng',
    detailAddress: '456 Cầu Giấy',
    ghnProvinceId: null,
    ghnDistrictId: null,
    ghnWardCode: null,
    isDefault: false,
    createdAt: '2026-10-01T00:00:00Z',
  },
];

const mockProvinces: GhnProvince[] = [
  { provinceId: 202, provinceName: 'TP. Hồ Chí Minh' },
  { provinceId: 201, provinceName: 'Hà Nội' },
];

const mockDistricts: GhnDistrict[] = [
  { districtId: 1442, provinceId: 202, districtName: 'Quận 1' },
  { districtId: 1443, provinceId: 202, districtName: 'Quận 3' },
];

const mockWards: GhnWard[] = [
  { wardCode: '20101', districtId: 1442, wardName: 'Phường Bến Nghé' },
  { wardCode: '20102', districtId: 1442, wardName: 'Phường Bến Thành' },
];

describe('AddressBookTab Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(profileApi, 'getAddresses').mockResolvedValue(mockAddresses);
    vi.spyOn(profileApi, 'getProvinces').mockResolvedValue(mockProvinces);
    vi.spyOn(profileApi, 'getDistricts').mockResolvedValue(mockDistricts);
    vi.spyOn(profileApi, 'getWards').mockResolvedValue(mockWards);
    vi.spyOn(profileApi, 'createAddress').mockResolvedValue({
      id: 3,
      recipientName: 'Địa Chỉ Mới',
      phoneNumber: '0912345678',
      province: 'TP. Hồ Chí Minh',
      district: 'Quận 1',
      ward: 'Phường Bến Nghé',
      detailAddress: '789 Nguyễn Huệ',
      ghnProvinceId: 202,
      ghnDistrictId: 1442,
      ghnWardCode: '20101',
      isDefault: false,
      createdAt: '2026-10-18T00:00:00Z',
    });
  });

  it('lists addresses and flags only the ones that cannot be delivered to', async () => {
    render(<AddressBookTab />);

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn Seller')).toBeInTheDocument();
      expect(screen.getByText('Trần Văn Cũ')).toBeInTheDocument();
    });

    expect(screen.getByText('Mặc định')).toBeInTheDocument();
    // Chỉ địa chỉ thiếu mã GHN mới bị nhắc chọn lại
    expect(screen.getAllByText('Chọn lại phường xã để giao được hàng')).toHaveLength(1);
  });

  it('cascades dropdowns when creating new address with GHN master data', async () => {
    render(<AddressBookTab />);

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn Seller')).toBeInTheDocument();
    });

    // Click "Thêm địa chỉ mới"
    const addBtn = screen.getByRole('button', { name: 'Thêm địa chỉ mới' });
    fireEvent.click(addBtn);

    // Form appears
    expect(screen.getByRole('dialog', { name: 'Địa chỉ mới' })).toBeInTheDocument();

    // Fill personal info
    fireEvent.change(screen.getByLabelText('Họ và tên'), {
      target: { value: 'Địa Chỉ Mới' },
    });
    fireEvent.change(screen.getByLabelText('Số điện thoại'), {
      target: { value: '0912345678' },
    });
    fireEvent.change(screen.getByLabelText('Số nhà, tên đường'), {
      target: { value: '789 Nguyễn Huệ' },
    });

    // Verify Province select
    const choose = async (label: string, option: string) => {
      const trigger = screen.getByRole('combobox', { name: new RegExp(label) });
      await waitFor(() => expect(trigger).toBeEnabled());
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole('option', { name: option }));
    };

    // Select Province: TP. Hồ Chí Minh (202)
    await choose('Tỉnh, thành phố', 'TP. Hồ Chí Minh');
    expect(profileApi.getProvinces).toHaveBeenCalled();

    // Verify District select is populated
    await waitFor(() => {
      expect(profileApi.getDistricts).toHaveBeenCalledWith(202);
    });

    await choose('Quận, huyện', 'Quận 1');

    // Verify Ward select is populated
    await waitFor(() => {
      expect(profileApi.getWards).toHaveBeenCalledWith(1442);
    });

    await choose('Phường, xã', 'Phường Bến Nghé');

    // Submit form
    const saveBtn = screen.getByRole('button', { name: 'Lưu địa chỉ' });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(profileApi.createAddress).toHaveBeenCalledWith({
        recipientName: 'Địa Chỉ Mới',
        phoneNumber: '0912345678',
        detailAddress: '789 Nguyễn Huệ',
        province: 'TP. Hồ Chí Minh',
        district: 'Quận 1',
        ward: 'Phường Bến Nghé',
        ghnProvinceId: 202,
        ghnDistrictId: 1442,
        ghnWardCode: '20101',
        isDefault: false,
      });
    });
  });
});
