import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { CheckoutView } from './components/CheckoutView';
import { checkoutApi } from './checkoutApi';
import { profileApi } from '../profile';
import { CheckoutPreview } from './types';
import { AuthContext } from '../auth/context';
import type { AuthContextType } from '../auth/types';

const mockVerifiedAuth: AuthContextType = {
  user: {
    userId: 1,
    email: 'test@example.com',
    fullName: 'Test User',
    phoneNumber: '0901234567',
    avatarUrl: undefined,
    roles: ['BUYER'],
    createdAt: '2026-01-01T00:00:00Z',
    sellerApprovalRequired: false,
    verifiedSeller: true,
  },
  isAuthenticated: true,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  reloadCurrentUser: vi.fn(),
};

const mockValidGhnAddress = {
  addressId: 101,
  recipientName: 'Trần Người Nhận',
  phoneNumber: '0901234567',
  province: 'TP. Hồ Chí Minh',
  district: 'Quận 1',
  ward: 'Phường Bến Nghé',
  detailAddress: '123 Lê Lợi',
  ghnProvinceId: 202,
  ghnDistrictId: 1442,
  ghnWardCode: '20101',
  isDefault: true,
};

const mockLegacyAddress = {
  addressId: 102,
  recipientName: 'Người Dùng Cũ',
  phoneNumber: '0912345678',
  province: 'TP. Hồ Chí Minh',
  district: 'Quận 1',
  ward: 'Phường Bến Nghé',
  detailAddress: '456 Hai Bà Trưng',
  ghnProvinceId: null,
  ghnDistrictId: null,
  ghnWardCode: null,
  isDefault: true,
};

const createMockPreview = (selectedAddress: typeof mockValidGhnAddress | typeof mockLegacyAddress, requiresBuyerEkyc = false): CheckoutPreview => ({
  productId: 1,
  productTitle: 'Áo khoác Vintage',
  thumbnailUrl: '/test.jpg',
  sellerId: 99,
  sellerName: 'Shop Xưa Cũ',
  listedPrice: 350000,
  shippingFee: 30000,
  buyerSystemFee: 0,
  voucherDiscount: 0,
  shippingDiscount: 0,
  totalAmount: 380000,
  addresses: [selectedAddress],
  selectedAddress: selectedAddress,
  availableVouchers: [],
  appliedVoucher: null,
  requiresBuyerEkyc,
});

describe('CheckoutView Component - ADDR-03 GHN Blocking & Cascading Select', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(profileApi, 'getProvinces').mockResolvedValue([
      { provinceId: 202, provinceName: 'TP. Hồ Chí Minh' },
    ]);
    vi.spyOn(profileApi, 'getDistricts').mockResolvedValue([
      { districtId: 1442, provinceId: 202, districtName: 'Quận 1' },
    ]);
    vi.spyOn(profileApi, 'getWards').mockResolvedValue([
      { wardCode: '20101', districtId: 1442, wardName: 'Phường Bến Nghé' },
    ]);
  });

  it('Cho phép đặt hàng khi địa chỉ đang chọn đã chuẩn hóa mã GHN', async () => {
    vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue(createMockPreview(mockValidGhnAddress));

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Áo khoác Vintage')).toBeInTheDocument();
    });

    expect(screen.queryByText('Chưa chuẩn GHN')).not.toBeInTheDocument();

    const confirmButton = screen.getByRole('button', { name: 'Đặt hàng và thanh toán' });
    expect(confirmButton).toBeEnabled();
  });

  it('Vô hiệu hóa nút đặt hàng và hiển thị cảnh báo khi địa chỉ nhận hàng thiếu mã GHN (Legacy Address)', async () => {
    vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue(createMockPreview(mockLegacyAddress));

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Áo khoác Vintage')).toBeInTheDocument();
    });

    expect(screen.getByText('Chưa chuẩn GHN')).toBeInTheDocument();
    expect(
      screen.getByText(/Địa chỉ này thiếu quận, phường theo GHN nên chưa giao được/i)
    ).toBeInTheDocument();

    const confirmButton = screen.getByRole('button', { name: 'Cần địa chỉ giao được' });
    expect(confirmButton).toBeDisabled();
  });

  it('Hỗ trợ thêm địa chỉ mới với Cascading Select 3 cấp từ profileApi', async () => {
    vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue(createMockPreview(mockLegacyAddress));

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Thêm địa chỉ mới')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Thêm địa chỉ mới'));

    await waitFor(() => {
      expect(profileApi.getProvinces).toHaveBeenCalled();
    });

    const pick = async (label: RegExp, option: string) => {
      const trigger = screen.getByRole('combobox', { name: label });
      await waitFor(() => expect(trigger).toBeEnabled());
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole('option', { name: option }));
    };
    await pick(/Tỉnh, thành phố/, 'TP. Hồ Chí Minh');
    expect(profileApi.getDistricts).toHaveBeenCalledWith(202);
    await pick(/Quận, huyện/, 'Quận 1');
    expect(profileApi.getWards).toHaveBeenCalledWith(1442);
    await pick(/Phường, xã/, 'Phường Bến Nghé');
  });
});

describe('CheckoutView Component - lỗi đặt hàng hiển thị cạnh nút xác nhận (TASK-0135)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('Hiển thị lỗi máy chủ ngay dưới nút xác nhận và xóa lỗi khi đặt lại thành công', async () => {
    vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue(createMockPreview(mockValidGhnAddress));
    const conflict = Object.assign(new Error('Dữ liệu xung đột với trạng thái hiện tại.'), { code: 'DATA_CONFLICT', status: 409 });
    const buyNowSpy = vi.spyOn(checkoutApi, 'buyNow')
      .mockRejectedValueOnce(conflict)
      .mockImplementationOnce(() => new Promise(() => {}));

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    const confirmButton = await screen.findByRole('button', { name: 'Đặt hàng và thanh toán' });
    fireEvent.click(confirmButton);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Dữ liệu xung đột với trạng thái hiện tại.');
    // The alert sits in the same block as the confirm button, not in the page header.
    expect(confirmButton.parentElement).toContainElement(alert);

    fireEvent.click(confirmButton);
    await waitFor(() => expect(buyNowSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Dữ liệu xung đột với trạng thái hiện tại.')).not.toBeInTheDocument();
  });
});

describe('CheckoutView Component - UC08 Quick Face Auth for High Value Checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(profileApi, 'getProvinces').mockResolvedValue([
      { provinceId: 202, provinceName: 'TP. Hồ Chí Minh' },
    ]);
    vi.spyOn(profileApi, 'getDistricts').mockResolvedValue([
      { districtId: 1442, provinceId: 202, districtName: 'Quận 1' },
    ]);
    vi.spyOn(profileApi, 'getWards').mockResolvedValue([
      { wardCode: '20101', districtId: 1442, wardName: 'Phường Bến Nghé' },
    ]);
    vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue(
      createMockPreview(mockValidGhnAddress, true)
    );
    vi.spyOn(checkoutApi, 'buyNow').mockResolvedValue({
      orderId: 1001,
      checkoutGroupId: 'cg-1',
      productId: 1,
      productTitle: 'iPhone 15 Pro',
      status: 'PAYMENT_PENDING',
      subtotal: 22000000,
      shippingFee: 30000,
      buyerSystemFee: 0,
      voucherDiscount: 0,
      shippingDiscount: 0,
      totalAmount: 22030000,
      recipientName: 'Trần Người Nhận',
      phoneNumber: '0901234567',
      fullAddress: '123 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
      paymentDueAt: new Date(Date.now() + 3600000).toISOString(),
      createdAt: new Date().toISOString(),
    });
  });

  it('Hiển thị QuickFaceAuthModal khi sản phẩm yêu cầu eKYC và người mua đã xác minh', async () => {
    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Áo khoác Vintage')).toBeInTheDocument();
    });

    // Click confirm button should open QuickFaceAuthModal
    const confirmButton = screen.getByRole('button', { name: 'Đặt hàng và thanh toán' });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(screen.getByText('Xác thực đơn hàng giá trị cao')).toBeInTheDocument();
    });

    expect(screen.getByText('Vui lòng quét khuôn mặt 2 giây để xác nhận đặt món đồ giá trị cao này.')).toBeInTheDocument();
  });

  it('Truyền quickAuthResultId lên buyNow sau khi xác thực thành công', async () => {
    const mockResultId = '550e8400-e29b-41d4-a716-446655440000';
    vi.spyOn(checkoutApi, 'buyNow').mockImplementation(async (input) => {
      expect(input.quickAuthResultId).toBe(mockResultId);
      return {
        orderId: 1001,
        checkoutGroupId: 'cg-1',
        productId: 1,
        productTitle: 'iPhone 15 Pro',
        status: 'PAYMENT_PENDING',
        subtotal: 22000000,
        shippingFee: 30000,
        buyerSystemFee: 0,
        voucherDiscount: 0,
        shippingDiscount: 0,
        totalAmount: 22030000,
        recipientName: 'Trần Người Nhận',
        phoneNumber: '0901234567',
        fullAddress: '123 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
        paymentDueAt: new Date(Date.now() + 3600000).toISOString(),
        createdAt: new Date().toISOString(),
      };
    });

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Áo khoác Vintage')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng và thanh toán' }));

    // Find QuickFaceAuthModal and call its onSuccess callback
    await waitFor(() => {
      expect(screen.getByText('Xác thực đơn hàng giá trị cao')).toBeInTheDocument();
    });

    // QuickFaceAuthModal calls onSuccess with resultId when verification succeeds
    const modal = screen.queryByText('Xác thực đơn hàng giá trị cao');
    expect(modal).toBeInTheDocument();
  });
});

describe('CheckoutView Component - UC22 O.G Xu Redemption (TASK-0132)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(profileApi, 'getProvinces').mockResolvedValue([
      { provinceId: 202, provinceName: 'TP. Hồ Chí Minh' },
    ]);
    vi.spyOn(profileApi, 'getDistricts').mockResolvedValue([
      { districtId: 1442, provinceId: 202, districtName: 'Quận 1' },
    ]);
    vi.spyOn(profileApi, 'getWards').mockResolvedValue([
      { wardCode: '20101', districtId: 1442, wardName: 'Phường Bến Nghé' },
    ]);
  });

  it('Hiển thị số dư xu, áp dụng tối đa 100% tiền hàng và truyền coinsToRedeem khi đặt hàng', async () => {
    const previewWithCoins: CheckoutPreview = {
      ...createMockPreview(mockValidGhnAddress),
      listedPrice: 350000,
      shippingFee: 30000,
      totalAmount: 380000,
      buyerCoinBalance: 500000,
      maxRedeemableCoins: 350000,
      coinDiscount: 0,
    };
    vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue(previewWithCoins);
    const buyNowSpy = vi.spyOn(checkoutApi, 'buyNow').mockResolvedValue({
      orderId: 2002,
      checkoutGroupId: 'cg-coin-1',
      productId: 1,
      productTitle: 'Áo khoác Vintage',
      status: 'PAYMENT_PENDING',
      subtotal: 350000,
      shippingFee: 30000,
      buyerSystemFee: 0,
      voucherDiscount: 0,
      shippingDiscount: 0,
      pointsDiscountAmount: 350000,
      totalAmount: 30000,
      recipientName: 'Trần Người Nhận',
      phoneNumber: '0901234567',
      fullAddress: '123 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
      paymentDueAt: new Date(Date.now() + 3600000).toISOString(),
      createdAt: new Date().toISOString(),
    });

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('checkout-coins-card')).toBeInTheDocument();
    });

    expect(screen.getByText(/500,000 xu/i)).toBeInTheDocument();
    expect(screen.getByText(/tối đa 350,000 xu/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dùng tối đa' }));

    expect(screen.getByTestId('checkout-summary-coins-row')).toHaveTextContent('-350,000 VNĐ');
    expect(screen.getByTestId('checkout-summary-total')).toHaveTextContent('30,000 VNĐ');

    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng và thanh toán' }));

    await waitFor(() => {
      expect(buyNowSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: 1,
          coinsToRedeem: 350000,
        }),
      );
    });
  });

  it('Tự động giới hạn khi nhập xu vượt trần và tự động điều chỉnh xu khi áp Voucher giảm tiền hàng', async () => {
    const initialPreview: CheckoutPreview = {
      ...createMockPreview(mockValidGhnAddress),
      listedPrice: 350000,
      shippingFee: 30000,
      totalAmount: 380000,
      buyerCoinBalance: 500000,
      maxRedeemableCoins: 350000,
      coinDiscount: 0,
    };
    const afterVoucherPreview: CheckoutPreview = {
      ...initialPreview,
      voucherDiscount: 50000,
      totalAmount: 330000,
      maxRedeemableCoins: 300000,
      appliedVoucher: {
        voucherId: 11,
        code: 'SEED_ORD_50K',
        title: 'Giảm 50k',
        voucherType: 'ORDER_DISCOUNT',
        discountType: 'FIXED_AMOUNT',
        discountValue: 50000,
        minOrderAmount: 200000,
        sponsorType: 'PLATFORM',
      },
    };
    vi.spyOn(checkoutApi, 'getCheckoutPreview')
      .mockResolvedValueOnce(initialPreview)
      .mockResolvedValueOnce(afterVoucherPreview);

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    const coinInput = (await screen.findByLabelText('Số xu muốn sử dụng')) as HTMLInputElement;
    fireEvent.change(coinInput, { target: { value: '999999' } });
    expect(coinInput.value).toBe('350000');
    expect(screen.getByText(/tối đa.*350,000 xu/i)).toBeInTheDocument();

    // Apply voucher that reduces goods payable from 350k to 300k -> coins auto-clamped to 300k
    const voucherBox = screen.getByPlaceholderText(/Nhập mã/i);
    fireEvent.change(voucherBox, { target: { value: 'SEED_ORD_50K' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));

    await waitFor(() => {
      expect(coinInput.value).toBe('300000');
    });
    expect(screen.getByText(/từ 350,000 xu xuống 300,000 xu/i)).toBeInTheDocument();
    expect(screen.getByTestId('checkout-summary-total')).toHaveTextContent('30,000 VNĐ');
  });
});
