import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SellerVerificationPage } from './SellerVerificationPage';
import { useAuth } from '../features/auth';
import { ekycApi } from '../features/verification';

vi.mock('../features/auth', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../features/verification', () => ({
  ekycApi: {
    getStatus: vi.fn(),
  },
  verificationApi: {
    activateMvpSeller: vi.fn(),
  },
  FaceScanner: () => null,
  SecureAssetImage: () => null,
}));

vi.mock('../features/verification/components/QuickFaceAuthModal', () => ({
  QuickFaceAuthModal: () => null,
}));

vi.mock('../features/seller/sellerSettingsApi', () => ({
  sellerSettingsApi: {
    getSettings: vi.fn().mockRejectedValue(new Error('not seller yet')),
    updateSettings: vi.fn(),
  },
}));

vi.mock('../features/profile', () => ({
  profileApi: {
    getProfile: vi.fn().mockResolvedValue({ userId: 1389, fullName: 'Test User', email: 'test@local' }),
    getAddresses: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('../features/disputes/returnCaseApi', () => ({
  returnCaseApi: {},
}));

const ResumedLocationProbe = () => {
  const loc = useLocation();
  return <h1 data-testid="resumed-location">{loc.pathname + loc.search}</h1>;
};

describe('SellerVerificationPage UC60 eKYC resume flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('auto-resumes to /notifications?resumeNotificationId=... from Step 5 once eKYC transitions PENDING -> VERIFIED and SELLER role reloads', async () => {
    let currentRoles = ['BUYER'];
    const reloadCurrentUser = vi.fn().mockImplementation(async () => {
      currentRoles = ['BUYER', 'SELLER'];
    });

    vi.mocked(useAuth).mockImplementation(() => ({
      user: {
        userId: 1389,
        email: 'uc60.ekyc.bell@test.local',
        fullName: 'UC60 eKYC Bell User',
        roles: currentRoles,
        verifiedSeller: currentRoles.includes('SELLER'),
        sellerApprovalRequired: false,
      },
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      verifyRegistration: vi.fn(),
      reloadCurrentUser,
    }) as unknown as ReturnType<typeof useAuth>);

    let ekycState: 'PENDING' | 'VERIFIED' = 'PENDING';
    vi.mocked(ekycApi.getStatus).mockImplementation(async () => ({
      hasProfile: true,
      hasVerifiedProfile: ekycState === 'VERIFIED',
      profileId: 226,
      state: ekycState,
      revisionNo: 1,
    }) as Awaited<ReturnType<typeof ekycApi.getStatus>>);

    const { rerender } = render(
      <MemoryRouter initialEntries={['/seller-verification?resumeNotificationId=667']}>
        <Routes>
          <Route path="/seller-verification" element={<SellerVerificationPage />} />
          <Route path="/notifications" element={<ResumedLocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    const refreshBtn = await screen.findByRole('button', { name: 'Kiểm tra lại trạng thái' });
    expect(screen.getByText(/Hoàn tất xác minh eKYC để tiếp tục mở thông báo #667/i)).toBeInTheDocument();

    // Simulate KTV approval transitioning eKYC profile to VERIFIED before user clicks refresh
    ekycState = 'VERIFIED';
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(reloadCurrentUser).toHaveBeenCalledTimes(1);
    });

    // Simulate AuthContext state update after reloadCurrentUser resolves with SELLER role
    rerender(
      <MemoryRouter initialEntries={['/seller-verification?resumeNotificationId=667']}>
        <Routes>
          <Route path="/seller-verification" element={<SellerVerificationPage />} />
          <Route path="/notifications" element={<ResumedLocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('resumed-location')).toHaveTextContent('/notifications?resumeNotificationId=667');
  });
});

