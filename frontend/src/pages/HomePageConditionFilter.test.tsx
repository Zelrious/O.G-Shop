import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../features/auth/context';
import type { AuthContextType } from '../features/auth/types';
import { marketplaceApi } from '../features/marketplace';
import { HomePage } from './HomePage';

// Mỗi nút lọc tình trạng phải gửi đúng một giá trị mà backend chấp nhận.
const BACKEND_CONDITIONS = ['LIKE_NEW', 'GOOD', 'FAIR', 'POOR', 'FOR_PARTS'];

const guest: AuthContextType = {
  user: null,
  isAuthenticated: false,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  reloadCurrentUser: vi.fn(),
};

describe('HomePage — bộ lọc tình trạng sản phẩm', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(marketplaceApi, 'getCategories').mockResolvedValue([]);
    vi.spyOn(marketplaceApi, 'getProducts').mockResolvedValue({
      items: [], page: 0, size: 16, totalElements: 0, totalPages: 0, hasNext: false,
    });
  });

  it('chỉ gửi các tình trạng backend hỗ trợ, có cả Có hao mòn và Lấy linh kiện', async () => {
    const getProducts = vi.mocked(marketplaceApi.getProducts);
    render(
      <AuthContext.Provider value={guest}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(screen.queryByRole('button', { name: 'Đồ cổ' })).not.toBeInTheDocument();
    for (const label of ['Như mới', 'Khá tốt', 'Chấp nhận được', 'Có hao mòn', 'Lấy linh kiện']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
    }

    await waitFor(() => {
      const sent = getProducts.mock.calls.map(([params]) => params?.condition).filter(Boolean);
      expect(sent).toEqual(expect.arrayContaining(['POOR', 'FOR_PARTS']));
      sent.forEach((condition) => expect(BACKEND_CONDITIONS).toContain(condition));
    });
  });
});
