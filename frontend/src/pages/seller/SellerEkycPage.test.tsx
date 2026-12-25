import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SellerEkycPage } from './SellerEkycPage';
import { AuthContext } from '../../features/auth/context';
import { UserPrincipal } from '../../features/auth/types';
import { ekycApi } from '../../features/verification/ekycApi';

const createAuthContextValue = (user: UserPrincipal | null) => ({
  user,
  isAuthenticated: Boolean(user),
  isLoading: false,
  error: null,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  clearError: vi.fn(),
  reloadCurrentUser: vi.fn(),
});

describe('SellerEkycPage Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const verifiedSellerUser: UserPrincipal = {
    userId: 1,
    email: 'seller@ogshop.vn',
    fullName: 'Tran Van Ban Hang',
    phoneNumber: '0987654321',
    roles: ['BUYER', 'SELLER'],
    createdAt: '2026-10-01',
    verifiedSeller: true,
  };

  it('renders seller eKYC profile details card with verified status and masked CCCD', async () => {
    vi.spyOn(ekycApi, 'getStatus').mockResolvedValueOnce({
      hasProfile: true,
      canSubmit: false,
      isSeller: true,
      nonmatchCount: 0,
      state: 'VERIFIED',
      submittedData: {
        cccdNumber: '001095012345',
        fullName: 'TRAN VAN BAN HANG',
        dob: '01/01/1995',
        gender: 'Nam',
        hometown: 'Hà Nội',
        address: '123 Ba Đình, Hà Nội',
      },
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider value={createAuthContextValue(verifiedSellerUser)}>
          <SellerEkycPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Xác minh' })).toBeInTheDocument();
      expect(screen.getByText('Đã xác minh')).toBeInTheDocument();
      expect(screen.getByText('001******345')).toBeInTheDocument();
      expect(screen.getByText('TRAN VAN BAN HANG')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Đổi CCCD khác' })).toBeInTheDocument();
    });
  });

  it('opens QuickFaceAuthModal when clicking update eKYC, and closing it keeps seller on the page', async () => {
    vi.spyOn(ekycApi, 'getStatus').mockResolvedValueOnce({
      hasProfile: true,
      canSubmit: false,
      isSeller: true,
      nonmatchCount: 0,
      state: 'VERIFIED',
      submittedData: {
        cccdNumber: '001095012345',
        fullName: 'TRAN VAN BAN HANG',
        dob: '01/01/1995',
        gender: 'Nam',
        hometown: 'Hà Nội',
        address: '123 Ba Đình, Hà Nội',
      },
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider value={createAuthContextValue(verifiedSellerUser)}>
          <SellerEkycPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Đổi CCCD khác' })).toBeInTheDocument();
    });

    // Click update eKYC button
    fireEvent.click(screen.getByRole('button', { name: 'Đổi CCCD khác' }));

    // Modal opens
    await waitFor(() => {
      expect(screen.getByText('Quét khuôn mặt')).toBeInTheDocument();
    });

    // Click close/cancel on modal
    const cancelBtn = screen.getByRole('button', { name: 'Đóng cửa sổ' });
    fireEvent.click(cancelBtn);

    // Modal is closed, and user remains on seller eKYC page
    await waitFor(() => {
      expect(screen.queryByText('Quét khuôn mặt')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Xác minh' })).toBeInTheDocument();
    });
  });
});
