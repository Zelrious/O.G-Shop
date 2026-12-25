import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { CheckoutView } from './components/CheckoutView';
import { checkoutApi } from './checkoutApi';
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

const createMockPreview = (selectedAddress: typeof mockValidGhnAddress, requiresBuyerEkyc = false): CheckoutPreview => ({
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


describe('CheckoutView - mua nhiều món theo giá niêm yết', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('xem giá theo số món đã chọn và gửi số món khi đặt hàng', async () => {
    const previewSpy = vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue({
      ...createMockPreview(mockValidGhnAddress),
      quantity: 3,
      quantityAvailable: 5,
      totalAmount: 1080000,
    });
    const buyNowSpy = vi.spyOn(checkoutApi, 'buyNow').mockImplementation(() => new Promise(() => {}));

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} quantity={3} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await screen.findByText('Áo khoác Vintage');
    expect(previewSpy).toHaveBeenCalledWith(1, undefined, undefined, 3);
    expect(screen.getByText('Tiền hàng (3 món)')).toBeInTheDocument();
    expect(screen.getByText('Giá mỗi món, mua 3 món')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng và thanh toán' }));
    await waitFor(() => expect(buyNowSpy).toHaveBeenCalledTimes(1));
    expect(buyNowSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ productId: 1, quantity: 3 }));
  });

  it('giá thỏa thuận luôn mua đúng 1 món', async () => {
    const previewSpy = vi.spyOn(checkoutApi, 'getCheckoutPreview').mockResolvedValue({
      ...createMockPreview(mockValidGhnAddress),
      agreedPrice: 300000,
      acceptedOfferId: 77,
      quantity: 1,
    });
    const buyNowSpy = vi.spyOn(checkoutApi, 'buyNow').mockImplementation(() => new Promise(() => {}));

    render(
      <AuthContext.Provider value={mockVerifiedAuth}>
        <BrowserRouter>
          <CheckoutView productId={1} offerId={77} quantity={3} />
        </BrowserRouter>
      </AuthContext.Provider>
    );

    await screen.findByText('Áo khoác Vintage');
    expect(previewSpy).toHaveBeenCalledWith(1, undefined, 77, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng và thanh toán' }));
    await waitFor(() => expect(buyNowSpy).toHaveBeenCalledTimes(1));
    expect(buyNowSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ offerId: 77, quantity: undefined }));
  });
});
