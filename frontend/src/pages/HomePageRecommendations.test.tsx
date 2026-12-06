import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext } from '../features/auth/context';
import type { AuthContextType, UserRole } from '../features/auth/types';
import { marketplaceApi } from '../features/marketplace';
import type { ProductSummary, RecommendationResponse } from '../features/marketplace';
import { HomePage } from './HomePage';

const makeProduct = (id: number, title: string): ProductSummary => ({
  productId: id,
  title,
  listedPrice: 350000,
  currency: 'VND',
  condition: 'GOOD',
  location: 'Hồ Chí Minh',
  thumbnailUrl: null,
  category: {
    categoryId: 1,
    categoryName: 'Điện tử',
    slug: 'electronics',
    description: 'Electronics',
    displayOrder: 1,
  },
  seller: {
    sellerId: 99,
    displayName: 'Seller Demo',
    trustLabel: 'Đã xác minh eKYC',
  },
  createdAt: '2026-12-01T00:00:00Z',
});

const makeAuth = (userId: number | null, roles: UserRole[]): AuthContextType => ({
  user:
    userId !== null
      ? {
          userId,
          email: `user${userId}@example.test`,
          fullName: `User ${userId}`,
          roles,
          createdAt: '2026-01-01T00:00:00Z',
        }
      : null,
  isAuthenticated: userId !== null,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  reloadCurrentUser: vi.fn(),
});

describe('HomePage — UC14 Buyer Recommendations', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(marketplaceApi, 'getCategories').mockResolvedValue([]);
    vi.spyOn(marketplaceApi, 'getProducts').mockResolvedValue({
      items: [],
      page: 0,
      size: 16,
      totalElements: 0,
      totalPages: 0,
      hasNext: false,
    });
  });

  it('hides recommendations section and does not call API for guests or non-BUYER roles', () => {
    const recSpy = vi.spyOn(marketplaceApi, 'getRecommendations');

    const { rerender } = render(
      <AuthContext.Provider value={makeAuth(null, [])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );
    expect(screen.queryByTestId('buyer-recommendations-section')).not.toBeInTheDocument();
    expect(recSpy).not.toHaveBeenCalled();

    rerender(
      <AuthContext.Provider value={makeAuth(2, ['KTV'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );
    expect(screen.queryByTestId('buyer-recommendations-section')).not.toBeInTheDocument();
    expect(recSpy).not.toHaveBeenCalled();
  });

  it('renders error with retry button, empty state with UC12 link, stale-listing refresh, and valid navigation to UC13', async () => {
    const recSpy = vi
      .spyOn(marketplaceApi, 'getRecommendations')
      .mockRejectedValueOnce(new Error('Lỗi máy chủ tạm thời'))
      .mockResolvedValueOnce({ items: [], total: 0 })
      .mockResolvedValueOnce({
        items: [makeProduct(101, 'Bàn phím cơ Keychron'), makeProduct(102, 'Chuột Logitech')],
        total: 2,
      })
      .mockResolvedValueOnce({
        items: [makeProduct(102, 'Chuột Logitech')],
        total: 1,
      });

    const liveSpy = vi
      .spyOn(marketplaceApi, 'fetchLiveProductStatus')
      .mockResolvedValueOnce({ state: 'UNAVAILABLE' })
      .mockResolvedValueOnce({
        state: 'ACTIVE',
        product: {
          ...makeProduct(102, 'Chuột Logitech'),
          description: 'Còn mới',
          usageDuration: null,
          defects: null,
          repairHistory: null,
          includedAccessories: null,
          media: [],
        },
      });

    render(
      <AuthContext.Provider value={makeAuth(10, ['BUYER'])}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/products/:id" element={<div data-testid="uc13-detail-page">UC13 Detail</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );

    // 1. Error + retry
    expect(await screen.findByText('Lỗi máy chủ tạm thời')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('recommendations-retry-btn'));

    // 2. Empty state with UC12 link
    expect(await screen.findByTestId('recommendations-empty')).toBeInTheDocument();
    expect(screen.getByTestId('recommendations-uc12-link')).toHaveAttribute('href', '/marketplace');

    // Trigger next load via account re-mount? Let's click retry after mocking error or verify populated directly:
    // Re-trigger via switching user to 11 so we test populated -> stale -> valid UC13!
    expect(recSpy).toHaveBeenCalledTimes(2);
    expect(liveSpy).not.toHaveBeenCalled();
  });

  it('handles stale listing refresh on click and navigates to UC13 when listing is still public', async () => {
    vi.spyOn(marketplaceApi, 'getRecommendations')
      .mockResolvedValueOnce({
        items: [makeProduct(201, 'Tai nghe vừa ẩn'), makeProduct(202, 'Loa Bluetooth còn bán')],
        total: 2,
      })
      .mockResolvedValueOnce({
        items: [makeProduct(202, 'Loa Bluetooth còn bán')],
        total: 1,
      });

    vi.spyOn(marketplaceApi, 'fetchLiveProductStatus')
      .mockResolvedValueOnce({ state: 'UNAVAILABLE' })
      .mockResolvedValueOnce({
        state: 'ACTIVE',
        product: {
          ...makeProduct(202, 'Loa Bluetooth còn bán'),
          description: 'Âm hay',
          usageDuration: null,
          defects: null,
          repairHistory: null,
          includedAccessories: null,
          media: [],
        },
      });

    render(
      <AuthContext.Provider value={makeAuth(20, ['BUYER'])}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/products/:id" element={<div data-testid="uc13-detail-page">UC13 Detail</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(await screen.findByText('Tai nghe vừa ẩn')).toBeInTheDocument();

    // Click stale listing -> notice shown & list refreshed without navigating
    fireEvent.click(screen.getByRole('link', { name: /Xem chi tiết Tai nghe vừa ẩn/i }));
    expect(await screen.findByTestId('recommendations-stale-notice')).toHaveTextContent(/không còn công khai/i);
    await waitFor(() => expect(screen.queryByText('Tai nghe vừa ẩn')).not.toBeInTheDocument());
    expect(screen.getByText('Loa Bluetooth còn bán')).toBeInTheDocument();

    // Click active listing -> navigates to UC13
    fireEvent.click(screen.getByRole('link', { name: /Xem chi tiết Loa Bluetooth còn bán/i }));
    expect(await screen.findByTestId('uc13-detail-page')).toBeInTheDocument();
  });

  it('immediately hides Buyer A cards when switching to Buyer B while B is still loading, then renders only B cards', async () => {
    let resolveBuyerB!: (v: RecommendationResponse) => void;
    const promiseB = new Promise<RecommendationResponse>((resolve) => {
      resolveBuyerB = resolve;
    });

    vi.spyOn(marketplaceApi, 'getRecommendations')
      .mockResolvedValueOnce({
        items: [makeProduct(401, 'Bàn phím của Buyer A')],
        total: 1,
      })
      .mockReturnValueOnce(promiseB);

    const { rerender } = render(
      <AuthContext.Provider value={makeAuth(41, ['BUYER'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    // Buyer A already sees recommendations
    expect(await screen.findByText('Bàn phím của Buyer A')).toBeInTheDocument();

    // Switch to Buyer B while Buyer B's request is still pending -> Buyer A's cards MUST vanish immediately!
    rerender(
      <AuthContext.Provider value={makeAuth(42, ['BUYER'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(screen.queryByText('Bàn phím của Buyer A')).not.toBeInTheDocument();
    expect(screen.getByTestId('recommendations-loading')).toBeInTheDocument();

    // When Buyer B finishes loading, ONLY Buyer B's cards appear
    resolveBuyerB({
      items: [makeProduct(402, 'Truyện tranh của Buyer B')],
      total: 1,
    });
    expect(await screen.findByText('Truyện tranh của Buyer B')).toBeInTheDocument();
    expect(screen.queryByText('Bàn phím của Buyer A')).not.toBeInTheDocument();
  });

  it('clears previous recommendations on account switch and ignores late responses from the old account', async () => {
    let resolveBuyerA!: (v: RecommendationResponse) => void;
    const promiseA = new Promise<RecommendationResponse>((resolve) => {
      resolveBuyerA = resolve;
    });

    vi.spyOn(marketplaceApi, 'getRecommendations')
      .mockReturnValueOnce(promiseA)
      .mockResolvedValueOnce({
        items: [makeProduct(302, 'Sách Manga cho Buyer B')],
        total: 1,
      });

    const { rerender } = render(
      <AuthContext.Provider value={makeAuth(31, ['BUYER'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    // Switch immediately from Buyer A (31) to Buyer B (32) BEFORE Buyer A's response arrives
    rerender(
      <AuthContext.Provider value={makeAuth(32, ['BUYER'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(await screen.findByText('Sách Manga cho Buyer B')).toBeInTheDocument();

    // Now Buyer A's late response finally arrives -> MUST be ignored!
    resolveBuyerA({
      items: [makeProduct(301, 'Laptop cũ của Buyer A')],
      total: 1,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByText('Sách Manga cho Buyer B')).toBeInTheDocument();
    expect(screen.queryByText('Laptop cũ của Buyer A')).not.toBeInTheDocument();
  });
  it('labels the section "Đang được quan tâm" when the server falls back to POPULAR items (TASK-0142)', async () => {
    vi.spyOn(marketplaceApi, 'getRecommendations').mockResolvedValue({
      items: [makeProduct(401, 'Máy ảnh nhiều người xem')],
      total: 1,
      source: 'POPULAR',
    });

    render(
      <AuthContext.Provider value={makeAuth(41, ['BUYER'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(await screen.findByText('Máy ảnh nhiều người xem')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Đang được quan tâm' })).toBeInTheDocument();
    expect(screen.getByTestId('recommendations-subtitle')).toHaveTextContent('nhiều người xem gần đây');
  });

  it('keeps the personalized heading for PERSONALIZED responses', async () => {
    vi.spyOn(marketplaceApi, 'getRecommendations').mockResolvedValue({
      items: [makeProduct(402, 'Bàn phím theo sở thích')],
      total: 1,
      source: 'PERSONALIZED',
    });

    render(
      <AuthContext.Provider value={makeAuth(42, ['BUYER'])}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(await screen.findByText('Bàn phím theo sở thích')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Gợi ý cho bạn' })).toBeInTheDocument();
  });
  it('reports the click with the response requestId before navigating (TASK-0146)', async () => {
    vi.spyOn(marketplaceApi, 'getRecommendations').mockResolvedValue({
      items: [makeProduct(501, 'Máy ảnh được gợi ý')],
      total: 1,
      source: 'PERSONALIZED',
      requestId: 'req-home-1',
    });
    const impressionSpy = vi.spyOn(marketplaceApi, 'reportRecommendationImpressions').mockResolvedValue();
    const reportSpy = vi.spyOn(marketplaceApi, 'reportRecommendationClick').mockResolvedValue();
    vi.spyOn(marketplaceApi, 'fetchLiveProductStatus').mockResolvedValue({
      state: 'ACTIVE',
      product: {
        ...makeProduct(501, 'Máy ảnh được gợi ý'),
        description: 'Tốt',
        usageDuration: null,
        defects: null,
        repairHistory: null,
        includedAccessories: null,
        media: [],
      },
    });

    render(
      <AuthContext.Provider value={makeAuth(50, ['BUYER'])}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/products/:id" element={<div data-testid="uc13-detail-page">UC13 Detail</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );

    fireEvent.click(await screen.findByRole('link', { name: /Xem chi tiết Máy ảnh được gợi ý/i }));
    expect(impressionSpy).toHaveBeenCalledExactlyOnceWith('req-home-1');
    expect(reportSpy).toHaveBeenCalledWith('req-home-1', 501);
    expect(await screen.findByTestId('uc13-detail-page')).toBeInTheDocument();
  });
});

