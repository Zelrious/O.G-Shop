import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminSystemFeesPage } from './AdminSystemFeesPage';
import { adminFeesApi } from '../../features/management/adminFeesApi';

describe('AdminSystemFeesPage (Listing Fee Policy Management)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads active listing policy, hides obsolete transaction fee tab and spec codes, simulates top-up, and schedules a new policy via DateTimePicker', async () => {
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
      activeTransactionPolicy: null,
      transactionPolicies: [],
    });

    const createListingSpy = vi.spyOn(adminFeesApi, 'createListingFeePolicy').mockResolvedValue({
      policyId: 2,
      policyCode: 'LISTING_V2',
      thresholdAmount: 100000,
      fixedBelow: 10000,
      rateAtOrAbove: 0.1,
      effectiveFrom: '2026-12-10T09:00:00Z',
      effectiveUntil: null,
      createdBy: 1,
      createdByName: 'Admin',
      phase: 'SCHEDULED',
    });

    const { container } = render(
      <MemoryRouter>
        <AdminSystemFeesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('LISTING_INITIAL_V1').length).toBeGreaterThanOrEqual(1);
      // Default simulator: 80,000 * 5 = 400,000 -> 10% = 40,000 VNĐ
      expect(screen.getByText('400,000 VNĐ')).toBeInTheDocument();
    });

    // Legacy per-order transaction fee tab must NOT be rendered
    expect(screen.queryByText(/Biểu phí giao dịch đơn hàng/i)).not.toBeInTheDocument();

    // No internal UC/BR spec codes leaked on user-facing UI
    expect(container.textContent).not.toMatch(/\b(UC\d+|BR-UC\d+|PO-\d+)\b/);

    // Shared DateTimePicker opens with futureOnly quick action and 24h time selection
    fireEvent.click(screen.getByRole('button', { name: /Ngày giờ bắt đầu hiệu lực/i }));
    const dialog = screen.getByRole('dialog', { name: /Ngày giờ bắt đầu hiệu lực/i });
    expect(within(dialog).getByRole('button', { name: 'Ngày mai 00:00' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ngày mai 00:00' }));
    const hourListbox = within(dialog).getByRole('listbox', { name: 'Chọn giờ' });
    fireEvent.click(within(hourListbox).getByRole('option', { name: '09' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xong' }));

    fireEvent.change(screen.getByLabelText(/Mã phiên bản biểu phí/i), { target: { value: 'LISTING_V2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lên lịch phiên bản biểu phí mới' }));

    expect(screen.getByText('Xác nhận ban hành biểu phí đăng tin')).toBeInTheDocument();
    expect(screen.queryByText(/UC72/i)).not.toBeInTheDocument();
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
