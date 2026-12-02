import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KtvKycPage } from './KtvKycPage';
import { ekycKtvApi } from '../../features/verification';

describe('eKYC presentation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('masks list identifiers and retains the full identifier in the review view from real API', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue({
      items: [
        {
          profileId: 101,
          userId: 501,
          username: 'nguyenvana',
          fullName: 'Nguyễn Văn A',
          email: 'a@example.com',
          revisionNo: 1,
          state: 'PENDING',
          submittedAt: '2026-12-01T10:00:00Z',
          maskedCccdNumber: '0010••••2345',
        },
      ],
      page: 0,
      size: 50,
      totalElements: 1,
      totalPages: 1,
    });
    vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue({
      profileId: 101,
      userId: 501,
      username: 'nguyenvana',
      fullName: 'Nguyễn Văn A',
      email: 'a@example.com',
      revisionNo: 1,
      state: 'PENDING',
      submittedAt: '2026-12-01T10:00:00Z',
      submittedData: {
        cccdNumber: '001095012345',
        fullName: 'Nguyễn Văn A',
        dob: '1995-01-10',
        gender: 'Nam',
        hometown: 'TP.HCM',
        address: 'Quận 1, TP.HCM',
      },
    });

    render(<KtvKycPage />);

    const queue = within(screen.getByRole('complementary', { name: 'Danh sách hồ sơ eKYC' }));
    await waitFor(() => {
      expect(queue.queryByText('001095012345')).toBeNull();
      expect(queue.getByText('CCCD: 0010••••2345')).toBeInTheDocument();
      expect(within(screen.getByRole('article', { name: 'Hồ sơ eKYC được chọn' })).getByText('001095012345')).toBeInTheDocument();
    });
  });

  it('completed cards retain document access without exposing a second approval action', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue({
      items: [
        {
          profileId: 101,
          userId: 501,
          username: 'nguyenvana',
          fullName: 'Nguyễn Văn A',
          email: 'a@example.com',
          revisionNo: 1,
          state: 'PENDING',
          submittedAt: '2026-12-01T10:00:00Z',
          maskedCccdNumber: '0010••••2345',
        },
        {
          profileId: 102,
          userId: 502,
          username: 'trandinhtrong',
          fullName: 'Trần Đình Trọng',
          email: 'trong@example.com',
          revisionNo: 1,
          state: 'VERIFIED',
          submittedAt: '2026-11-30T10:00:00Z',
          maskedCccdNumber: '0790••••9876',
        },
      ],
      page: 0,
      size: 50,
      totalElements: 2,
      totalPages: 1,
    });
    vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue({
      profileId: 102,
      userId: 502,
      username: 'trandinhtrong',
      fullName: 'Trần Đình Trọng',
      email: 'trong@example.com',
      revisionNo: 1,
      state: 'VERIFIED',
      submittedAt: '2026-11-30T10:00:00Z',
    });

    render(<KtvKycPage />);

    const verifiedButton = await screen.findByRole('button', { name: 'Xem hồ sơ Trần Đình Trọng' });
    fireEvent.click(verifiedButton);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Hồ sơ định danh eKYC: Trần Đình Trọng/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Phê duyệt eKYC' })).toBeNull();
    });
  });

  it('renders EmptyState when server returns an empty queue instead of falling back to mock data', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue({
      items: [],
      page: 0,
      size: 50,
      totalElements: 0,
      totalPages: 0,
    });

    render(<KtvKycPage />);

    await waitFor(() => {
      expect(screen.getByText('Hiện không có hồ sơ eKYC nào đang chờ duyệt.')).toBeInTheDocument();
      expect(screen.queryByText('Trần Đình Trọng')).toBeNull();
    });
  });

  it('shows explicit load error with retry action instead of falling back to mock data when API fails', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockRejectedValue(new Error('Không thể kết nối dịch vụ eKYC'));

    render(<KtvKycPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Không thể kết nối dịch vụ eKYC');
      expect(screen.getByRole('button', { name: 'Tải lại' })).toBeInTheDocument();
      expect(screen.queryByText('Trần Đình Trọng')).toBeNull();
    });
  });
});
