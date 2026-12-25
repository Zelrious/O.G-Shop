import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { voucherApi } from '../../features/vouchers/voucherApi';
import { AccountLayout } from './AccountLayout';

const actor = vi.hoisted(() => ({ userId: 1, fullName: 'Lan', roles: ['BUYER'] }));
vi.mock('../../features/auth', () => ({ useAuth: () => ({ user: actor }) }));
vi.mock('../../features/vouchers/voucherApi', () => ({ voucherApi: { wallet: vi.fn() } }));

const labels = () => screen.getAllByRole('link').map((link) => link.textContent);

describe('AccountLayout', () => {
  beforeEach(() => { vi.resetAllMocks(); vi.mocked(voucherApi.wallet).mockResolvedValue({ points: 3000 } as Awaited<ReturnType<typeof voucherApi.wallet>>); });

  it.each(['BUYER', 'SELLER'])('shows the coin balance and the full menu to a %s', async (role) => {
    actor.roles = [role];
    render(<MemoryRouter initialEntries={['/account']}><AccountLayout /></MemoryRouter>);
    expect(await screen.findByText(/3.000 xu/)).toBeInTheDocument();
    expect(labels()).toHaveLength(9);
  });

  it.each(['KTV', 'ADMIN'])('does not call the wallet or list customer pages for %s', (role) => {
    actor.roles = [role];
    render(<MemoryRouter initialEntries={['/account']}><AccountLayout /></MemoryRouter>);
    expect(voucherApi.wallet).not.toHaveBeenCalled();
    expect(labels()).toEqual(['Thông báo', 'Hồ sơ', 'Bảo mật']);
  });
});
