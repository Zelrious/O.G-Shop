import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminSystemFeesPage } from './AdminSystemFeesPage';
import { adminFeesApi } from '../../features/management/adminFeesApi';

describe('AdminSystemFeesPage (UC72 & UC50 Real API)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads real listing & transaction policies, simulates BR-UC72-02 top-up, and schedules new listing policy', async () => {
    vi.spyOn(adminFeesApi, 'getOverview').mockResolvedValue({
      activeListingPolicy: {
        policyId: 1,
        policyCode: 'LISTING_INITIAL_V1',
        thresholdAmount: 100000,
        fixedBelow: 10000,
        rateAtOrAbove: 0.1,
        effectiveFrom: '2026-10-01T00:00:00Z',
        effectiveUntil: null,
        createdBy: 1,
        createdByName: 'Admin',
        phase: 'ACTIVE',
      },
      listingPolicies: [
        {
          policyId: 1,
          policyCode: 'LISTING_INITIAL_V1',
          thresholdAmount: 100000,
          fixedBelow: 10000,
          rateAtOrAbove: 0.1,
          effectiveFrom: '2026-10-01T00:00:00Z',
          effectiveUntil: null,
          createdBy: 1,
          createdByName: 'Admin',
          phase: 'ACTIVE',
        },
      ],
      activeTransactionPolicy: {
        feePolicyId: 10,
        policyCode: 'SYS_V1',
        policyName: 'Chính sách mặc định',
        buyerFeeRate: 0,
        buyerFixedFee: 0,
        sellerFeeRate: 0.025,
        sellerFixedFee: 0,
        minimumBuyerFee: null,
        maximumBuyerFee: null,
        minimumSellerFee: null,
        maximumSellerFee: null,
        currency: 'VND',
        status: 'ACTIVE',
        version: 1,
        effectiveFrom: '2026-10-01T00:00:00Z',
        effectiveTo: null,
        createdAt: '2026-10-01T00:00:00Z',
        createdBy: 1,
        createdByName: 'Admin',
      },
      transactionPolicies: [],
    });

    const createListingSpy = vi.spyOn(adminFeesApi, 'createListingFeePolicy').mockResolvedValue({
      policyId: 2,
      policyCode: 'LISTING_V2',
      thresholdAmount: 100000,
      fixedBelow: 10000,
      rateAtOrAbove: 0.1,
      effectiveFrom: '2026-12-10T00:00:00Z',
      effectiveUntil: null,
      createdBy: 1,
      createdByName: 'Admin',
      phase: 'SCHEDULED',
    });

    render(
      <MemoryRouter>
        <AdminSystemFeesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('LISTING_INITIAL_V1')).toBeInTheDocument();
      // Default simulator: 80,000 * 5 = 400,000 -> 10% = 40,000 VNĐ
      expect(screen.getByText('400,000 VNĐ')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Mã phiên bản biểu phí/i), { target: { value: 'LISTING_V2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lên lịch phiên bản biểu phí mới' }));

    expect(screen.getByText(/Xác nhận ban hành biểu phí đăng tin \(UC72\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận ban hành' }));

    await waitFor(() => {
      expect(createListingSpy).toHaveBeenCalledWith(expect.objectContaining({
        policyCode: 'LISTING_V2',
        thresholdAmount: 100000,
        fixedBelow: 10000,
        rateAtOrAbove: 0.1,
      }));
      expect(screen.getByText(/Đã ban hành biểu phí đăng tin LISTING_V2/i)).toBeInTheDocument();
    });
  });
});
