import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminKtvAccountsPage } from './AdminKtvAccountsPage';
import { adminKtvApi } from '../../features/management/adminKtvApi';

describe('AdminKtvAccountsPage (UC66 Real API)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads real KTV accounts, creates a new KTV, and deactivates with required reason', async () => {
    vi.spyOn(adminKtvApi, 'list').mockResolvedValue({
      items: [
        {
          userId: 40,
          fullName: 'Trần Minh KTV',
          email: 'ktv.minh@ogshop.vn',
          phoneNumber: '0911222333',
          status: 'ACTIVE',
          casesResolvedCount: 25,
          createdAt: '2026-10-01T08:00:00Z',
          updatedAt: '2026-11-20T08:00:00Z',
        },
      ],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      activeCount: 1,
      inactiveCount: 0,
    });
    const createSpy = vi.spyOn(adminKtvApi, 'create').mockResolvedValue({
      userId: 41,
      fullName: 'Lê Thị Hoa',
      email: 'ktv.hoa@ogshop.vn',
      phoneNumber: '0988777666',
      status: 'ACTIVE',
      casesResolvedCount: 0,
      createdAt: '2026-12-02T03:00:00Z',
      updatedAt: '2026-12-02T03:00:00Z',
    });
    const statusSpy = vi.spyOn(adminKtvApi, 'changeStatus').mockResolvedValue({
      userId: 40,
      status: 'DEACTIVATED',
      message: 'Đã vô hiệu hóa tài khoản KTV Trần Minh KTV.',
    });

    render(
      <MemoryRouter>
        <AdminKtvAccountsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Trần Minh KTV')).toBeInTheDocument();
      expect(screen.getByRole('cell', { name: '25' })).toBeInTheDocument();
    });

    // Create new KTV
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản KTV' }));
    fireEvent.change(screen.getByLabelText(/Họ và tên KTV/i), { target: { value: 'Lê Thị Hoa' } });
    fireEvent.change(screen.getByLabelText(/Email làm việc/i), { target: { value: 'ktv.hoa@ogshop.vn' } });
    fireEvent.change(screen.getByLabelText(/Mật khẩu khởi tạo/i), { target: { value: 'StrongPass123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
        fullName: 'Lê Thị Hoa',
        email: 'ktv.hoa@ogshop.vn',
      }));
      expect(screen.getByText(/Đã tạo tài khoản KTV Lê Thị Hoa/i)).toBeInTheDocument();
    });

    // Deactivate KTV
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác cho Trần Minh KTV' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Vô hiệu hóa tài khoản' }));
    // Lý do chỉ có khoảng trắng bị chặn và hộp thoại vẫn mở
    fireEvent.change(screen.getByLabelText(/Lý do/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vô hiệu hóa' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Vui lòng nhập lý do vô hiệu hóa.');
    expect(statusSpy).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Lý do/i), { target: { value: 'Chuyển bộ phận khác' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vô hiệu hóa' }));

    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledWith(40, { status: 'DEACTIVATED', reason: 'Chuyển bộ phận khác' });
      expect(screen.getByText(/Đã vô hiệu hóa tài khoản KTV Trần Minh KTV/i)).toBeInTheDocument();
    });
  });
});
