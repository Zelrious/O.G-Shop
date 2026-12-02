import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminEmergencyAlertsPage } from './AdminEmergencyAlertsPage';
import { adminAlertsApi } from '../../features/management/adminAlertsApi';
import { notificationApi } from '../../features/notifications/notificationApi';

describe('AdminEmergencyAlertsPage (Real Payment Alerts & Admin Inbox)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads real payment alerts and admin notifications, resolves payment case, and marks notification read', async () => {
    vi.spyOn(adminAlertsApi, 'getOverview').mockResolvedValue({
      openPaymentAlertsCount: 1,
      unreadAdminNotificationsCount: 1,
      paymentAlerts: [
        {
          alertId: 5,
          caseId: 77,
          orderId: 501,
          paymentId: 301,
          caseType: 'MISMATCH_CHARGE',
          alertType: 'MISMATCH_CHARGE',
          severity: 'CRITICAL',
          alertStatus: 'PENDING',
          caseStatus: 'OPEN',
          sourceType: 'IPN_EVENT',
          vnpTransactionNo: 'VNP999888',
          assignedTo: null,
          resolutionNote: null,
          createdAt: '2026-12-01T12:00:00Z',
          resolvedAt: null,
        },
      ],
      adminNotifications: [
        {
          id: 901,
          type: 'UC50_FEE_POLICY_UPDATED',
          title: 'Đã ban hành biểu phí đăng tin mới',
          content: 'Biểu phí LISTING_V2 có hiệu lực từ ngày mai.',
          read: false,
          createdAt: '2026-12-02T02:00:00Z',
          readAt: null,
          destination: 'ADMIN_SYSTEM_FEES',
          productId: null,
          targetUserId: null,
          orderId: null,
        },
      ],
    });
    const resolveSpy = vi.spyOn(adminAlertsApi, 'resolvePaymentCase').mockResolvedValue({
      caseId: 77,
      status: 'RESOLVED',
      resolutionNote: 'Đã đối soát hoàn tất qua cổng VNPay.',
      resolvedAt: '2026-12-02T03:15:00Z',
      message: 'Đã đánh dấu xử lý hoàn tất cảnh báo đối soát thanh toán #77.',
    });
    const readSpy = vi.spyOn(notificationApi, 'read').mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <AdminEmergencyAlertsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Hồ sơ #77 • MISMATCH_CHARGE/i)).toBeInTheDocument();
      expect(screen.getByText('VNP999888')).toBeInTheDocument();
    });

    // Resolve payment alert case
    fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận xử lý xong' }));
    fireEvent.change(screen.getByLabelText(/Biên bản \/ Ghi chú khắc phục/i), {
      target: { value: 'Đã đối soát hoàn tất qua cổng VNPay.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hoàn tất' }));

    await waitFor(() => {
      expect(resolveSpy).toHaveBeenCalledWith(77, 'Đã đối soát hoàn tất qua cổng VNPay.');
      expect(screen.getByText(/xử lý hoàn tất cảnh báo đối soát thanh toán #77/i)).toBeInTheDocument();
    });

    // Switch to Admin Notifications tab & mark read
    fireEvent.click(screen.getByRole('button', { name: /Thông báo của Admin/i }));
    await waitFor(() => {
      expect(screen.getByText('Đã ban hành biểu phí đăng tin mới')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    await waitFor(() => {
      expect(readSpy).toHaveBeenCalledWith(901);
    });
  });
});
