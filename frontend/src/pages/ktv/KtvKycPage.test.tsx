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
      expect(screen.getByRole('heading', { name: 'Trần Đình Trọng' })).toBeInTheDocument();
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

  const pendingRow = (profileId: number, fullName: string) => ({
    profileId, userId: profileId + 400, username: fullName, fullName, email: 'x@example.com', revisionNo: 1,
    state: 'PENDING' as const, submittedAt: '2026-12-01T10:00:00Z', maskedCccdNumber: '0010••••2345',
  });
  const queueOf = (...items: ReturnType<typeof pendingRow>[]) => ({ items, page: 0, size: 50, totalElements: items.length, totalPages: 1 });

  it('blocks approval until the documents of the profile have loaded', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue(queueOf(pendingRow(1, 'Hồ sơ Một')));
    const getDetail = vi.spyOn(ekycKtvApi, 'getDetail').mockRejectedValueOnce(new Error('Mất kết nối'));
    render(<KtvKycPage />);
    expect(await screen.findByText(/Mất kết nối/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Phê duyệt eKYC' })).toBeDisabled();
    getDetail.mockResolvedValue(pendingRow(1, 'Hồ sơ Một'));
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại chi tiết' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Phê duyệt eKYC' })).toBeEnabled());
  });

  it('sends one approval for repeated clicks', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue(queueOf(pendingRow(1, 'Hồ sơ Một')));
    vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue(pendingRow(1, 'Hồ sơ Một'));
    const approve = vi.spyOn(ekycKtvApi, 'approve').mockResolvedValue({ profileId: 1, outcome: 'VERIFIED', message: '' });
    render(<KtvKycPage />);
    const button = await screen.findByRole('button', { name: 'Phê duyệt eKYC' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText(/Đã phê duyệt eKYC cho người bán Hồ sơ Một/);
    expect(approve).toHaveBeenCalledOnce();
  });

  it('warns about unopened profiles and approves only after confirming a bulk decision', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue(queueOf(pendingRow(1, 'Hồ sơ Một'), pendingRow(2, 'Hồ sơ Hai')));
    vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue(pendingRow(1, 'Hồ sơ Một'));
    const approve = vi.spyOn(ekycKtvApi, 'approve').mockResolvedValue({ profileId: 1, outcome: 'VERIFIED', message: '' });
    render(<KtvKycPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Phê duyệt eKYC' })).toBeEnabled());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn tất cả hồ sơ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt eKYC đã chọn' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Có 1 hồ sơ bạn chưa mở xem giấy tờ.')).toBeInTheDocument();
    expect(approve).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Gỡ hồ sơ Hồ sơ Hai' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Duyệt 1 hồ sơ' }));
    await screen.findByText('Đã phê duyệt định danh cho 1 hồ sơ.');
    expect(approve.mock.calls.map(([id]) => id)).toEqual([1]);
  });

  it('says a linked profile has left the queue instead of opening another person', async () => {
    window.history.pushState({}, '', '/ktv/kyc?profileId=9');
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue(queueOf(pendingRow(2, 'Hồ sơ Hai')));
    const getDetail = vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue({ ...pendingRow(9, 'Hồ sơ Chín'), state: 'VERIFIED' });
    render(<KtvKycPage />);
    expect(await screen.findByRole('heading', { name: 'Hồ sơ này không còn trong hàng chờ' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Phê duyệt eKYC' })).toBeNull();
    expect(getDetail).not.toHaveBeenCalledWith(2);
    getDetail.mockResolvedValue(pendingRow(2, 'Hồ sơ Hai'));
    fireEvent.click(screen.getByRole('button', { name: 'Xem hồ sơ Hồ sơ Hai' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Phê duyệt eKYC' })).toBeEnabled());
    window.history.pushState({}, '', '/');
  });

  it('opens a linked profile that is still pending but outside the first page', async () => {
    window.history.pushState({}, '', '/ktv/kyc?profileId=9');
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue({ ...queueOf(pendingRow(2, 'Hồ sơ Hai')), totalElements: 60, totalPages: 2 });
    vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue(pendingRow(9, 'Hồ sơ Chín'));
    render(<KtvKycPage />);
    expect(await screen.findByRole('heading', { name: 'Hồ sơ Chín' })).toBeInTheDocument();
    window.history.pushState({}, '', '/');
  });

  it('closes the rejection form when the profile disappears after a failed rejection', async () => {
    // Hồ sơ Một được mở tự động, KTV chưa bấm chọn.
    vi.spyOn(ekycKtvApi, 'getQueue')
      .mockResolvedValueOnce(queueOf(pendingRow(1, 'Hồ sơ Một'), pendingRow(2, 'Hồ sơ Hai')))
      .mockResolvedValue(queueOf(pendingRow(2, 'Hồ sơ Hai')));
    vi.spyOn(ekycKtvApi, 'getDetail').mockImplementation(async (id) => pendingRow(id, id === 1 ? 'Hồ sơ Một' : 'Hồ sơ Hai'));
    const reject = vi.spyOn(ekycKtvApi, 'reject').mockRejectedValue(new Error('Hồ sơ đã được xử lý'));
    render(<KtvKycPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Từ chối hồ sơ' }));
    fireEvent.change(screen.getByLabelText(/Lý do từ chối hồ sơ/), { target: { value: 'Ảnh mờ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(await screen.findByRole('heading', { name: 'Hồ sơ này không còn trong hàng chờ' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xác nhận từ chối' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem hồ sơ Hồ sơ Hai' }));
    expect(await screen.findByRole('button', { name: 'Từ chối hồ sơ' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Lý do từ chối hồ sơ/)).toBeNull();
    expect(reject.mock.calls.map(([id]) => id)).toEqual([1]);
  });

  it('keeps the rejection form and reason when the failed profile is still pending', async () => {
    vi.spyOn(ekycKtvApi, 'getQueue').mockResolvedValue(queueOf(pendingRow(1, 'Hồ sơ Một')));
    vi.spyOn(ekycKtvApi, 'getDetail').mockResolvedValue(pendingRow(1, 'Hồ sơ Một'));
    vi.spyOn(ekycKtvApi, 'reject').mockRejectedValue(new Error('Mất kết nối'));
    render(<KtvKycPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Từ chối hồ sơ' }));
    fireEvent.change(screen.getByLabelText(/Lý do từ chối hồ sơ/), { target: { value: 'Ảnh mờ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(await screen.findByText('Mất kết nối')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Xác nhận từ chối' })).toBeEnabled());
    expect(screen.getByLabelText(/Lý do từ chối hồ sơ/)).toHaveValue('Ảnh mờ');
  });
});
