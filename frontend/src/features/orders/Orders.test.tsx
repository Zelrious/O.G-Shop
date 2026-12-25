import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { BuyerOrdersView } from './components/BuyerOrdersView';
import { SellerOrdersView } from './components/SellerOrdersView';
import { BuyerOrderDetailView } from './components/BuyerOrderDetailView';
import { SellerOrderDetailView } from './components/SellerOrderDetailView';
import { ordersApi } from './ordersApi';
import { OrderDetail } from './types';

vi.mock('./ordersApi', () => ({
  ordersApi: {
    getBuyerOrders: vi.fn(),
    getBuyerOrderDetail: vi.fn(),
    cancelBuyerOrder: vi.fn(),
    getSellerOrders: vi.fn(),
    getSellerOrderDetail: vi.fn(),
    confirmSellerOrder: vi.fn(),
    rejectSellerOrder: vi.fn(),
    reopenReturnedStock: vi.fn(),
    createShipment: vi.fn(),
    printWaybill: vi.fn(),
    getTracking: vi.fn(),
  },
}));


const mockOrder1 = {
  orderId: 201,
  checkoutGroupId: 'group-1',
  productId: 50,
  productTitle: 'Đồng hồ Seiko Vintage 1970',
  productThumbnail: null,
  unitPrice: 2500000,
  quantity: 1,
  totalAmount: 2530000,
  currency: 'VND',
  status: 'PAID_HELD',
  paymentStatus: 'HELD',
  partnerId: 88,
  partnerName: 'Lê Văn Bán',
  createdAt: new Date().toISOString(),
  paymentDueAt: new Date().toISOString(),
  completedAt: null,
  cancelledAt: null,
};

const mockOrder2 = {
  ...mockOrder1,
  orderId: 202,
  productTitle: 'Máy ảnh Film Canon AE-1',
};

describe('BuyerOrdersView Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders order list with status tabs and pagination metadata', async () => {
    vi.mocked(ordersApi.getBuyerOrders).mockResolvedValue({
      content: [mockOrder1],
      totalElements: 15,
      totalPages: 2,
      size: 10,
      number: 0,
    });

    render(
      <MemoryRouter>
        <BuyerOrdersView />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Đơn mua' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });

    expect(screen.getByText(/Trang/i)).toHaveTextContent('Trang 1 / 2 (Tổng 15 đơn hàng)');
    const prevBtn = screen.getByRole('button', { name: 'Trước' });
    const nextBtn = screen.getByRole('button', { name: 'Sau' });

    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
  });

  it('navigates to next page on click Sau and disables Sau on last page', async () => {
    vi.mocked(ordersApi.getBuyerOrders)
      .mockResolvedValueOnce({
        content: [mockOrder1],
        totalElements: 12,
        totalPages: 2,
        size: 10,
        number: 0,
      })
      .mockResolvedValueOnce({
        content: [mockOrder2],
        totalElements: 12,
        totalPages: 2,
        size: 10,
        number: 1,
      });

    render(
      <MemoryRouter>
        <BuyerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });

    const nextBtn = screen.getByRole('button', { name: 'Sau' });
    fireEvent.click(nextBtn);

    await waitFor(() => {
      expect(ordersApi.getBuyerOrders).toHaveBeenCalledWith('ALL', 1, 10);
      expect(screen.getByText('Máy ảnh Film Canon AE-1')).toBeInTheDocument();
    });

    expect(screen.getByText(/Trang/i)).toHaveTextContent('Trang 2 / 2 (Tổng 12 đơn hàng)');
    expect(screen.getByRole('button', { name: 'Trước' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Sau' })).toBeDisabled();
  });

  it('switches status tab, resets page to 0, and requests new status', async () => {
    vi.mocked(ordersApi.getBuyerOrders).mockResolvedValue({
      content: [mockOrder1],
      totalElements: 5,
      totalPages: 1,
      size: 10,
      number: 0,
    });

    render(
      <MemoryRouter>
        <BuyerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });

    const pendingTab = screen.getByRole('button', { name: 'Chờ thanh toán' });
    fireEvent.click(pendingTab);

    await waitFor(() => {
      expect(ordersApi.getBuyerOrders).toHaveBeenCalledWith('PAYMENT_PENDING', 0, 10);
    });
  });

  it('switches to Đang giao and Trả hàng tabs and requests SHIPPED and REFUNDED statuses', async () => {
    vi.mocked(ordersApi.getBuyerOrders).mockResolvedValue({
      content: [mockOrder1],
      totalElements: 1,
      totalPages: 1,
      size: 10,
      number: 0,
    });

    render(
      <MemoryRouter>
        <BuyerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });

    const shippingTab = screen.getByRole('button', { name: 'Đang giao' });
    fireEvent.click(shippingTab);
    await waitFor(() => {
      expect(ordersApi.getBuyerOrders).toHaveBeenCalledWith('SHIPPED', 0, 10);
    });

    const refundTab = screen.getByRole('button', { name: 'Trả hàng' });
    fireEvent.click(refundTab);
    await waitFor(() => {
      expect(ordersApi.getBuyerOrders).toHaveBeenCalledWith('REFUNDED', 0, 10);
    });
  });

  it('displays empty state and suppresses pagination when totalPages is 0', async () => {
    vi.mocked(ordersApi.getBuyerOrders).mockResolvedValue({
      content: [],
      totalElements: 0,
      totalPages: 0,
      size: 10,
      number: 0,
    });

    render(
      <MemoryRouter>
        <BuyerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Chưa có đơn hàng nào')).toBeInTheDocument();
    });

    expect(screen.queryByText(/Trang 1 \/ 0/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Trước' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sau' })).toBeNull();
  });

  it('shows error message with Thử lại button and retries successfully', async () => {
    vi.mocked(ordersApi.getBuyerOrders)
      .mockRejectedValueOnce(new Error('Mạng không ổn định'))
      .mockResolvedValueOnce({
        content: [mockOrder1],
        totalElements: 1,
        totalPages: 1,
        size: 10,
        number: 0,
      });

    render(
      <MemoryRouter>
        <BuyerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Mạng không ổn định')).toBeInTheDocument();
    });

    const retryBtn = screen.getByRole('button', { name: 'Thử lại' });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });
  });
});

describe('SellerOrdersView Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders seller orders and supports pagination navigation', async () => {
    vi.mocked(ordersApi.getSellerOrders)
      .mockResolvedValueOnce({
        content: [mockOrder1],
        totalElements: 15,
        totalPages: 2,
        size: 10,
        number: 0,
      })
      .mockResolvedValueOnce({
        content: [mockOrder2],
        totalElements: 15,
        totalPages: 2,
        size: 10,
        number: 1,
      });

    render(
      <MemoryRouter>
        <SellerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });

    expect(screen.getByText(/Trang/i)).toHaveTextContent('Trang 1 / 2 (Tổng 15 đơn bán)');
    const nextBtn = screen.getByRole('button', { name: 'Sau' });
    fireEvent.click(nextBtn);

    await waitFor(() => {
      expect(ordersApi.getSellerOrders).toHaveBeenCalledWith('PAID_HELD', 1, 10);
      expect(screen.getByText('Máy ảnh Film Canon AE-1')).toBeInTheDocument();
    });
  });

  it('confirms order through the in-app dialog, shows the result on the page and reloads (TASK-0137)', async () => {
    const nativeConfirm = vi.spyOn(window, 'confirm');
    const nativeAlert = vi.spyOn(window, 'alert').mockImplementation(() => {});

    vi.mocked(ordersApi.getSellerOrders).mockResolvedValue({
      content: [mockOrder1],
      totalElements: 1,
      totalPages: 1,
      size: 10,
      number: 0,
    });
    vi.mocked(ordersApi.confirmSellerOrder).mockResolvedValue({
      orderId: 201,
      status: 'SELLER_CONFIRMED',
      message: 'Xác nhận đơn thành công',
    });

    render(
      <MemoryRouter>
        <SellerOrdersView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Đồng hồ Seiko Vintage 1970')).toBeInTheDocument();
    });

    const confirmBtn = screen.getByRole('button', { name: /Xác nhận đơn hàng/i });
    fireEvent.click(confirmBtn);

    // Nothing is sent until the Seller confirms inside the dialog.
    const dialog = await screen.findByRole('dialog');
    expect(ordersApi.confirmSellerOrder).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận đơn hàng' }));

    await waitFor(() => {
      expect(ordersApi.confirmSellerOrder).toHaveBeenCalledWith(201);
      // Reloaded
      expect(ordersApi.getSellerOrders).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('Xác nhận đơn thành công')).toBeInTheDocument();
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(nativeAlert).not.toHaveBeenCalled();
  });

  it('cancelling the dialog does not confirm the order (TASK-0137)', async () => {
    vi.mocked(ordersApi.getSellerOrders).mockResolvedValue({
      content: [mockOrder1], totalElements: 1, totalPages: 1, size: 10, number: 0,
    });

    render(
      <MemoryRouter>
        <SellerOrdersView />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('button', { name: /Xác nhận đơn hàng/i }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Để sau' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(ordersApi.confirmSellerOrder).not.toHaveBeenCalled();
  });
});

const mockDetail: OrderDetail = {
  orderId: 201,
  checkoutGroupId: 'group-1',
  status: 'SELLER_CONFIRMED',
  buyerId: 10,
  buyerName: 'Trần Người Mua',
  sellerId: 88,
  sellerName: 'Lê Văn Bán',
  productId: 50,
  productTitle: 'Đồng hồ Seiko Vintage 1970',
  productThumbnail: null,
  unitPrice: 2500000,
  quantity: 1,
  shippingRecipientName: 'Trần Người Mua',
  shippingPhoneNumber: '0901234567',
  fullShippingAddress: 'Số 123 Đường Nguyễn Trãi, Phường Bến Thành, Quận 1, TP Hồ Chí Minh',
  subtotal: 2500000,
  shippingFee: 30000,
  buyerSystemFee: 0,
  sellerSystemFee: 50000,
  sellerProceeds: 2450000,
  voucherDiscountAmount: 0,
  shippingDiscountAmount: 0,
  appliedVoucherCode: null,
  totalAmount: 2530000,
  currency: 'VND',
  paymentId: 1,
  paymentMethod: 'ESCROW_MOCK',
  paymentStatus: 'HELD',
  transactionCode: 'ESCROW-999',
  paidAt: new Date().toISOString(),
  heldAt: new Date().toISOString(),
  paymentDueAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  completedAt: null,
  cancelledAt: null,
  cancellationReason: null,
};

describe('SellerOrderDetailView Component with GHN', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders create shipment button when order is confirmed and has no tracking', async () => {
    vi.mocked(ordersApi.getSellerOrderDetail).mockResolvedValue(mockDetail);
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Đóng gói và gửi thôi' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Tạo vận đơn GHN/i })).toBeInTheDocument();
    });
    // TASK-0137: the header shows a readable status, never the raw code.
    expect(screen.getByText('Người bán đang chuẩn bị')).toBeInTheDocument();
    expect(screen.queryByText('SELLER_CONFIRMED')).not.toBeInTheDocument();
  });

  it('confirms a paid order through the dialog and shows a failure on the page (TASK-0137)', async () => {
    const nativeConfirm = vi.spyOn(window, 'confirm');
    const nativeAlert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.mocked(ordersApi.getSellerOrderDetail).mockResolvedValue({ ...mockDetail, status: 'PAID_HELD' });
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });
    vi.mocked(ordersApi.confirmSellerOrder).mockRejectedValue(new Error('Đơn đã được xử lý ở thiết bị khác.'));

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận đơn' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận đơn hàng' }));

    expect(await screen.findByText('Đơn đã được xử lý ở thiết bị khác.')).toBeInTheDocument();
    expect(ordersApi.confirmSellerOrder).toHaveBeenCalledWith(201);
    expect(screen.getByText('Đã ký quỹ')).toBeInTheDocument();
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(nativeAlert).not.toHaveBeenCalled();
  });

  it('rejects a paid order with a required reason and shows the refund result (TASK-0153)', async () => {
    vi.mocked(ordersApi.getSellerOrderDetail).mockResolvedValue({
      ...mockDetail,
      status: 'PAID_HELD',
      sellerAcceptDueAt: '2026-12-11T10:00:00Z',
    });
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });
    vi.mocked(ordersApi.rejectSellerOrder).mockResolvedValue({
      orderId: 201,
      status: 'CANCELLED',
      message: 'Đã từ chối nhận đơn. Đã hoàn 2.530.000 đ cho Người mua.',
    });

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('seller-accept-due')).toHaveTextContent(/Xác nhận trước .* tiền về lại người mua/);
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối nhận đơn' }));
    const dialog = await screen.findByRole('dialog');

    // Empty reason is refused on the page without calling the API.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Từ chối nhận đơn' }));
    expect(await screen.findByText('Vui lòng nhập lý do từ chối nhận đơn.')).toBeInTheDocument();
    expect(ordersApi.rejectSellerOrder).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText('Lý do từ chối'), { target: { value: 'Hàng bị hỏng khi kiểm tra' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Từ chối nhận đơn' }));

    expect(await screen.findByText('Đã từ chối nhận đơn. Đã hoàn 2.530.000 đ cho Người mua.')).toBeInTheDocument();
    expect(ordersApi.rejectSellerOrder).toHaveBeenCalledWith(201, 'Hàng bị hỏng khi kiểm tra');
  });

  it('cancels an accepted order before pickup with a required reason (TASK-0157)', async () => {
    vi.mocked(ordersApi.getSellerOrderDetail).mockResolvedValue(mockDetail);
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });
    vi.mocked(ordersApi.rejectSellerOrder).mockResolvedValue({
      orderId: 201,
      status: 'CANCELLED',
      message: 'Đơn hàng đã được hủy. Sản phẩm đã được mở bán lại.',
    });

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByTestId('seller-cancel-accepted'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(/Hủy đơn #201\?/);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy đơn' }));
    expect(await screen.findByText('Vui lòng nhập lý do hủy đơn.')).toBeInTheDocument();
    expect(ordersApi.rejectSellerOrder).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText('Lý do hủy'), { target: { value: 'Hàng bị vỡ khi đóng gói' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy đơn' }));

    expect(await screen.findByText('Đơn hàng đã được hủy. Sản phẩm đã được mở bán lại.')).toBeInTheDocument();
    expect(ordersApi.rejectSellerOrder).toHaveBeenCalledWith(201, 'Hàng bị vỡ khi đóng gói');
  });

  it('reopens returned stock after the seller inspects it (TASK-0157)', async () => {
    vi.mocked(ordersApi.getSellerOrderDetail)
      .mockResolvedValueOnce({ ...mockDetail, status: 'CANCELLED', stockAwaitingInspection: true })
      .mockResolvedValue({ ...mockDetail, status: 'CANCELLED', stockAwaitingInspection: false });
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });
    vi.mocked(ordersApi.reopenReturnedStock).mockResolvedValue({
      orderId: 201,
      status: 'CANCELLED',
      message: 'Đã mở bán lại sản phẩm.',
    });

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('stock-awaiting-inspection')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đã kiểm tra, mở bán lại' }));

    expect(await screen.findByText('Đã mở bán lại sản phẩm.')).toBeInTheDocument();
    expect(ordersApi.reopenReturnedStock).toHaveBeenCalledWith(201);
    await waitFor(() => expect(screen.queryByTestId('stock-awaiting-inspection')).not.toBeInTheDocument());
  });

  it('opens modal and submits shipment creation successfully', async () => {
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.mocked(ordersApi.getSellerOrderDetail).mockResolvedValue(mockDetail);
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });
    vi.mocked(ordersApi.createShipment).mockResolvedValue({
      orderId: 201,
      trackingNumber: 'GHN-TEST-12345',
      clientOrderCode: 'OG-ORD-201',
      carrier: 'GHN',
      status: 'PENDING',
      shippingFee: 32000,
      createdAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Tạo vận đơn GHN/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Tạo vận đơn GHN/i }));

    expect(screen.getByText('Khối lượng cả kiện (gram)')).toBeInTheDocument();


    const submitBtn = screen.getByRole('button', { name: 'Xác nhận tạo vận đơn' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(ordersApi.createShipment).toHaveBeenCalledWith(201, expect.objectContaining({
        weight: 500,
        length: 20,
        width: 15,
        height: 10,
      }));
    });
  });

  it('displays tracking card and triggers waybill printing when tracking exists', async () => {
    vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.mocked(ordersApi.getSellerOrderDetail).mockResolvedValue(mockDetail);
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'READY_TO_PICK',
      rawGhnStatus: 'ready_to_pick',
      trackingNumber: 'GHN-TEST-99999',
      shippingFee: 35000,
      expectedDeliveryAt: new Date().toISOString(),
    });
    vi.mocked(ordersApi.printWaybill).mockResolvedValue({
      orderId: 201,
      trackingNumber: 'GHN-TEST-99999',
      printUrl: 'https://dev-online-gateway.ghn.vn/a5/index.html?token=test-token',
    });

    render(
      <MemoryRouter>
        <SellerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('GHN-TEST-99999')).toBeInTheDocument();
      expect(screen.getByText('Chờ lấy hàng')).toBeInTheDocument();
    });

    const printBtn = screen.getByRole('button', { name: 'In phiếu giao hàng' });
    fireEvent.click(printBtn);

    await waitFor(() => {
      expect(ordersApi.printWaybill).toHaveBeenCalledWith(201);
      expect(window.open).toHaveBeenCalledWith('https://dev-online-gateway.ghn.vn/a5/index.html?token=test-token', '_blank');
    });
  });
});

describe('BuyerOrderDetailView Component with GHN Tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders GHN tracking details when tracking is present', async () => {
    vi.mocked(ordersApi.getBuyerOrderDetail).mockResolvedValue(mockDetail);
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'Giao Hàng Nhanh',
      status: 'DELIVERING',
      rawGhnStatus: 'delivering',
      trackingNumber: 'GHN-BUYER-777',
      shippingFee: 30000,
      expectedDeliveryAt: new Date().toISOString(),
      fromAddress: 'Kho Hà Nội',
      toAddress: 'Số 123 Đường Nguyễn Trãi, Quận 1, TP Hồ Chí Minh',
    });

    render(
      <MemoryRouter>
        <BuyerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('GHN-BUYER-777')).toBeInTheDocument();
      expect(screen.getByText('Đang giao hàng')).toBeInTheDocument();
      expect(screen.getByText(/Số 123 Đường Nguyễn Trãi/)).toBeInTheDocument();
    });
  });

  it('lets the buyer cancel an accepted order that has not been picked up (TASK-0157)', async () => {
    vi.mocked(ordersApi.getBuyerOrderDetail).mockResolvedValue(mockDetail);
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'CHƯA_TẠO_VẬN_ĐƠN',
      trackingNumber: null,
    });
    vi.mocked(ordersApi.cancelBuyerOrder).mockResolvedValue({ orderId: 201, status: 'CANCELLED', message: 'Đơn hàng đã được hủy.' });

    render(
      <MemoryRouter>
        <BuyerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByTestId('buyer-cancel-paid'));
    expect(await screen.findByText(/Người bán đã nhận đơn nhưng chưa giao/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy đơn' }));

    await waitFor(() => expect(ordersApi.cancelBuyerOrder).toHaveBeenCalledWith(201, 'Tôi đổi ý, không muốn mua nữa'));
  });

  it('hides the cancel button once the goods are with the carrier (TASK-0157)', async () => {
    vi.mocked(ordersApi.getBuyerOrderDetail).mockResolvedValue({ ...mockDetail, status: 'SHIPPED' });
    vi.mocked(ordersApi.getTracking).mockResolvedValue({
      orderId: 201,
      carrier: 'GHN',
      status: 'DELIVERING',
      trackingNumber: 'GHN-1',
    });

    render(
      <MemoryRouter>
        <BuyerOrderDetailView orderId={201} />
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Hàng đang trên đường' })).toBeInTheDocument();
    expect(screen.queryByTestId('buyer-cancel-paid')).not.toBeInTheDocument();
  });
});

