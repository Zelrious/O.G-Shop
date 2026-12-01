import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../features/auth/context';
import type { AuthContextType, UserPrincipal } from '../features/auth/types';
import {
  buildCartStorageKey,
  CartProvider,
  LEGACY_CART_STORAGE_KEY,
  type CartItem,
} from '../shared/context/CartContext';
import { CartPage } from './CartPage';
import { marketplaceApi } from '../features/marketplace/marketplaceApi';
import type { ProductDetail } from '../features/marketplace/types';

vi.mock('../features/marketplace/marketplaceApi', async () => {
  const actual = await vi.importActual<typeof import('../features/marketplace/marketplaceApi')>(
    '../features/marketplace/marketplaceApi'
  );
  return {
    ...actual,
    marketplaceApi: {
      ...actual.marketplaceApi,
      fetchLiveProductStatus: vi.fn(),
    },
  };
});

function makeUser(userId: number, email: string): UserPrincipal {
  return {
    userId,
    email,
    fullName: `Buyer ${userId}`,
    phoneNumber: undefined,
    avatarUrl: undefined,
    roles: ['BUYER'],
    createdAt: '2026-11-01T00:00:00Z',
    sellerApprovalRequired: false,
    verifiedSeller: false,
  };
}

function makeAuth(user: UserPrincipal | null, isLoading = false): AuthContextType {
  return {
    user,
    isAuthenticated: Boolean(user),
    isLoading,
    login: vi.fn(),
    register: vi.fn(),
    verifyRegistration: vi.fn(),
    logout: vi.fn(),
    reloadCurrentUser: vi.fn(),
  };
}

function makeCartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    productId: 101,
    title: 'Máy ảnh phim Canon AE-1',
    price: 2000000,
    quantity: 1,
    maxQuantity: 5,
    returnAllowed: true,
    condition: 'GOOD',
    sellerName: 'Shop Cổ Điển',
    addedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeLiveProduct(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
    productId: 101,
    title: 'Máy ảnh phim Canon AE-1',
    description: 'desc',
    listedPrice: 2000000,
    currency: 'VND',
    condition: 'GOOD',
    usageDuration: null,
    defects: null,
    repairHistory: null,
    includedAccessories: null,
    location: 'HCM',
    thumbnailUrl: null,
    category: { categoryId: 1, categoryName: 'Máy ảnh', slug: 'may-anh', description: '', displayOrder: 1 },
    seller: { sellerId: 50, displayName: 'Shop Cổ Điển', trustLabel: 'Uy tín' },
    media: [],
    requiresBuyerEkyc: false,
    createdAt: '2026-11-01T00:00:00Z',
    returnAllowed: true,
    quantityAvailable: 5,
    ...overrides,
  };
}

describe('CartPage & CartContext (UC23 Per-Buyer Isolation & Live Validation)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.resetAllMocks();
  });

  it('isolates carts per Buyer, ignores unowned legacy key, and blocks stale in-flight refresh on account switch', async () => {
    // Seed unowned legacy shared key — MUST NOT leak into Buyer A or Buyer B
    localStorage.setItem(LEGACY_CART_STORAGE_KEY, JSON.stringify([makeCartItem({ productId: 999, title: 'Legacy Unowned' })]));

    // Seed Buyer A cart
    localStorage.setItem(
      buildCartStorageKey(11),
      JSON.stringify([makeCartItem({ productId: 101, title: 'Đồ của Buyer A', price: 300000, quantity: 2 })])
    );

    // Controlled deferred promise for Buyer A's in-flight refresh
    let resolveBuyerARefresh!: (v: { state: 'ACTIVE'; product: ProductDetail }) => void;
    vi.mocked(marketplaceApi.fetchLiveProductStatus).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBuyerARefresh = resolve;
        })
    );

    const buyerA = makeUser(11, 'a@ogshop.test');
    const buyerB = makeUser(22, 'b@ogshop.test');

    const { rerender } = render(
      <MemoryRouter>
        <AuthContext.Provider value={makeAuth(buyerA)}>
          <CartProvider>
            <CartPage />
          </CartProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    );

    // Buyer A sees ONLY Buyer A's item (not legacy unowned item #999)
    expect(screen.getByText('Đồ của Buyer A')).toBeInTheDocument();
    expect(screen.queryByText('Legacy Unowned')).not.toBeInTheDocument();

    // Switch to Buyer B WHILE Buyer A's refresh is still in flight
    rerender(
      <MemoryRouter>
        <AuthContext.Provider value={makeAuth(buyerB)}>
          <CartProvider>
            <CartPage />
          </CartProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    );

    // Buyer B immediately sees empty cart (Buyer A's cart is gone)
    expect(screen.getByTestId('cart-empty-state')).toBeInTheDocument();
    expect(screen.queryByText('Đồ của Buyer A')).not.toBeInTheDocument();

    // Now resolve Buyer A's stale in-flight refresh — MUST NOT pollute Buyer B's cart
    await act(async () => {
      resolveBuyerARefresh({
        state: 'ACTIVE',
        product: makeLiveProduct({ productId: 101, title: 'Đồ của Buyer A', listedPrice: 350000 }),
      });
    });
    expect(screen.getByTestId('cart-empty-state')).toBeInTheDocument();

    // Switch back to Buyer A -> Buyer A's cart is intact
    vi.mocked(marketplaceApi.fetchLiveProductStatus).mockResolvedValueOnce({
      state: 'ACTIVE',
      product: makeLiveProduct({ productId: 101, title: 'Đồ của Buyer A', listedPrice: 300000, quantityAvailable: 5 }),
    });
    rerender(
      <MemoryRouter>
        <AuthContext.Provider value={makeAuth(buyerA)}>
          <CartProvider>
            <CartPage />
          </CartProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Đồ của Buyer A')).toBeInTheDocument();
      expect(screen.getByTestId('cart-qty-101')).toHaveTextContent('2');
    });
  });

  it('flags price change, reduced stock, and hidden/out-of-stock items; updates total & blocks invalid checkout', async () => {
    const buyerA = makeUser(11, 'a@ogshop.test');
    localStorage.setItem(
      buildCartStorageKey(11),
      JSON.stringify([
        makeCartItem({ productId: 201, title: 'Món đổi giá', price: 100000, quantity: 1 }),
        makeCartItem({ productId: 202, title: 'Món giảm tồn', price: 200000, quantity: 4, maxQuantity: 5 }),
        makeCartItem({ productId: 203, title: 'Món đã ẩn', price: 500000, quantity: 1 }),
      ])
    );

    vi.mocked(marketplaceApi.fetchLiveProductStatus).mockImplementation(async (pid) => {
      if (Number(pid) === 201) {
        return { state: 'ACTIVE', product: makeLiveProduct({ productId: 201, title: 'Món đổi giá', listedPrice: 150000, quantityAvailable: 3 }) };
      }
      if (Number(pid) === 202) {
        return { state: 'ACTIVE', product: makeLiveProduct({ productId: 202, title: 'Món giảm tồn', listedPrice: 200000, quantityAvailable: 2 }) };
      }
      return { state: 'UNAVAILABLE' };
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider value={makeAuth(buyerA)}>
          <CartProvider>
            <CartPage />
          </CartProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('cart-price-changed-201')).toBeInTheDocument();
      expect(screen.getByTestId('cart-issue-202')).toHaveTextContent('Chỉ còn 2 sản phẩm');
      expect(screen.getByTestId('cart-issue-203')).toHaveTextContent('Tin đăng không còn mở bán');
    });

    // Item #203 stays visible in cart so Buyer can view & remove, and checkout is blocked
    expect(screen.getByText('Món đã ẩn')).toBeInTheDocument();
    expect(screen.getByTestId('cart-checkout-btn')).toBeDisabled();

    // Reference total reflects live price of #201 (150k * 1) + #202 (200k * 4) = 950,000 VND (unavailable #203 excluded)
    expect(screen.getByTestId('cart-reference-total').textContent).toContain('950.000');

    // Fix stock on #202 and accept new price on #201 -> checkout unlocks!
    fireEvent.click(screen.getByRole('button', { name: 'Giảm về 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận giá mới' }));

    await waitFor(() => {
      expect(screen.getByTestId('cart-qty-202')).toHaveTextContent('2');
      expect(screen.getByTestId('cart-reference-total').textContent).toContain('550.000');
      expect(screen.getByTestId('cart-checkout-btn')).not.toBeDisabled();
    });
  });

  it('shows explicit API error alert and allows retry when live refresh fails', async () => {
    const buyerA = makeUser(11, 'a@ogshop.test');
    localStorage.setItem(buildCartStorageKey(11), JSON.stringify([makeCartItem({ productId: 301, title: 'Món kiểm lỗi', price: 250000 })]));

    vi.mocked(marketplaceApi.fetchLiveProductStatus)
      .mockRejectedValueOnce(new Error('Lỗi mạng tạm thời (503)'))
      .mockResolvedValueOnce({
        state: 'ACTIVE',
        product: makeLiveProduct({ productId: 301, title: 'Món kiểm lỗi', listedPrice: 250000, quantityAvailable: 3 }),
      });

    render(
      <MemoryRouter>
        <AuthContext.Provider value={makeAuth(buyerA)}>
          <CartProvider>
            <CartPage />
          </CartProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('cart-refresh-error')).toHaveTextContent('Lỗi mạng tạm thời (503)');
      expect(screen.getByTestId('cart-checkout-btn')).toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    await waitFor(() => {
      expect(screen.queryByTestId('cart-refresh-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('cart-checkout-btn')).not.toBeDisabled();
    });
  });
});
