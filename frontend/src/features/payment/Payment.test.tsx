import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PaymentView } from './components/PaymentView';
import { paymentApi } from './paymentApi';

vi.mock('./paymentApi', () => ({
  paymentApi: {
    getPaymentInfo: vi.fn(),
    processMockPayment: vi.fn(),
  },
}));

describe('PaymentView Component', () => {
  it('renders payment countdown and VietQR mock details correctly', async () => {
    vi.mocked(paymentApi.getPaymentInfo).mockResolvedValue({
      orderId: 101,
      paymentId: null,
      productTitle: 'Máy ảnh cơ Canon QL17 GIII',
      productThumbnail: null,
      totalAmount: 530000,
      currency: 'VND',
      orderStatus: 'PAYMENT_PENDING',
      paymentStatus: 'CHUA_KHOI_TAO',
      paymentMethod: 'BANK_TRANSFER_MOCK',
      transactionCode: null,
      paymentDueAt: new Date(Date.now() + 900000).toISOString(),
      remainingSeconds: 900,
      qrCodeMockUrl: 'https://img.vietqr.io/mock.png',
      bankName: 'Ngân hàng Quân Đội (MB Bank)',
      accountNumber: '0388654321',
      accountName: 'CONG TY CP OLD BUT GOLD',
      transferContent: 'OGSHOP 101',
    });

    render(
      <MemoryRouter>
        <PaymentView orderId={101} />
      </MemoryRouter>
    );

    expect(screen.getByText(/Đang tải cổng thanh toán Ký quỹ/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Cổng Thanh toán Ký quỹ Escrow/i)).toBeInTheDocument();
    });

    expect(screen.getByText('Máy ảnh cơ Canon QL17 GIII')).toBeInTheDocument();
    expect(screen.getByText(/0388654321/i)).toBeInTheDocument();
    expect(screen.getByText(/OGSHOP 101/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xác nhận đã thanh toán.*Mock/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Cổng VNPAY/i })).toBeInTheDocument();
  });

  it('lists the coin discount and the shop name on the bill (TASK-0137)', async () => {
    vi.mocked(paymentApi.getPaymentInfo).mockResolvedValue({
      orderId: 1272,
      paymentId: null,
      productTitle: 'Áo khoác denim',
      productThumbnail: null,
      totalAmount: 953900,
      currency: 'VND',
      orderStatus: 'PAYMENT_PENDING',
      paymentStatus: 'CHUA_KHOI_TAO',
      paymentMethod: 'BANK_TRANSFER_MOCK',
      transactionCode: null,
      paymentDueAt: new Date(Date.now() + 900000).toISOString(),
      remainingSeconds: 900,
      qrCodeMockUrl: 'https://img.vietqr.io/mock.png',
      bankName: 'Ngân hàng Quân Đội (MB Bank)',
      accountNumber: '0388654321',
      accountName: 'CONG TY CP OLD BUT GOLD',
      transferContent: 'OGSHOP 1272',
      subtotal: 1150000,
      shippingFee: 53900,
      voucherDiscount: 0,
      shippingDiscount: 0,
      pointsDiscount: 250000,
      sellerId: 455,
      sellerName: 'Cửa hàng Đồ Xưa',
    });

    render(
      <MemoryRouter>
        <PaymentView orderId={1272} />
      </MemoryRouter>
    );

    const coinLabel = await screen.findByText('Giảm từ O.G Xu:');
    expect(coinLabel.parentElement).toHaveTextContent(/-\s*250\.000/);
    expect(screen.getByText('Cửa hàng Đồ Xưa')).toBeInTheDocument();
    expect(screen.queryByText(/Người bán #455/)).not.toBeInTheDocument();
    expect(screen.queryByText('Giảm phí vận chuyển:')).not.toBeInTheDocument();
  });
});
