import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AdminFulfillmentIncidentsPage } from './AdminFulfillmentIncidentsPage';
import { fulfillmentAdminApi, ShipmentIncident } from '../../features/fulfillment/fulfillmentAdminApi';

vi.mock('../../features/fulfillment/fulfillmentAdminApi', () => ({
  fulfillmentAdminApi: {
    getIncidents: vi.fn(),
    resolveIncident: vi.fn(),
  },
}));

describe('AdminFulfillmentIncidentsPage', () => {
  const mockIncidents: ShipmentIncident[] = [
    {
      id: 1,
      orderId: 100,
      trackingNumber: 'GHN_TEST_100',
      clientOrderCode: 'OG-CLIENT-100',
      carrier: 'GHN',
      status: 'PENDING',
      rawGhnStatus: 'damage',
      incidentNotes: 'Bưu phẩm bị rách bao bì khi phân loại',
      adminReviewRequired: true,
      reconciliationAttempts: 3,
      createdAt: '2026-10-18T10:00:00Z',
      updatedAt: '2026-10-18T10:30:00Z',
    },
    {
      id: 2,
      orderId: 200,
      trackingNumber: 'GHN_TEST_200',
      clientOrderCode: 'OG-CLIENT-200',
      carrier: 'GHN',
      status: 'IN_TRANSIT',
      rawGhnStatus: 'delivery_fail',
      incidentNotes: 'Khách hàng không nghe máy quá 3 lần',
      adminReviewRequired: true,
      reconciliationAttempts: 1,
      createdAt: '2026-10-18T09:00:00Z',
      updatedAt: '2026-10-18T11:00:00Z',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders incidents queue list and summary cards successfully', async () => {
    (fulfillmentAdminApi.getIncidents as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(mockIncidents);

    render(<AdminFulfillmentIncidentsPage />);

    expect(screen.getByText(/Đang tải danh sách sự cố/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sự cố vận đơn GHN' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Đơn ORD-100.*GHN_TEST_100.*Hư hỏng/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Đơn ORD-200.*GHN_TEST_200.*Giao thất bại/ })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Hư hỏng, mất hàng (1)' })).toBeInTheDocument();
    expect(screen.queryByText(/delivery_fail|IN_TRANSIT/)).not.toBeInTheDocument();
  });

  it('submits DISMISS_AND_RESUME decision', async () => {
    (fulfillmentAdminApi.getIncidents as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(mockIncidents);
    (fulfillmentAdminApi.resolveIncident as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      orderId: 100,
      trackingNumber: 'GHN_TEST_100',
      status: 'PENDING',
      rawGhnStatus: 'damage',
      adminReviewRequired: false,
      incidentNotes: 'DISMISS_AND_RESUME by admin',
      message: 'Đã gỡ cờ sự cố và khôi phục đối soát tự động cho đơn hàng #100',
    });

    render(<AdminFulfillmentIncidentsPage />);

    await waitFor(() => {
      expect(screen.getByRole('article', { name: 'Sự cố đơn ORD-100' })).toBeInTheDocument();
    });
    expect(screen.getByRole('radio', { name: 'Bỏ qua và đối soát lại' })).toBeChecked();

    // Type admin notes
    const textarea = screen.getByPlaceholderText(/Căn cứ xử lý/i);
    fireEvent.change(textarea, { target: { value: 'Đã làm việc với kho GHN' } });

    // Click confirm
    const confirmButton = screen.getByRole('button', { name: /Xác nhận xử lý/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(fulfillmentAdminApi.resolveIncident).toHaveBeenCalledWith(100, {
        action: 'DISMISS_AND_RESUME',
        notes: 'Đã làm việc với kho GHN',
      });
      expect(screen.getByText('Đã xử lý sự cố đơn ORD-100: Bỏ qua và đối soát lại.')).toBeInTheDocument();
    });
  });

  it('asks for confirmation before marking an order delivered', async () => {
    (fulfillmentAdminApi.getIncidents as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(mockIncidents);
    (fulfillmentAdminApi.resolveIncident as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      orderId: 200,
      trackingNumber: 'GHN_TEST_200',
      status: 'DELIVERED',
      rawGhnStatus: 'delivered',
      adminReviewRequired: false,
      incidentNotes: 'MARK_DELIVERED',
      message: 'Đã xác nhận giao hàng thành công (DELIVERED) cho đơn hàng #200',
    });

    render(<AdminFulfillmentIncidentsPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Đơn ORD-200/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Đơn ORD-200/ }));

    // Select MARK_DELIVERED radio
    const radioDelivered = screen.getByDisplayValue('MARK_DELIVERED');
    fireEvent.click(radioDelivered);

    const confirmButton = screen.getByRole('button', { name: /Xác nhận xử lý/i });
    fireEvent.click(confirmButton);
    expect(fulfillmentAdminApi.resolveIncident).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));

    await waitFor(() => {
      expect(fulfillmentAdminApi.resolveIncident).toHaveBeenCalledWith(200, {
        action: 'MARK_DELIVERED',
        notes: '',
      });
    });
  });

  it('blocks outcomes the shipment status no longer allows', async () => {
    vi.mocked(fulfillmentAdminApi.getIncidents).mockResolvedValue([{ ...mockIncidents[0], status: 'DELIVERED' }]);
    render(<AdminFulfillmentIncidentsPage />);

    expect(await screen.findByRole('radio', { name: 'Xác nhận đã hoàn về người bán' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Đánh dấu thất bại' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Xác nhận đã giao' })).toBeEnabled();
  });
});
