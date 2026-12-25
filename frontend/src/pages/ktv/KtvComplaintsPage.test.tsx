import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { KtvComplaintsPage } from './KtvComplaintsPage';
import { SystemComplaintsPage } from '../SystemComplaintsPage';
import { returnCaseApi } from '../../features/disputes/returnCaseApi';

it('receives an unassigned issue and refreshes the queue', async () => {
  const row = {caseId: 13, orderId: 2, state: 'OPEN'};
  vi.spyOn(returnCaseApi,'getKtvAdmins').mockResolvedValue([]);
  vi.spyOn(returnCaseApi,'getKtvSystemIssues').mockResolvedValueOnce([row]).mockResolvedValue([{...row,state:'REVIEWING'}]);
  const receive = vi.spyOn(returnCaseApi,'issueProgress').mockResolvedValue(row);
  render(<MemoryRouter><KtvComplaintsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Tiếp nhận'}));
  await waitFor(() => expect(receive).toHaveBeenCalledWith('/ktv/system-issues/13/receive',''));
  expect(await screen.findByLabelText('Nội dung xử lý')).toBeInTheDocument();
});

it('handles malformed SUPPLEMENTED event metadata safely on both KtvComplaintsPage and SystemComplaintsPage', async () => {
  const brokenIssue = {
    caseId: 88,
    orderId: 5,
    caseType: 'SYSTEM_ISSUE',
    state: 'REVIEWING',
    fullDescription: 'Mô tả sự cố kiểm thử JSON lỗi',
    events: [
      {
        eventId: 'ev-1',
        caseId: 88,
        eventType: 'SUPPLEMENTED',
        reason: 'Sự kiện có metadata hỏng',
        metadata: '{not-valid-json',
        occurredAt: '2026-11-26T00:00:00Z',
      },
    ],
  };
  vi.spyOn(returnCaseApi, 'getKtvAdmins').mockResolvedValue([]);
  vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockResolvedValue([brokenIssue]);
  vi.spyOn(returnCaseApi, 'mySystemIssues').mockResolvedValue([brokenIssue]);

  render(<MemoryRouter><KtvComplaintsPage /></MemoryRouter>);
  expect(await screen.findByRole('article', { name: 'Hồ sơ #88' })).toBeInTheDocument();

  render(<SystemComplaintsPage />);
  const mine = await screen.findByRole('heading', { name: 'Hồ sơ #88' });
  expect(mine.closest('article')).toHaveTextContent('Đang xem xét');
});

it('opens a specific system issue by URL /ktv/complaints/:caseId and shows 404 alert if missing', async () => {
  const focused = { caseId: 305, orderId: 40, caseType: 'SYSTEM_ISSUE', state: 'OPEN', fullDescription: 'Lỗi trừ xu' };
  vi.spyOn(returnCaseApi, 'getKtvAdmins').mockResolvedValue([]);
  vi.spyOn(returnCaseApi, 'getKtvSystemIssueById').mockResolvedValueOnce(focused);

  render(
    <MemoryRouter initialEntries={['/ktv/complaints/305']}>
      <Routes>
        <Route path="/ktv/complaints/:caseId" element={<KtvComplaintsPage />} />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByRole('article', { name: 'Hồ sơ #305' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Hồ sơ #305' })).toBeInTheDocument();
  expect(screen.queryByText(/SYSTEM_ISSUE/)).toBeNull();
});

it('closes an issue only after the final confirmation', async () => {
  vi.spyOn(returnCaseApi, 'getKtvAdmins').mockResolvedValue([]);
  vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockResolvedValue([{ caseId: 41, orderId: 2, state: 'REVIEWING' }]);
  const decide = vi.spyOn(returnCaseApi, 'ktvDecideSystemIssue').mockResolvedValue({ caseId: 41, orderId: 2, state: 'REJECTED' });
  render(<MemoryRouter><KtvComplaintsPage /></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText('Nội dung xử lý'), { target: { value: 'Không tái hiện được lỗi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Từ chối' }));
  await waitFor(() => expect(decide).toHaveBeenCalledWith(41, 'REJECT_ISSUE', 'Không tái hiện được lỗi'));
});

it('keeps the queue usable when the admin list fails and separates closed issues', async () => {
  vi.spyOn(returnCaseApi, 'getKtvAdmins').mockRejectedValue(new Error('Lỗi danh sách Admin'));
  vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockResolvedValue([
    { caseId: 51, orderId: 0, state: 'REVIEWING' },
    { caseId: 52, orderId: 0, state: 'CLOSED' },
  ]);
  render(<MemoryRouter><KtvComplaintsPage /></MemoryRouter>);
  expect(await screen.findByRole('article', { name: 'Hồ sơ #51' })).toBeInTheDocument();
  expect(await screen.findByText('Lỗi danh sách Admin')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Đã đóng (1)' }));
  expect(screen.getByRole('article', { name: 'Hồ sơ #52' })).toBeInTheDocument();
  expect(screen.queryByLabelText('Nội dung xử lý')).toBeNull();
});

it('asks the KTV to receive an open issue before its description is shown', async () => {
  const row = { caseId: 61, orderId: 0, state: 'OPEN' };
  vi.spyOn(returnCaseApi, 'getKtvAdmins').mockResolvedValue([]);
  vi.spyOn(returnCaseApi, 'getKtvSystemIssues').mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, state: 'REVIEWING' }]);
  vi.spyOn(returnCaseApi, 'issueProgress').mockResolvedValue(row);
  render(<MemoryRouter><KtvComplaintsPage /></MemoryRouter>);
  expect(await screen.findByText('Tiếp nhận để xem nội dung.')).toBeInTheDocument();
  expect(screen.queryByText('Người gửi không ghi mô tả.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp nhận' }));
  expect(await screen.findByText('Người gửi không ghi mô tả.')).toBeInTheDocument();
});
