import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminAuditLogsPage } from './AdminAuditLogsPage';
import { adminAuditApi } from '../../features/management/adminAuditApi';

describe('AdminAuditLogsPage (UC77 Real API)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads real audit logs and opens detail modal with sanitized values', async () => {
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

    await waitFor(() => {
      expect(screen.getByText('#9001')).toBeInTheDocument();
      expect(screen.getByText('CREATE_LISTING_FEE_POLICY')).toBeInTheDocument();
      expect(screen.getByText('LISTING_FEE_POLICY #2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Chi tiết nhật ký #9001' })).toBeInTheDocument();
      expect(screen.getByText(/LISTING_V2/i)).toBeInTheDocument();
      expect(screen.getByText(/\[REDACTED\]/i)).toBeInTheDocument();
    });
  });
});
