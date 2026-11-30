import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { GroupPaymentView } from './GroupPaymentView';
import { paymentApi } from '../paymentApi';
import { GroupPaymentInfo } from '../types';

vi.mock('../paymentApi', () => ({
  paymentApi: { getGroupPaymentInfo: vi.fn(), createGroupPayment: vi.fn(), processGroupMockPayment: vi.fn() },
}));

const info = (over: Partial<GroupPaymentInfo> = {}) =>
  ({
    groupId: 'g-1',
    state: 'READY',
    paymentMethod: 'E_WALLET_MOCK',
    expectedTotal: 130000,
    groupSubtotal: 100000,
    groupShippingFee: 30000,
    groupVoucherDiscount: 0,
    groupShippingDiscount: 0,
    groupPointsDiscount: 0,
    coinsUsed: 0,
    paymentDueAt: new Date(Date.now() + 3_600_000).toISOString(),
    orders: [{ orderId: 1, totalAmount: 130000, status: 'PAYMENT_PENDING', itemCount: 1 }],
    ...over,
  }) as GroupPaymentInfo;

const show = async (value: GroupPaymentInfo) => {
  vi.mocked(paymentApi.getGroupPaymentInfo).mockResolvedValue(value);
  render(
    <MemoryRouter>
      <GroupPaymentView groupId="g-1" />
    </MemoryRouter>
  );
  await screen.findByTestId('group-payment-card');
};

describe('GroupPaymentView', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers only the simulated buttons for a mock method, with the deadline', async () => {
    await show(info());
    expect(screen.getByTestId('group-pay-mock-success')).toBeInTheDocument();
    expect(screen.queryByTestId('group-pay-vnpay')).not.toBeInTheDocument();
    expect(screen.getByText(/Hạn thanh toán/)).toBeInTheDocument();
  });

  it('offers only the gateway for VNPay', async () => {
    await show(info({ paymentMethod: 'VNPAY' }));
    expect(screen.getByTestId('group-pay-vnpay')).toBeInTheDocument();
    expect(screen.queryByTestId('group-pay-mock-success')).not.toBeInTheDocument();
  });

  it.each([
    ['deadline passed', { paymentDueAt: new Date(Date.now() - 1000).toISOString() }],
    ['all orders cancelled', { orders: [{ orderId: 1, totalAmount: 130000, status: 'CANCELLED', itemCount: 1 }] }],
  ])('shows expiry and no payment button when %s', async (_name, over) => {
    await show(info(over as Partial<GroupPaymentInfo>));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('hết hạn');
    expect(screen.queryByTestId('group-pay-mock-success')).not.toBeInTheDocument();
  });
});
