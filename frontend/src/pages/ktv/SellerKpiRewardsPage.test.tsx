import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { SellerKpiRewardsPage } from './SellerKpiRewardsPage';
import {
  sellerKpiApi,
  SellerKpiEvaluationQueueItem,
} from '../../features/management/sellerKpiApi';

const sampleEval: SellerKpiEvaluationQueueItem = {
  evaluationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  programCode: 'SELLER_KPI_MONTHLY_200K',
  sellerId: 102,
  cycleMonth: '2026-11',
  policyVersion: 'V2026_11',
  timezone: 'Asia/Ho_Chi_Minh',
  windowStartAt: '2026-09-01T00:00:00Z',
  cutoffAt: '2026-11-30T16:59:59Z',
  sellerApprovedAt: '2026-06-01T00:00:00Z',
  tenureMet: true,
  approvedListingsCount: 15,
  completedOrders2m: 22,
  deliveredOrders2m: 23,
  returnedOrders2m: 1,
  returnRatePercent: 4.35,
  verifiedReports2m: 0,
  eligible: true,
  rewardCoins: 200000,
  walletLabel: 'Xu tích lũy',
  failureReasons: [],
  evidenceSnapshot: {},
  status: 'PENDING_APPROVAL',
  evaluatedAt: '2026-11-30T17:00:00Z',
  approvedBy: null,
  approvedAt: null,
  approvalNote: null,
};

describe('SellerKpiRewardsPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads queue, runs dry-run evaluation, approves grant, and submits clawback', async () => {
    vi.spyOn(sellerKpiApi, 'listEvaluations').mockResolvedValue([sampleEval]);
    const evalSpy = vi.spyOn(sellerKpiApi, 'evaluate').mockResolvedValue({
      ...sampleEval,
      dryRun: true,
      metrics: [
        {
          metricCode: 'TENURE',
          description: 'Thâm niên bán hàng >= 2 tháng',
          actualValue: true,
          requiredRule: '>= 2 tháng',
          passed: true,
          reason: null,
        },
      ],
    });
    const approveSpy = vi.spyOn(sellerKpiApi, 'approveAndGrant').mockResolvedValue({
      grantId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      evaluationId: sampleEval.evaluationId,
      programCode: sampleEval.programCode,
      sellerId: 102,
      cycleMonth: '2026-11',
      policyVersion: 'V2026_11',
      grantedAmount: 200000,
      clawedBackAmount: 0,
      unrecoveredAmount: 0,
      walletLabel: 'Xu tích lũy',
      ledgerEntryId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      approvedBy: 300,
      approvalNote: 'Đạt chuẩn',
      status: 'GRANTED',
      grantedAt: '2026-12-01T02:00:00Z',
      idempotentReplay: false,
    });
    const grantsSpy = vi.spyOn(sellerKpiApi, 'getSellerGrants').mockResolvedValue([
      {
        grantId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        evaluationId: sampleEval.evaluationId,
        programCode: sampleEval.programCode,
        sellerId: 102,
        cycleMonth: '2026-11',
        policyVersion: 'V2026_11',
        grantedAmount: 200000,
        clawedBackAmount: 0,
        unrecoveredAmount: 0,
        walletLabel: 'Xu tích lũy',
        ledgerEntryId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        approvedBy: 300,
        approvalNote: 'Đạt chuẩn',
        status: 'GRANTED',
        grantedAt: '2026-12-01T02:00:00Z',
        idempotentReplay: false,
      },
    ]);
    const clawbackSpy = vi.spyOn(sellerKpiApi, 'clawbackGrant').mockResolvedValue({
      clawbackId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      grantId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      sellerId: 102,
      originalLedgerEntryId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      offsettingLedgerEntryId: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
      requestedAmount: 200000,
      recoveredAmount: 200000,
      unrecoveredAmount: 0,
      sellerWalletBalanceAfter: 0,
      reason: 'Phát hiện gian lận đơn ảo',
      actorId: 300,
      commandKey: 'KPI-CLAWBACK:test',
      grantStatusAfter: 'CLAWED_BACK',
      createdAt: '2026-12-01T03:00:00Z',
      idempotentReplay: false,
    });

    render(
      <MemoryRouter>
        <SellerKpiRewardsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Seller #102')).toBeInTheDocument();
      expect(screen.getByText('200.000 Xu')).toBeInTheDocument();
    });

    // Dry-run evaluation
    fireEvent.change(screen.getByLabelText(/^ID Người bán \*/i), { target: { value: '102' } });
    fireEvent.click(screen.getByRole('button', { name: /Chạy thử \(Dry-run\)/i }));

    await waitFor(() => {
      expect(evalSpy).toHaveBeenCalledWith(expect.objectContaining({ sellerId: 102, dryRun: true }));
      expect(screen.getByText(/Thâm niên bán hàng >= 2 tháng/i)).toBeInTheDocument();
    });

    // Approve & Grant
    fireEvent.click(screen.getByRole('button', { name: 'Phê duyệt & Cấp xu' }));
    fireEvent.change(screen.getByLabelText(/Ghi chú phê duyệt/i), { target: { value: 'Đạt chuẩn' } });
    const confirmButtons = screen.getAllByRole('button', { name: 'Phê duyệt & Cấp xu' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(sampleEval.evaluationId, 'Đạt chuẩn');
      expect(screen.getByText(/Đã phê duyệt và cấp 200\.000 Xu cho Seller #102/i)).toBeInTheDocument();
    });

    // Grant History & Clawback
    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử / Thu hồi' }));
    await waitFor(() => {
      expect(grantsSpy).toHaveBeenCalledWith(102);
      expect(screen.getByRole('button', { name: 'Thu hồi xu (Clawback)' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Thu hồi xu (Clawback)' }));
    fireEvent.change(screen.getByLabelText(/Lý do thu hồi/i), {
      target: { value: 'Phát hiện gian lận đơn ảo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu hồi' }));

    await waitFor(() => {
      expect(clawbackSpy).toHaveBeenCalledWith(
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        expect.objectContaining({
          amount: 200000,
          reason: 'Phát hiện gian lận đơn ảo',
        }),
      );
      expect(screen.getByText(/Đã thu hồi 200\.000 Xu từ Seller #102/i)).toBeInTheDocument();
    });
  });
});
