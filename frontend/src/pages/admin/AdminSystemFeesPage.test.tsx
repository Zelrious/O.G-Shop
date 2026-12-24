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
      expect(screen.getByText((_, node) => node?.tagName === 'STRONG' && node.textContent === '400,000 VNĐ')).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: 'Lên lịch phiên bản' }));

    expect(screen.getByRole('dialog', { name: 'Lên lịch biểu phí LISTING_V2_2026' })).toBeInTheDocument();
    expect(screen.queryByText(/UC72/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận ban hành' }));

    await waitFor(() => {
      expect(createListingSpy).toHaveBeenCalledWith(expect.objectContaining({
        policyCode: 'LISTING_V2_2026',
        thresholdAmount: 100000,
        fixedBelow: 10000,
        rateAtOrAbove: 0.1,
      }));
      expect(screen.getByText(/Đã lên lịch biểu phí LISTING_V2/)).toBeInTheDocument();
    });
  });

  it('chặn mốc hiệu lực trùng hoặc trước phiên bản đã lên lịch và giữ mức phí đang soạn khi làm mới', async () => {
    const policy = { policyId: 1, policyCode: 'LISTING_V1', thresholdAmount: 100000, fixedBelow: 10000, rateAtOrAbove: 0.015, effectiveFrom: '2026-01-01T00:00:00Z', effectiveUntil: null, createdBy: 1, createdByName: 'Admin', phase: 'ACTIVE' as const };
    vi.spyOn(adminFeesApi, 'getOverview').mockResolvedValue({
      activeListingPolicy: policy,
      listingPolicies: [policy, { ...policy, policyId: 2, policyCode: 'LISTING_FAR', effectiveFrom: '2099-01-01T00:00:00Z', phase: 'SCHEDULED' }],
      activeTransactionPolicy: null,
      transactionPolicies: [],
    });
    const create = vi.spyOn(adminFeesApi, 'createListingFeePolicy');
    render(<MemoryRouter><AdminSystemFeesPage /></MemoryRouter>);

    expect(await screen.findByLabelText(/Phí từ ngưỡng/)).toHaveValue(1.5);
    fireEvent.change(screen.getByLabelText(/Phí dưới ngưỡng/), { target: { value: '12000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Làm mới' })).toBeEnabled());
    expect(screen.getByLabelText(/Phí dưới ngưỡng/)).toHaveValue('12,000');

    fireEvent.click(screen.getByRole('button', { name: 'Lên lịch phiên bản' }));
    expect(screen.getByText(/LISTING_FAR đã được lên lịch/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('không lên lịch khi mức phí dán vào là số âm, và gửi đúng số sau khi sửa', async () => {
    vi.spyOn(adminFeesApi, 'getOverview').mockResolvedValue({ activeListingPolicy: null, listingPolicies: [], activeTransactionPolicy: null, transactionPolicies: [] });
    const create = vi.spyOn(adminFeesApi, 'createListingFeePolicy').mockRejectedValue(new Error('dừng ở đây'));
    render(<MemoryRouter><AdminSystemFeesPage /></MemoryRouter>);
    const fee = await screen.findByLabelText(/Phí dưới ngưỡng/);

    fireEvent.input(fee, { target: { value: '-50000' }, inputType: 'insertFromPaste' });
    fireEvent.click(screen.getByRole('button', { name: 'Lên lịch phiên bản' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Không nhận số âm.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(create).not.toHaveBeenCalled();

    fireEvent.input(fee, { target: { value: '50,000' }, inputType: 'insertFromPaste' });
    fireEvent.click(screen.getByRole('button', { name: 'Lên lịch phiên bản' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận ban hành' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ fixedBelow: 50000 })));
  });
});
