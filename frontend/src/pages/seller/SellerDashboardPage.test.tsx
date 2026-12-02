import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { SellerDashboardPage } from './SellerDashboardPage';
import { AuthContext } from '../../features/auth/context';
import { AuthContextType, UserPrincipal } from '../../features/auth/types';
import { sellerSettingsApi } from '../../features/seller/sellerSettingsApi';
import { ordersApi } from '../../features/orders/ordersApi';
import { listingApi } from '../../features/listing/listingApi';
import { publicSellerApi } from '../../features/seller/publicSellerApi';

const sellerUser: UserPrincipal = {
  userId: 20,
  email: 'seller@ogshop.vn',
  fullName: 'Trần Thị Bán',
  roles: ['BUYER', 'SELLER'],
  createdAt: '2026-09-01T00:00:00Z',
  verifiedSeller: true,
};

const authValue: AuthContextType = {
  user: sellerUser,
  isAuthenticated: true,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  reloadCurrentUser: vi.fn().mockResolvedValue(undefined),
};

describe('SellerDashboardPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders real KPI figures and recent orders from backend APIs', async () => {
    vi.spyOn(sellerSettingsApi, 'getSettings').mockResolvedValue({
      storeName: 'Tiệm Đồ Cũ An Nhiên',
      hotlinePhone: '0901234567',
      pickupAddressId: 1,
      returnAddressId: 1,
      bankAccountNumberMasked: '****1234',
      verifiedSeller: true,
      hasStoreInfo: true,
    } as never);

    vi.spyOn(ordersApi, 'getSellerDashboardSummary').mockResolvedValue({
      escrowHeldAmount: 7250000,
      disputedAmount: 500000,
      ordersToPackCount: 3,
      shippingOrdersCount: 2,
      completedOrdersCount: 19,
      disputedOrdersCount: 1,
      recentOrdersToShip: [
        {
          orderId: 901,
          checkoutGroupId: 'grp-1',
          productId: 55,
          productTitle: 'Máy film Olympus OM-1',
          productThumbnail: null,
          unitPrice: 3200000,
          quantity: 1,
          totalAmount: 3250000,
          currency: 'VND',
          status: 'PAID_HELD',
          paymentStatus: 'HELD',
          partnerId: 11,
          partnerName: 'Nguyễn Minh Quân',
          createdAt: '2026-11-24T08:00:00Z',
          paymentDueAt: '2026-11-24T08:30:00Z',
          completedAt: null,
          cancelledAt: null,
        },
      ],
    });

    vi.spyOn(listingApi, 'getSellerProducts').mockResolvedValue({
      items: [
        { productId: 55, status: 'ACTIVE' },
        { productId: 56, status: 'ACTIVE' },
        { productId: 57, status: 'DRAFT' },
      ] as never,
      totalElements: 3,
      totalPages: 1,
      size: 100,
      page: 0,
      hasNext: false,
    });

    vi.spyOn(publicSellerApi, 'getPublicProfile').mockResolvedValue({
      sellerId: 20,
      displayName: 'Trần Thị Bán',
      avatarUrl: null,
      ekycVerified: true,
      joinedAt: '2026-09-01T00:00:00Z',
      stats: {
        averageRating: 4.8,
        totalReviews: 14,
        activeProductsCount: 2,
        completedTransactionsCount: 19,
        ratingDistribution: {},
      },
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue}>
          <SellerDashboardPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('7.250.000₫')).toBeInTheDocument();
      expect(screen.getByText('3 đơn')).toBeInTheDocument();
      expect(screen.getByText('2 tin')).toBeInTheDocument();
      expect(screen.getByText('4.8 / 5.0')).toBeInTheDocument();
      expect(screen.getByText('#OG-ORD-901')).toBeInTheDocument();
      expect(screen.getByText('Máy film Olympus OM-1')).toBeInTheDocument();
      expect(screen.getByText('Nguyễn Minh Quân')).toBeInTheDocument();
    });

    expect(screen.queryByText('#OG-ORD-8821')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Xác nhận đơn' })).toHaveAttribute('href', '/seller/orders/901');
  });

  it('renders empty state and error alert gracefully when summary fails', async () => {
    vi.spyOn(sellerSettingsApi, 'getSettings').mockResolvedValue({
      verifiedSeller: true,
      hasStoreInfo: true,
    } as never);
    vi.spyOn(ordersApi, 'getSellerDashboardSummary').mockRejectedValue(
      new Error('Mất kết nối máy chủ tổng quan'),
    );
    vi.spyOn(listingApi, 'getSellerProducts').mockResolvedValue({
      items: [],
      totalElements: 0,
      totalPages: 0,
      size: 100,
      page: 0,
      hasNext: false,
    });
    vi.spyOn(publicSellerApi, 'getPublicProfile').mockRejectedValue(new Error('SELLER_PROFILE_NOT_FOUND'));

    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue}>
          <SellerDashboardPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Mất kết nối máy chủ tổng quan/i)).toBeInTheDocument();
      expect(screen.getByText('Chưa có đánh giá')).toBeInTheDocument();
      expect(screen.getByText(/Hiện chưa có đơn hàng nào đang chờ đóng gói/i)).toBeInTheDocument();
    });
  });
});
