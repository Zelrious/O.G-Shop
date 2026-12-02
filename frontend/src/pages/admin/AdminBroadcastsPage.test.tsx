import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminBroadcastsPage } from './AdminBroadcastsPage';
import { adminBroadcastApi } from '../../features/management/adminBroadcastApi';

describe('AdminBroadcastsPage (UC57 & UC58 Real API)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads real dispatches, previews recipient count, and sends broadcast with confirmation step', async () => {
    vi.spyOn(adminBroadcastApi, 'list').mockResolvedValue({
      items: [
        {
          dispatchId: '11111111-1111-1111-1111-111111111111',
          senderId: 1,
          senderName: 'Admin Tổng Quản',
          title: 'Thông báo lịch bảo trì',
          content: 'Bảo trì lúc 02:00 sáng',
          targetAudience: 'ALL_USERS',
          priority: 'HIGH',
          destination: null,
          recipientCount: 42,
          readCount: 15,
          createdAt: '2026-12-01T10:00:00Z',
          commandKey: 'CMD-1',
        },
      ],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
    });
    const previewSpy = vi.spyOn(adminBroadcastApi, 'preview').mockResolvedValue({
      targetAudience: 'ALL_USERS',
      recipientCount: 48,
    });
    const sendSpy = vi.spyOn(adminBroadcastApi, 'send').mockResolvedValue({
      dispatchId: '22222222-2222-2222-2222-222222222222',
      title: 'Cập nhật quy định mới',
      targetAudience: 'ALL_USERS',
      priority: 'HIGH',
      recipientCount: 48,
      createdAt: '2026-12-02T03:00:00Z',
      idempotentReplay: false,
      message: 'Đã phát thông báo "Cập nhật quy định mới" thành công tới 48 người nhận.',
    });

    render(
      <MemoryRouter>
        <AdminBroadcastsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Thông báo lịch bảo trì')).toBeInTheDocument();
      expect(screen.getByText('42')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Soạn thông báo mới/i }));
    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledWith('ALL_USERS');
      expect(screen.getByText(/48 tài khoản đang hoạt động/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Tiêu đề thông báo/i), { target: { value: 'Cập nhật quy định mới' } });
    fireEvent.change(screen.getByLabelText(/Nội dung thông báo/i), { target: { value: 'Áp dụng từ tuần tới.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xem trước trước khi gửi' }));

    expect(screen.getByText(/Xem trước & Xác nhận phát thông báo \(UC58\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận phát thông báo ngay' }));

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Cập nhật quy định mới',
        content: 'Áp dụng từ tuần tới.',
        targetAudience: 'ALL_USERS',
      }));
      expect(screen.getByText(/thành công tới 48 người nhận/i)).toBeInTheDocument();
    });
  });
});
