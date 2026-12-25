import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { calculateAdjustedCoinsAfterVoucher } from '../checkout/checkoutApi';
import { Uc83BuyerOrderPanel } from './Uc83BuyerOrderPanel';
import { Uc83SellerReturnPanel } from './Uc83SellerReturnPanel';
import { Uc83SettlementConfirmPanel } from './Uc83SettlementConfirmPanel';
import { ordersApi } from '../orders/ordersApi';
import { returnCaseApi } from './returnCaseApi';

vi.mock('../orders/ordersApi', () => ({
  ordersApi: {
    confirmReceived: vi.fn(),
    earlyCompleteOrder: vi.fn(),
  },
}));

vi.mock('./returnCaseApi', () => ({
  returnCaseApi: {
    getActiveReturnCase: vi.fn(),
    getLatestReturnCase: vi.fn(), submitShipment: vi.fn(),
    uploadEvidence: vi.fn(),
    withdrawReturnRequest: vi.fn(),
    supplementBuyerEvidenceRound1: vi.fn(),
    confirmDirectHandover: vi.fn(),
    sellerRespondRound1: vi.fn(),
    sellerAgreeRefundRound2: vi.fn(),
    sellerSubmitDamageExemption: vi.fn(),
    listOrderSettlements: vi.fn(),
    confirmSettlementOperation: vi.fn(),
  },
}));

describe('UC83 Frontend Integration (V58 Coins, UC27, UC62 7a, Seller R2, Admin Settlement Confirm)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['CARRIER','SELF_DELIVERY'])('đăng ký hàng trả từ đơn đang tranh chấp (%s)', async method => {
    vi.mocked(returnCaseApi.getLatestReturnCase).mockResolvedValue({caseId:501,orderId:101,state:'RETURN_APPROVED'});
    vi.mocked(returnCaseApi.submitShipment).mockResolvedValue({caseId:501,orderId:101,state:'RETURNING',returnShipment:{deliveryMethod:method}});
    render(<Uc83BuyerOrderPanel orderId={101} orderStatus="DISPUTED" onUpdated={vi.fn()} />);
    fireEvent.click(await screen.findByRole('combobox',{name:/Phương thức trả hàng/}));
    fireEvent.click(screen.getByRole('option',{name:method==='CARRIER'?'Qua đơn vị vận chuyển':'Tôi tự mang tới'}));
    if (method === 'CARRIER') fireEvent.change(screen.getByLabelText('Mã vận đơn'),{target:{value:'TRK-001'}});
    fireEvent.click(screen.getByRole('button',{name:'Đăng ký gửi hàng trả'}));
    await waitFor(() => expect(returnCaseApi.submitShipment).toHaveBeenCalledWith(501,method,method==='CARRIER'?'GHN':null,
      method==='CARRIER'?'TRK-001':null,expect.any(String)));
    await screen.findByText('Đã đăng ký gửi hàng trả.');
    expect(screen.queryByText('Đăng ký gửi hàng trả')).toBeNull();
  });
  it('V58 coins helper: directly offsets CARRIER shipping and auto-clamps excess coins when voucher is applied', () => {
    const directShip = calculateAdjustedCoinsAfterVoucher({
      subtotal: 100000,
      shippingFee: 30000,
      goodsVoucherDiscount: 0,
      shippingVoucherDiscount: 0,
      coinsRequested: 130000,
      coinBalance: 200000,
    });
    expect(directShip.adjustedCoins).toBe(130000);
    expect(directShip.wasAdjusted).toBe(false);
    expect(directShip.coinsOnGoods).toBe(100000);
    expect(directShip.coinsOnShipping).toBe(30000);
    expect(directShip.expectedTotal).toBe(0);
    expect(directShip.isZeroAmount).toBe(true);

    const voucherPriority = calculateAdjustedCoinsAfterVoucher({
      subtotal: 100000,
      shippingFee: 30000,
      goodsVoucherDiscount: 0,
      shippingVoucherDiscount: 30000,
      coinsRequested: 130000,
      coinBalance: 200000,
    });
    expect(voucherPriority.adjustedCoins).toBe(100000);
    expect(voucherPriority.wasAdjusted).toBe(true);
    expect(voucherPriority.coinsOnGoods).toBe(100000);
    expect(voucherPriority.coinsOnShipping).toBe(0);
    expect(voucherPriority.expectedTotal).toBe(0);
    expect(voucherPriority.isZeroAmount).toBe(true);
  });

  it('UC27 + UC62 7a Buyer panel: sends videoOption on confirmReceived and supplements Round 1 evidence', async () => {
    vi.mocked(returnCaseApi.getActiveReturnCase).mockResolvedValue({
      caseId: 501,
      orderId: 101,
      state: 'REVIEWING',
    });
    vi.mocked(ordersApi.confirmReceived).mockResolvedValue({
      orderId: 101,
      status: 'DELIVERED',
      message: 'Xác nhận đã nhận hàng thành công.',
    });
    vi.mocked(returnCaseApi.supplementBuyerEvidenceRound1).mockResolvedValue({
      caseId: 501,
      orderId: 101,
      state: 'REVIEWING',
    });

    const onUpdated = vi.fn();
    render(<Uc83BuyerOrderPanel orderId={101} orderStatus="DELIVERED" onUpdated={onUpdated} />);

    fireEvent.click(screen.getByLabelText(/Tôi không quay video/i));
    fireEvent.click(screen.getByRole('button', { name: 'Đã nhận, còn kiểm tra' }));
    await waitFor(() => {
      expect(ordersApi.confirmReceived).toHaveBeenCalledWith(101, 'SKIPPED_AFTER_WARNING');
    });

    await waitFor(() => {
      expect(screen.getByTestId('uc83-buyer-active-case')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Thêm bằng chứng' }));
    vi.mocked(returnCaseApi.uploadEvidence).mockResolvedValue({ mediaType: 'IMAGE', objectKey: 'evidence/extra-photo.jpg', fileSizeBytes: 53, contentDigest: 'd'.repeat(64) });
    fireEvent.change(screen.getByLabelText(/Chọn tệp/), { target: { files: [new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })] } });
    await screen.findByRole('link', { name: /Xem trước/ });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi bằng chứng' }));

    await waitFor(() => {
      expect(returnCaseApi.supplementBuyerEvidenceRound1).toHaveBeenCalledWith(
        101,
        expect.objectContaining({
          evidenceList: expect.arrayContaining([
            expect.objectContaining({ mediaType: 'IMAGE', objectKey: 'evidence/extra-photo.jpg' }),
          ]),
        }),
      );
    });
  });

  it('Đã nhận và ưng ý: hỏi lại rồi mới hoàn tất đơn bằng API của đơn UC83', async () => {
    vi.mocked(returnCaseApi.getActiveReturnCase).mockResolvedValue(null);
    vi.mocked(ordersApi.earlyCompleteOrder).mockResolvedValue({ orderId: 101, status: 'COMPLETED', message: 'Đơn đã hoàn tất.' });
    const onUpdated = vi.fn();
    render(<Uc83BuyerOrderPanel orderId={101} orderStatus="DELIVERED" onUpdated={onUpdated} />);

    fireEvent.click(screen.getByRole('button', { name: 'Đã nhận và ưng ý' }));
    const dialog = await screen.findByRole('dialog');
    expect(ordersApi.earlyCompleteOrder).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đã nhận và ưng ý' }));
    await waitFor(() => expect(ordersApi.earlyCompleteOrder).toHaveBeenCalledWith(101, true));
    expect(onUpdated).toHaveBeenCalled();
  });

  it('UC83 Seller panel: agrees refund in Round 2 (POST_RETURN)', async () => {
    vi.mocked(returnCaseApi.getActiveReturnCase).mockResolvedValue({
      caseId: 601,
      orderId: 202,
      state: 'POST_RETURN',
    });
    vi.mocked(returnCaseApi.sellerAgreeRefundRound2).mockResolvedValue({
      caseId: 601,
      orderId: 202,
      state: 'CLOSED',
    });

    const onUpdated = vi.fn();
    render(<Uc83SellerReturnPanel orderId={202} orderStatus="DELIVERED" onUpdated={onUpdated} />);

    await waitFor(() => {
      expect(screen.getByTestId('uc83-seller-return-panel')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Hàng đúng, đồng ý hoàn tiền/i }));
    // Hoàn tiền không hoàn tác được nên phải hỏi lại trước khi gửi
    expect(returnCaseApi.sellerAgreeRefundRound2).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Đồng ý hoàn tiền' }));

    await waitFor(() => {
      expect(returnCaseApi.sellerAgreeRefundRound2).toHaveBeenCalledWith(202);
    });
  });

  it('UC83 KTV/Admin Settlement Confirm panel: lists REQUESTED operation and confirms refund + coins', async () => {
    vi.mocked(returnCaseApi.listOrderSettlements).mockResolvedValue([
      {
        operationId: '11111111-1111-1111-1111-111111111111',
        orderId: 303,
        componentId: '22222222-2222-2222-2222-222222222222',
        operationType: 'REFUND_BUYER',
        amount: 100000,
        state: 'REQUESTED',
      },
    ]);
    vi.mocked(returnCaseApi.confirmSettlementOperation).mockResolvedValue({
      operationId: '11111111-1111-1111-1111-111111111111',
      state: 'CONFIRMED',
      coinsCredited: 30000,
      message: 'Confirmed',
    });

    render(<Uc83SettlementConfirmPanel orderId={303} />);
    fireEvent.click(screen.getByRole('button', { name: /Kiểm tra lệnh hoàn tiền/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Xác nhận hoàn tiền/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận hoàn tiền/i }));

    await waitFor(() => {
      expect(returnCaseApi.confirmSettlementOperation).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111');
      expect(screen.getByText(/30\.000 xu/i)).toBeTruthy();
    });
  });

  it('UC28 inspection UX: shows guide, risk warning when skipping video, persisted badge, and non-returnable notice', async () => {
    vi.mocked(returnCaseApi.getActiveReturnCase).mockResolvedValue(null);

    render(
      <Uc83BuyerOrderPanel
        orderId={404}
        orderStatus="DELIVERED"
        onUpdated={vi.fn()}
        receivedAt="2026-12-02T12:00:00Z"
        inspectionVideoOption="VIDEO_RECORDED"
        returnAllowed={false}
      />,
    );

    expect(screen.getByTestId('uc28-inspection-guide')).toBeTruthy();
    expect(screen.getByText(/không tự tải video lên hệ thống/i)).toBeTruthy();
    expect(screen.getByTestId('uc28-non-returnable-note')).toBeTruthy();
    expect(screen.getByTestId('uc28-recorded-status')).toHaveTextContent('Đã ghi nhận nhận hàng cho đơn #404');
    expect(screen.queryByTestId('uc28-skip-warning')).toBeNull();

    // Selecting SKIPPED_AFTER_WARNING displays explicit UC28 risk warning
    fireEvent.click(screen.getByLabelText(/Tôi không quay video/i));
    expect(screen.getByTestId('uc28-skip-warning')).toBeTruthy();
    expect(screen.getByTestId('uc28-skip-warning')).toHaveTextContent(/Thiếu video mở kiện.*có thể bị từ chối/);
  });
});
