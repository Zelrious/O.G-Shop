import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../features/auth/context';
import type { AuthContextType, UserPrincipal } from '../features/auth/types';
import {
  buildCartStorageKey,
  CART_IMPORTED_PREFIX,
  CartProvider,
  LEGACY_CART_STORAGE_KEY,
  type CartItem,
} from '../shared/context/CartContext';
import { CartPage } from './CartPage';
import {
  cartApi,
  type ServerCartItem,
  type ServerCartResponse,
  type ServerImportCartResponse,
} from '../features/cart/cartApi';

vi.mock('../features/cart/cartApi', async () => {
  const actual = await vi.importActual<typeof import('../features/cart/cartApi')>(
    '../features/cart/cartApi'
  );
  return {
    ...actual,
    cartApi: {
      getCart: vi.fn(),
      addItem: vi.fn(),
      updateItemQuantity: vi.fn(),
      removeItem: vi.fn(),
      clearCart: vi.fn(),
      importLocalCart: vi.fn(),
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

function makeLocalCartItem(overrides: Partial<CartItem> = {}): CartItem {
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

function makeServerItem(overrides: Partial<ServerCartItem> = {}): ServerCartItem {
  return {
    productId: 101,
    title: 'Máy ảnh phim Canon AE-1',
    listedPrice: 2000000,
    quantity: 1,
    quantityAvailable: 5,
    returnAllowed: true,
    thumbnailUrl: null,
    condition: 'GOOD',
    sellerId: 50,
    sellerName: 'Shop Cổ Điển',
    location: 'HCM',
    requiresBuyerEkyc: false,
    productStatus: 'ACTIVE',
    workflowModel: 'UC83',
    availabilityStatus: 'OK',
    availabilityMessage: null,
    itemVersion: 1,
    addedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeServerCart(ownerUserId: number, items: ServerCartItem[] = [], cartVersion = 1): ServerCartResponse {
  return {
    cartId: ownerUserId * 10,
    ownerUserId,
    cartVersion,
    totalItems: items.length,
    totalQuantity: items.reduce((sum, i) => sum + i.quantity, 0),
    referenceTotalAmount: items.reduce((sum, i) => sum + i.listedPrice * i.quantity, 0),
    replayed: false,
    updatedAt: '2026-12-04T10:00:00Z',
    items,
  };
}

describe('CartPage & CartContext (UC23 DB-Backed Persistent Cart Sync)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.resetAllMocks();
  });

  it('loads DB cart for Buyer A, ignores unowned legacy key, clears immediately on switch to Buyer B, and drops stale response', async () => {
    localStorage.setItem(
      LEGACY_CART_STORAGE_KEY,
      JSON.stringify([makeLocalCartItem({ productId: 999, title: 'Legacy Unowned' })])
    );

    let resolveBuyerACart!: (v: ServerCartResponse) => void;
    vi.mocked(cartApi.getCart)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveBuyerACart = resolve;
          })
      )
      .mockResolvedValue(makeServerCart(22, []));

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

    // Switch to Buyer B WHILE Buyer A's GET /cart is still in flight
    rerender(
      <MemoryRouter>
        <AuthContext.Provider value={makeAuth(buyerB)}>
          <CartProvider>
            <CartPage />
          </CartProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('cart-empty-state')).toBeInTheDocument();
    });
    expect(cartApi.importLocalCart).not.toHaveBeenCalled();

    // Resolve Buyer A's stale response -> MUST NOT leak into Buyer B's UI
    await act(async () => {
      resolveBuyerACart(
        makeServerCart(11, [makeServerItem({ productId: 101, title: 'Đồ của Buyer A', listedPrice: 350000 })])
      );
    });

    expect(screen.getByTestId('cart-empty-state')).toBeInTheDocument();
    expect(screen.queryByText('Đồ của Buyer A')).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy Unowned')).not.toBeInTheDocument();
  });

  it('imports owner-verified local cart once with stable importKey and clears local only after backend confirmation', async () => {
    localStorage.setItem(
      buildCartStorageKey(11),
      JSON.stringify([
        makeLocalCartItem({ productId: 101, title: 'Món hợp lệ', quantity: 2 }),
        makeLocalCartItem({ productId: 102, title: 'Món hết hàng', quantity: 1 }),
      ])
    );

    const importResp: ServerImportCartResponse = {
      importKey: 'CART-IMPORT-U11-1',
      replayed: false,
      importedCount: 1,
      adjustedCount: 0,
      rejectedCount: 1,
      outcomes: [
        { productId: 101, requestedQuantity: 2, appliedQuantity: 2, status: 'IMPORTED', code: 'OK', message: 'Đã nhập.' },
        { productId: 102, requestedQuantity: 1, appliedQuantity: 0, status: 'REJECTED', code: 'OUT_OF_STOCK', message: 'Sản phẩm đã hết hàng.' },
      ],
      cart: makeServerCart(11, [makeServerItem({ productId: 101, title: 'Món hợp lệ', quantity: 2 })], 2),
    };
    vi.mocked(cartApi.importLocalCart).mockResolvedValueOnce(importResp);

    const buyerA = makeUser(11, 'a@ogshop.test');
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
      expect(screen.getByText('Món hợp lệ')).toBeInTheDocument();
    });
    expect(screen.getByTestId('cart-import-notice')).toHaveTextContent('1 món đã nhập');
    expect(screen.getByTestId('cart-import-notice')).toHaveTextContent('1 món bị từ chối');
    expect(localStorage.getItem(`${CART_IMPORTED_PREFIX}11`)).toBeTruthy();
    expect(localStorage.getItem(buildCartStorageKey(11))).toBeNull();
  });

  it('retries failed quantity mutation with the exact same commandKey after lost response', async () => {
    vi.mocked(cartApi.getCart).mockResolvedValue(
      makeServerCart(11, [makeServerItem({ productId: 101, title: 'Máy ảnh phim', quantity: 1, itemVersion: 3 })], 3)
    );
    const networkErr = new Error('Mất kết nối mạng');
    vi.mocked(cartApi.updateItemQuantity)
      .mockRejectedValueOnce(networkErr)
      .mockResolvedValueOnce(
        makeServerCart(11, [makeServerItem({ productId: 101, title: 'Máy ảnh phim', quantity: 2, itemVersion: 4 })], 4)
      );

    const buyerA = makeUser(11, 'a@ogshop.test');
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
      expect(screen.getByText('Máy ảnh phim')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Tăng số lượng/i }));

    await waitFor(() => {
      expect(screen.getByTestId('cart-mutation-error')).toBeInTheDocument();
    });
    const firstKey = vi.mocked(cartApi.updateItemQuantity).mock.calls[0][1].commandKey;

    fireEvent.click(screen.getByTestId('cart-retry-mutation-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('cart-mutation-error')).not.toBeInTheDocument();
    });
    expect(vi.mocked(cartApi.updateItemQuantity)).toHaveBeenCalledTimes(2);
    const secondKey = vi.mocked(cartApi.updateItemQuantity).mock.calls[1][1].commandKey;
    expect(secondKey).toBe(firstKey);
  });

  it('reloads DB cart on tab visibilitychange to reflect changes made on another device', async () => {
    vi.mocked(cartApi.getCart)
      .mockResolvedValueOnce(makeServerCart(11, [makeServerItem({ productId: 101, title: 'Món ban đầu', quantity: 1 })], 1))
      .mockResolvedValueOnce(
        makeServerCart(
          11,
          [
            makeServerItem({ productId: 101, title: 'Món ban đầu', quantity: 1 }),
            makeServerItem({ productId: 202, title: 'Món từ thiết bị 2', quantity: 2 }),
          ],
          2
        )
      );

    const buyerA = makeUser(11, 'a@ogshop.test');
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
      expect(screen.getByText('Món ban đầu')).toBeInTheDocument();
    });

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => {
      expect(screen.getByText('Món từ thiết bị 2')).toBeInTheDocument();
    });
  });
});
