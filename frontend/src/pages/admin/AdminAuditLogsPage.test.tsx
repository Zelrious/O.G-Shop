import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminAuditLogsPage } from './AdminAuditLogsPage';
import { adminAuditApi } from '../../features/management/adminAuditApi';

describe('AdminAuditLogsPage (UC77 Real API)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads real audit logs and shows readable labels with sanitized values in the detail panel', async () => {
    vi.spyOn(adminAuditApi, 'list').mockResolvedValue({
      items: [
        {
          logId: 9001,
          actorId: 1,
          actorName: 'Admin Tổng Quản',
          actorRole: 'ADMIN',
          action: 'CREATE_LISTING_FEE_POLICY',
          entityType: 'LISTING_FEE_POLICY',
          entityId: 2,
          targetLabel: 'LISTING_FEE_POLICY #2',
          oldValues: {},
          newValues: { policyCode: 'LISTING_V2', secretToken: '[REDACTED]' },
          requestId: 'REQ-99',
          createdAt: '2026-12-02T03:00:00Z',
        },
      ],
      page: 0,
      size: 25,
      totalElements: 1,
      totalPages: 1,
    });

    render(
      <MemoryRouter>
        <AdminAuditLogsPage />
      </MemoryRouter>,
    );

    const panel = await screen.findByRole('article', { name: 'Chi tiết nhật ký #9001' });
    expect(screen.getAllByText('Lên lịch biểu phí đăng tin').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Biểu phí đăng tin #2').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/CREATE_LISTING_FEE_POLICY|LISTING_FEE_POLICY #2|\bUC\d+/);
    expect(panel).toHaveTextContent('Mã phiên bảnLISTING_V2');
    expect(panel).toHaveTextContent('Đã ẩn vì nhạy cảm');

    fireEvent.click(screen.getByRole('button', { name: 'Xem nhật ký #9001' }));
    await waitFor(() => expect(panel.ownerDocument.activeElement).toHaveAccessibleName('Chi tiết nhật ký #9001'));
  });
});
