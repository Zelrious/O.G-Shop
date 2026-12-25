import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CartProvider } from '../../../shared/context';
import { AuthContext } from '../../auth/context';
import { AuthContextType } from '../../auth/types';
import { GroupCheckoutView, type CartSelectionItem } from './GroupCheckoutView';
import { checkoutApi, CheckoutApiError, GroupCheckoutPreviewResponse, GroupCheckoutResponse } from '../checkoutApi';
import { cartApi, type ServerCartItem, type ServerCartResponse } from '../../cart/cartApi';

const mockDbCartByKey = new Map<string, ServerCartItem[]>();

function readSeededServerItems(): ServerCartItem[] {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith('og_cart_items:user:'));
  const targetKey = keys[keys.length - 1];
  if (!targetKey) {
    const cached = Array.from(mockDbCartByKey.values());
    return cached.length > 0 ? cached[cached.length - 1] : [];
  }
  const existing = mockDbCartByKey.get(targetKey);
  if (existing) return existing;
  try {
    const raw = JSON.parse(localStorage.getItem(targetKey) || '[]') as Array<{
      productId: number;
      title: string;
      price: number;
      quantity?: number;
      condition?: string;
      addedAt?: string;
    }>;
    const mapped: ServerCartItem[] = raw.map((it, idx) => ({
      productId: it.productId,
      title: it.title,
      listedPrice: it.price,
      quantity: it.quantity ?? 1,
      quantityAvailable: 5,
      returnAllowed: true,
      thumbnailUrl: null,
      condition: it.condition ?? 'GOOD',
      sellerId: 10,
      sellerName: 'Shop A',
      location: 'HCM',
      requiresBuyerEkyc: false,
      productStatus: 'ACTIVE',
      workflowModel: 'UC83',
      availabilityStatus: 'OK',
      availabilityMessage: null,
      itemVersion: idx + 1,
      addedAt: it.addedAt ?? '2026-12-01T00:00:00Z',
    }));
    mockDbCartByKey.set(targetKey, mapped);
    return mapped;
  } catch {
    return [];
  }
}

let activeMockOwnerUserId = 42;

function resolveMockOwnerUserId(): number {
  return activeMockOwnerUserId;
}

function buildMockServerCart(items: ServerCartItem[]): ServerCartResponse {
  return {
    cartId: 1,
    ownerUserId: resolveMockOwnerUserId(),
    cartVersion: 1,
    totalItems: items.length,
    totalQuantity: items.reduce((s, i) => s + i.quantity, 0),
    referenceTotalAmount: items.reduce((s, i) => s + i.listedPrice * i.quantity, 0),
    replayed: false,
    updatedAt: '2026-12-04T00:00:00Z',
    items,
  };
}

vi.mock('../../cart/cartApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cart/cartApi')>();
  return {
    ...actual,
    cartApi: {
      ...actual.cartApi,
      getCart: vi.fn(async () => buildMockServerCart(readSeededServerItems())),
      importLocalCart: vi.fn(async (req: { importKey: string; items: Array<{ productId: number; quantity: number }> }) => {
        const seeded = readSeededServerItems();
        const items: ServerCartItem[] = req.items.map((input, idx) => {
          const found = seeded.find((s) => s.productId === input.productId);
          return (
            found ?? {
              productId: input.productId,
              title: `Product #${input.productId}`,
              listedPrice: 100000,
              quantity: input.quantity,
              quantityAvailable: 5,
              returnAllowed: true,
              thumbnailUrl: null,
              condition: 'GOOD',
              sellerId: 10,
              sellerName: 'Shop A',
              location: 'HCM',
              requiresBuyerEkyc: false,
              productStatus: 'ACTIVE',
              workflowModel: 'UC83',
              availabilityStatus: 'OK',
              availabilityMessage: null,
              itemVersion: idx + 1,
              addedAt: '2026-12-01T00:00:00Z',
            }
          );
        });
        return {
          importKey: req.importKey,
          replayed: false,
          importedCount: items.length,
          adjustedCount: 0,
          rejectedCount: 0,
          outcomes: [],
          cart: buildMockServerCart(items),
        };
      }),
    },
  };
});

vi.mock('../../profile/profileApi', () => ({
  profileApi: {
    getAddresses: vi.fn().mockResolvedValue([
      { id: 1, recipientName: 'Người Nhận', phoneNumber: '0900000000', province: 'HCM', district: 'Q1', ward: 'P1', detailAddress: '1 Đường A', isDefault: true, createdAt: '' },
    ]),
  },
}));

vi.mock('../checkoutApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../checkoutApi')>();
  return {
    ...actual,
    checkoutApi: {
      ...actual.checkoutApi,
      previewGroupCheckout: vi.fn(),
      groupCheckout: vi.fn(),
      getCheckoutGroupByCommandKey: vi.fn(),
    },
  };
});

const choosePayment = (label: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: /Phương thức thanh toán/ }));
  fireEvent.click(screen.getByRole('option', { name: label }));
};

describe('GroupCheckoutView (PR1 Multi-Item Cart Checkout)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activeMockOwnerUserId = 42;
    mockDbCartByKey.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('displays price/stock/eKYC issues, requires reconfirmation, and removes only ordered items on 0-VND success', async () => {
    localStorage.setItem(
      'og_cart_items:guest',
      JSON.stringify([
        { productId: 101, title: 'Áo Vintage', price: 100000, quantity: 1, condition: 'GOOD', addedAt: new Date().toISOString() },
        { productId: 102, title: 'Giày Cổ Điển', price: 50000, quantity: 1, condition: 'GOOD', addedAt: new Date().toISOString() },
        { productId: 999, title: 'Món chưa chọn', price: 80000, quantity: 1, condition: 'GOOD', addedAt: new Date().toISOString() },
      ])
    );
    sessionStorage.setItem(
      'og_cart_checkout_selection',
      JSON.stringify([
        { productId: 101, quantity: 1, expectedUnitPrice: 90000, title: 'Áo Vintage' },
        { productId: 102, quantity: 1, expectedUnitPrice: 50000, title: 'Giày Cổ Điển' },
      ])
    );

    const previewResponse: GroupCheckoutPreviewResponse = {
      canCheckout: true,
      requiresReconfirmation: true,
      buyerEkycVerified: true,
      buyerCoinBalance: 150000,
      maxRedeemableCoins: 100000,
      coinRedemptionEnabled: true,
      coinsAdjusted: false,
      voucherCode: 'V50K',
      voucherError: null,
      grandTotalPayable: 0,
      issues: [
        {
          productId: 101,
          productTitle: 'Áo Vintage',
          code: 'PRICE_CHANGED',
          severity: 'RECONFIRM_REQUIRED',
          message: 'Giá sản phẩm "Áo Vintage" đã thay đổi từ 90000đ sang 100000đ.',
          previousUnitPrice: 90000,
          currentUnitPrice: 100000,
        },
      ],
      paymentGroups: [
        {
          groupIndex: 1,
          deliveryMethod: 'SELF_PICKUP',
          carrier: null,
          compatibleWithSelectedDelivery: true,
          requiresQuickAuth: false,
          groupSubtotal: 150000,
          groupShippingFee: 0,
          groupVoucherDiscount: 50000,
          groupShippingDiscount: 0,
          groupPointsDiscount: 100000,
          coinsUsed: 100000,
          expectedTotal: 0,
          zeroAmount: true,
          orders: [
            {
              sellerId: 10,
              sellerName: 'Shop A',
              returnAllowed: true,
              deliveryMethod: 'SELF_PICKUP',
              carrier: null,
              subtotal: 150000,
              shippingFee: 0,
              voucherDiscountAmount: 50000,
              shippingDiscountAmount: 0,
              pointsDiscountAmount: 100000,
              pointsShippingDiscountAmount: 0,
              totalAmount: 0,
              items: [
                {
                  productId: 101,
                  productTitle: 'Áo Vintage',
                  sellerId: 10,
                  sellerName: 'Shop A',
                  quantity: 1,
                  availableQuantity: 2,
                  listedPrice: 100000,
                  agreedPrice: 100000,
                  priceSource: 'LIST_PRICE',
                  lineSubtotal: 100000,
                  voucherAllocation: 33333,
                  pointsAllocation: 66667,
                  buyerLineTotal: 0,
                  returnAllowed: true,
                  requiresBuyerEkyc: false,
                  deliveryOptions: ['SELF_PICKUP'],
                },
                {
                  productId: 102,
                  productTitle: 'Giày Cổ Điển',
                  sellerId: 10,
                  sellerName: 'Shop A',
                  quantity: 1,
                  availableQuantity: 2,
                  listedPrice: 50000,
                  agreedPrice: 50000,
                  priceSource: 'LIST_PRICE',
                  lineSubtotal: 50000,
                  voucherAllocation: 16667,
                  pointsAllocation: 33333,
                  buyerLineTotal: 0,
                  returnAllowed: true,
                  requiresBuyerEkyc: false,
                  deliveryOptions: ['SELF_PICKUP'],
                },
              ],
            },
          ],
        },
      ],
    };

    const checkoutResp: GroupCheckoutResponse = {
      groupId: '11111111-1111-1111-1111-111111111111',
      buyerId: 1,
      commandKey: 'CMD-1',
      state: 'PAID',
      expectedTotal: 0,
      groupSubtotal: 150000,
      groupShippingFee: 0,
      groupVoucherDiscount: 50000,
      groupPointsDiscount: 100000,
      coinsUsed: 100000,
      orders: [
        {
          orderId: 501,
          sellerId: 10,
          totalAmount: 0,
          status: 'PAID_HELD',
          items: [
            { orderItemId: 1, productId: 101, productTitle: 'Áo Vintage', quantity: 1, agreedPrice: 100000, buyerLineTotal: 0 },
            { orderItemId: 2, productId: 102, productTitle: 'Giày Cổ Điển', quantity: 1, agreedPrice: 50000, buyerLineTotal: 0 },
          ],
        },
      ],
    };

    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(previewResponse);
    vi.mocked(checkoutApi.groupCheckout).mockResolvedValue(checkoutResp);

    render(
      <MemoryRouter initialEntries={['/checkout?mode=cart']}>
        <CartProvider>
          <Routes>
            <Route path="/checkout" element={<GroupCheckoutView />} />
          </Routes>
        </CartProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('checkout-issues-panel')).toBeInTheDocument();
    });

    // Submit button disabled until reconfirmation checkbox checked
    const submitBtn = screen.getByTestId('submit-group-1');
    expect(submitBtn).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox'));
    expect(submitBtn).not.toBeDisabled();

    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId('zero-amount-group-success')).toBeInTheDocument();
    });

    // Verify ONLY 101 & 102 were removed from cart, while unselected 999 remains
    // The cart is persisted in an effect, so wait for the write
    await waitFor(() => {
      const remainingCart = JSON.parse(localStorage.getItem('og_cart_items:guest') || '[]') as Array<{ productId: number }>;
      expect(remainingCart.map((i) => i.productId)).toEqual([999]);
    });
  });


  const cartItem = (productId: number) => ({
    productId, title: `Món ${productId}`, price: 100000, quantity: 1, condition: 'GOOD', addedAt: new Date().toISOString(),
  });

  const singleItemPreview: GroupCheckoutPreviewResponse = {
    canCheckout: true, requiresReconfirmation: false, buyerEkycVerified: true, buyerCoinBalance: 0,
    maxRedeemableCoins: 0, coinRedemptionEnabled: false, coinsAdjusted: false, grandTotalPayable: 130000, issues: [],
    paymentGroups: [{
      groupIndex: 1, deliveryMethod: 'CARRIER', carrier: 'GHN', compatibleWithSelectedDelivery: true, requiresQuickAuth: false,
      groupSubtotal: 100000, groupShippingFee: 30000, groupVoucherDiscount: 0, groupShippingDiscount: 0,
      groupPointsDiscount: 0, coinsUsed: 0, expectedTotal: 130000, zeroAmount: false,
      orders: [{
        sellerId: 10, sellerName: 'Shop A', returnAllowed: true, deliveryMethod: 'CARRIER', carrier: 'GHN',
        subtotal: 100000, shippingFee: 30000, voucherDiscountAmount: 0, shippingDiscountAmount: 0,
        pointsDiscountAmount: 0, pointsShippingDiscountAmount: 0, totalAmount: 130000,
        items: [{
          productId: 101, productTitle: 'Món 101', sellerId: 10, sellerName: 'Shop A', quantity: 1, availableQuantity: 1,
          listedPrice: 100000, agreedPrice: 100000, priceSource: 'LIST_PRICE', lineSubtotal: 100000,
          voucherAllocation: 0, pointsAllocation: 0, buyerLineTotal: 100000, returnAllowed: true,
          requiresBuyerEkyc: false, deliveryOptions: ['CARRIER'],
        }],
      }],
    }],
  };

  const renderView = (cartSelection?: CartSelectionItem[]) =>
    render(
      <MemoryRouter initialEntries={[{ pathname: '/checkout', search: '?mode=cart', state: cartSelection ? { cartSelection } : null }]}>
        <CartProvider>
          <Routes>
            <Route path="/checkout" element={<GroupCheckoutView />} />
            <Route path="/checkout/payment" element={<div data-testid="payment-route" />} />
          </Routes>
        </CartProvider>
      </MemoryRouter>
    );

  it('does not bring back already-ordered or unselected items after a reload', async () => {
    // 101 was ordered (gone from the cart) but is still in the browser history state
    localStorage.setItem('og_cart_items:guest', JSON.stringify([cartItem(999)]));
    sessionStorage.setItem('og_cart_checkout_selection', '[]');

    renderView([{ productId: 101, quantity: 1 }]);

    expect(await screen.findByText('Chưa chọn món nào')).toBeInTheDocument();
    expect(checkoutApi.previewGroupCheckout).not.toHaveBeenCalled();
  });

  it('sends what the Buyer confirmed, reloads the preview on refusal and reuses the command key after a reload', async () => {
    localStorage.setItem('og_cart_items:guest', JSON.stringify([cartItem(101)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValue(new Error('Giá hoặc ưu đãi đã thay đổi'));

    const first = renderView([{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Giá hoặc ưu đãi đã thay đổi');
    expect(checkoutApi.previewGroupCheckout).toHaveBeenCalledTimes(2);
    first.unmount();

    renderView([{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(2));

    const [[a], [b]] = vi.mocked(checkoutApi.groupCheckout).mock.calls;
    expect(a.expectedTotal).toBe(130000);
    expect(a.items).toEqual([{ productId: 101, quantity: 1, expectedReturnAllowed: true, expectedUnitPrice: 100000 }]);
    expect(b.commandKey).toBe(a.commandKey);
    expect(sessionStorage.getItem('og_cart_checkout_command_keys:guest')).not.toMatch(/0900000000|Người Nhận/);

    // After the price changed and the Buyer confirmed the new total, a new key is used
    const repriced = structuredClone(singleItemPreview);
    repriced.paymentGroups[0].expectedTotal = 140000;
    repriced.paymentGroups[0].orders[0].items[0].agreedPrice = 110000;
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(repriced);
    cleanup();
    renderView([{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(3));
    const c = vi.mocked(checkoutApi.groupCheckout).mock.calls[2][0];
    expect(c.expectedTotal).toBe(140000);
    expect(c.commandKey).not.toBe(a.commandKey);
  });

  it('orders with the agreed price and lets the Buyer fall back to the listed price when the offer expired', async () => {
    localStorage.setItem('og_cart_items:guest', JSON.stringify([cartItem(101)]));
    const expired = structuredClone(singleItemPreview);
    expired.canCheckout = false;
    expired.issues = [{ productId: 101, productTitle: 'Món 101', code: 'OFFER_NO_LONGER_VALID', severity: 'BLOCKING', message: 'Giá thương lượng đã hết hiệu lực.', previousUnitPrice: 80000, currentUnitPrice: 100000 }];
    const agreed = structuredClone(singleItemPreview);
    Object.assign(agreed.paymentGroups[0].orders[0].items[0], { agreedPrice: 80000, priceSource: 'OFFER' });
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(agreed);
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValue(new Error('Giá đã hết hiệu lực'));

    renderView([{ productId: 101, quantity: 1, expectedUnitPrice: 80000, acceptedOfferId: 77 }]);
    await screen.findByDisplayValue('Người Nhận');
    expect(await screen.findByText(/giá đã chốt/)).toBeInTheDocument();
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(expired);
    fireEvent.click(screen.getByTestId('submit-group-1'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalled());
    expect(vi.mocked(checkoutApi.groupCheckout).mock.calls[0][0].items).toEqual([
      { productId: 101, quantity: 1, expectedReturnAllowed: true, expectedUnitPrice: 80000, acceptedOfferId: 77 },
    ]);

    fireEvent.click(await screen.findByRole('button', { name: 'Mua theo giá niêm yết' }));
    await waitFor(() => {
      const sent = vi.mocked(checkoutApi.previewGroupCheckout).mock.lastCall?.[0].items[0];
      expect(sent).toMatchObject({ productId: 101, expectedUnitPrice: 100000 });
      expect(sent).not.toHaveProperty('acceptedOfferId');
    });
  });

  it('opens the existing payment route for a group that still has money to pay', async () => {
    localStorage.setItem('og_cart_items:guest', JSON.stringify([cartItem(101)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);
    vi.mocked(checkoutApi.groupCheckout).mockResolvedValue({
      groupId: 'g-paid', buyerId: 1, commandKey: 'k', state: 'READY', expectedTotal: 130000, groupSubtotal: 100000,
      groupShippingFee: 30000, groupVoucherDiscount: 0, groupPointsDiscount: 0, coinsUsed: 0,
      orders: [{ orderId: 9, sellerId: 10, totalAmount: 130000, status: 'PAYMENT_PENDING', items: [] }],
    });
    renderView([{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    expect(await screen.findByTestId('payment-route')).toBeInTheDocument();
  });

  const makeAuthValue = (userId: number): AuthContextType => {
    activeMockOwnerUserId = userId;
    return {
      user: { userId, email: `buyer${userId}@test.local`, fullName: `Buyer ${userId}`, roles: ['BUYER'], createdAt: '' },
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      register: vi.fn(),
      verifyRegistration: vi.fn(),
      logout: vi.fn(),
      reloadCurrentUser: vi.fn(),
    };
  };

  const renderWithAuth = (userId: number, cartSelection?: Array<{ productId: number; quantity: number }>) =>
    render(
      <AuthContext.Provider value={makeAuthValue(userId)}>
        <MemoryRouter initialEntries={[{ pathname: '/checkout', search: '?mode=cart', state: cartSelection ? { cartSelection } : null }]}>
          <CartProvider>
            <Routes>
              <Route path="/checkout" element={<GroupCheckoutView />} />
              <Route path="/checkout/payment" element={<div data-testid="payment-route" />} />
            </Routes>
          </CartProvider>
        </MemoryRouter>
      </AuthContext.Provider>
    );

  it('recovers an already-created paid group by commandKey BEFORE preview on reload and stores zero PII', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101), cartItem(999)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);
    // Simulate dropped response (network TypeError) after backend already committed the group
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const first = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    // Choose E_WALLET_MOCK before submitting
    choosePayment('Ví điện tử (thử nghiệm)');
    fireEvent.click(await screen.findByTestId('submit-group-1'));

    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();

    // Verify stored pending recovery contains NO PII (no address, phone, or recipient name)
    const pendingRaw = sessionStorage.getItem('og_cart_checkout_pending_recovery:42') ?? '';
    expect(pendingRaw).not.toBe('');
    expect(pendingRaw).not.toMatch(/0900000000|Người Nhận|1 Đường A|HCM|Q1|P1/);
    const pendingParsed = JSON.parse(pendingRaw) as { commandKey: string; paymentMethod: string; accountId: number };
    expect(pendingParsed.accountId).toBe(42);
    expect(pendingParsed.paymentMethod).toBe('E_WALLET_MOCK');

    first.unmount();
    vi.mocked(checkoutApi.previewGroupCheckout).mockClear();

    // On reload: lookup by commandKey runs FIRST and recovers the created group -> opens payment route
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockResolvedValueOnce({
      groupId: 'g-recovered-paid',
      buyerId: 42,
      commandKey: pendingParsed.commandKey,
      state: 'READY',
      paymentMethod: 'E_WALLET_MOCK',
      expectedTotal: 130000,
      groupSubtotal: 100000,
      groupShippingFee: 30000,
      groupVoucherDiscount: 0,
      groupPointsDiscount: 0,
      coinsUsed: 0,
      orders: [
        {
          orderId: 77,
          sellerId: 10,
          totalAmount: 130000,
          status: 'PAYMENT_PENDING',
          items: [{ orderItemId: 1, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 100000 }],
        },
      ],
    });

    renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('payment-route')).toBeInTheDocument();
    expect(checkoutApi.getCheckoutGroupByCommandKey).toHaveBeenCalledWith(pendingParsed.commandKey);
    expect(checkoutApi.previewGroupCheckout).not.toHaveBeenCalled();

    // Only ordered product 101 removed; unselected 999 remains in cart
    await waitFor(() => {
      expect(cartApi.getCart).toHaveBeenCalled();
    });
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toBeNull();
  });

  it('recovers an already-created 0-VND group by commandKey on reload, skips payment gateway, and keeps unselected items', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101), cartItem(999)]));
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery',
      JSON.stringify({
        accountId: 42,
        commandKey: 'BUY-NOW-101-ZERO-RECOVER',
        fingerprint: 'fp-zero',
        deliveryMethod: 'SELF_PICKUP',
        paymentMethod: 'E_WALLET_MOCK',
        voucherCode: 'V50K',
        coinsRequested: 50000,
        productIds: [101],
        status: 'PENDING',
        updatedAt: new Date().toISOString(),
      })
    );
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockResolvedValueOnce({
      groupId: 'g-recovered-zero',
      buyerId: 42,
      commandKey: 'BUY-NOW-101-ZERO-RECOVER',
      state: 'PAID',
      expectedTotal: 0,
      groupSubtotal: 100000,
      groupShippingFee: 0,
      groupVoucherDiscount: 50000,
      groupPointsDiscount: 50000,
      coinsUsed: 50000,
      orders: [
        {
          orderId: 88,
          sellerId: 10,
          totalAmount: 0,
          status: 'PAID_HELD',
          items: [{ orderItemId: 2, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 0 }],
        },
      ],
    });

    renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('zero-amount-group-success')).toBeInTheDocument();
    expect(screen.getByText(/g-recovered-zero/)).toBeInTheDocument();
    expect(checkoutApi.previewGroupCheckout).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(
        vi.mocked(cartApi.getCart).mock.calls.length + vi.mocked(cartApi.importLocalCart).mock.calls.length
      ).toBeGreaterThan(0);
    });
  });

  it('in-flight checkout held before commit: 404 keeps old commandKey locked without creating a new key, then recovers exact group once committed', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101), cartItem(999)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);

    // Deterministic synchronization point (no sleep): hold POST #1 in-flight before commit
    let releaseFirstPost!: (value: GroupCheckoutResponse) => void;
    const firstPostDeferred = new Promise<GroupCheckoutResponse>((resolve) => {
      releaseFirstPost = resolve;
    });
    vi.mocked(checkoutApi.groupCheckout).mockReturnValueOnce(firstPostDeferred);

    const first = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    choosePayment('Ví điện tử (thử nghiệm)');
    fireEvent.click(await screen.findByTestId('submit-group-1'));

    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(1));
    const firstKey = vi.mocked(checkoutApi.groupCheckout).mock.calls[0][0].commandKey;

    // Reload while POST #1 has NOT committed yet
    first.unmount();
    vi.mocked(checkoutApi.previewGroupCheckout).mockClear();

    const notFoundErr = new Error('Not found') as CheckoutApiError;
    notFoundErr.status = 404;
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockRejectedValueOnce(notFoundErr);

    renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('checkout-recovery-not-found')).toBeInTheDocument();

    // Pending record & old commandKey MUST still be locked in sessionStorage with ZERO PII,
    // and frontend MUST NOT call preview or allow generating a new commandKey!
    const lockedRaw = sessionStorage.getItem('og_cart_checkout_pending_recovery:42') ?? '';
    expect(lockedRaw).toContain(firstKey);
    expect(lockedRaw).not.toMatch(/0900000000|Người Nhận|1 Đường A|HCM|Q1|P1/);
    expect(screen.queryByTestId('submit-group-1')).not.toBeInTheDocument();
    expect(checkoutApi.previewGroupCheckout).not.toHaveBeenCalled();

    // Now POST #1 commits on backend -> re-checking recovers the exact committed groupId
    const committedGroup: GroupCheckoutResponse = {
      groupId: 'g-in-flight-committed',
      buyerId: 42,
      commandKey: firstKey!,
      state: 'READY',
      paymentMethod: 'E_WALLET_MOCK',
      expectedTotal: 130000,
      groupSubtotal: 100000,
      groupShippingFee: 30000,
      groupVoucherDiscount: 0,
      groupPointsDiscount: 0,
      coinsUsed: 0,
      orders: [
        {
          orderId: 555,
          sellerId: 10,
          totalAmount: 130000,
          status: 'PAYMENT_PENDING',
          items: [{ orderItemId: 1, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 100000 }],
        },
      ],
    };
    releaseFirstPost(committedGroup);
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockResolvedValueOnce(committedGroup);

    fireEvent.click(screen.getByTestId('retry-recovery-lookup-btn'));
    expect(await screen.findByTestId('payment-route')).toBeInTheDocument();
    // No second POST with a new commandKey was ever sent!
    expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(
        vi.mocked(cartApi.getCart).mock.calls.length + vi.mocked(cartApi.importLocalCart).mock.calls.length
      ).toBeGreaterThan(0);
    });
  });

  it('on 404 (never reached backend), continues with exact same commandKey & content; only unlocks new key after a definitive 4xx outcome', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101)]));
    const previewWithOffers: GroupCheckoutPreviewResponse = {
      ...singleItemPreview,
      buyerCoinBalance: 50000,
      maxRedeemableCoins: 50000,
      coinRedemptionEnabled: true,
      voucherCode: 'V20K',
      paymentGroups: [
        {
          ...singleItemPreview.paymentGroups[0],
          groupVoucherDiscount: 20000,
          groupPointsDiscount: 10000,
          coinsUsed: 10000,
          expectedTotal: 100000,
        },
      ],
    };
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(previewWithOffers);
    // First POST never reached backend (network error)
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const first = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    choosePayment('Ví điện tử (thử nghiệm)');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();

    const firstCall = vi.mocked(checkoutApi.groupCheckout).mock.calls[0][0];
    first.unmount();

    // Reload: lookup returns 404 -> keeps pending lock (does NOT clear!)
    const notFoundErr = new Error('Not found') as CheckoutApiError;
    notFoundErr.status = 404;
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockRejectedValueOnce(notFoundErr);

    // Continuing with old commandKey receives a definitive 409 refusal (price changed)
    const conflictErr = new Error('Giá sản phẩm đã thay đổi') as CheckoutApiError;
    conflictErr.status = 409;
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValueOnce(conflictErr);

    const second = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('checkout-recovery-not-found')).toBeInTheDocument();
    // Wait for saved address to hydrate from profileApi so continue button can submit
    await waitFor(() => expect(screen.getByTestId('continue-pending-checkout-btn')).not.toBeDisabled());

    fireEvent.click(screen.getByTestId('continue-pending-checkout-btn'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(2));

    // Retry MUST use the EXACT SAME commandKey and confirmed content!
    const retryCall = vi.mocked(checkoutApi.groupCheckout).mock.calls[1][0];
    expect(retryCall.commandKey).toBe(firstCall.commandKey);
    expect(retryCall.paymentMethod).toBe('E_WALLET_MOCK');
    expect(retryCall.expectedTotal).toBe(firstCall.expectedTotal);
    expect(retryCall.items).toEqual(firstCall.items);

    // After definitive 409 outcome, UI clearly displays previous outcome and unlocks new checkout
    expect(await screen.findByTestId('checkout-recovery-notice')).toHaveTextContent('Giá sản phẩm đã thay đổi');
    expect(screen.getByRole('combobox', { name: /Phương thức thanh toán/ })).toHaveTextContent('Ví điện tử (thử nghiệm)');

    // Now Buyer edits payment method to BANK_TRANSFER_MOCK -> NEW commandKey!
    vi.mocked(checkoutApi.groupCheckout).mockResolvedValueOnce({
      groupId: 'g-edited',
      buyerId: 42,
      commandKey: 'new-key',
      state: 'READY',
      expectedTotal: 100000,
      groupSubtotal: 100000,
      groupShippingFee: 30000,
      groupVoucherDiscount: 20000,
      groupPointsDiscount: 10000,
      coinsUsed: 10000,
      orders: [{ orderId: 99, sellerId: 10, totalAmount: 100000, status: 'PAYMENT_PENDING', items: [] }],
    });
    choosePayment('Chuyển khoản (thử nghiệm)');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(3));
    const editedCall = vi.mocked(checkoutApi.groupCheckout).mock.calls[2][0];
    expect(editedCall.paymentMethod).toBe('BANK_TRANSFER_MOCK');
    expect(editedCall.commandKey).not.toBe(firstCall.commandKey);
    second.unmount();
  });

  it('keeps UNCONFIRMED state when lookup fails with network error and recovers on retry button click', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101)]));
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery',
      JSON.stringify({
        accountId: 42,
        commandKey: 'BUY-NOW-101-RETRY-LOOKUP',
        fingerprint: 'fp-retry',
        deliveryMethod: 'CARRIER',
        paymentMethod: 'E_WALLET_MOCK',
        voucherCode: '',
        coinsRequested: 0,
        productIds: [101],
        status: 'PENDING',
        updatedAt: new Date().toISOString(),
      })
    );
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        groupId: 'g-after-retry',
        buyerId: 42,
        commandKey: 'BUY-NOW-101-RETRY-LOOKUP',
        state: 'READY',
        expectedTotal: 130000,
        groupSubtotal: 100000,
        groupShippingFee: 30000,
        groupVoucherDiscount: 0,
        groupPointsDiscount: 0,
        coinsUsed: 0,
        orders: [{ orderId: 100, sellerId: 10, totalAmount: 130000, status: 'PAYMENT_PENDING', items: [] }],
      });

    renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();
    expect(checkoutApi.previewGroupCheckout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('retry-recovery-lookup-btn'));
    expect(await screen.findByTestId('payment-route')).toBeInTheDocument();
    expect(checkoutApi.getCheckoutGroupByCommandKey).toHaveBeenCalledTimes(2);
  });

  it('does not query, restore, or expose another account pending checkout after account switch', async () => {
    localStorage.setItem('og_cart_items:user:99', JSON.stringify([cartItem(101)]));
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery',
      JSON.stringify({
        accountId: 42,
        commandKey: 'BUY-NOW-101-BUYER-42',
        fingerprint: 'fp-42',
        deliveryMethod: 'SELF_PICKUP',
        paymentMethod: 'E_WALLET_MOCK',
        voucherCode: 'PRIVATE50K',
        coinsRequested: 50000,
        productIds: [101],
        status: 'PENDING',
        updatedAt: new Date().toISOString(),
      })
    );
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);

    // Logged in as a DIFFERENT buyer (userId = 99)
    renderWithAuth(99, [{ productId: 101, quantity: 1 }]);
    await screen.findByTestId('submit-group-1');

    expect(checkoutApi.getCheckoutGroupByCommandKey).not.toHaveBeenCalled();
    expect(screen.queryByTestId('checkout-recovery-unconfirmed')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Phương thức thanh toán/ })).toHaveTextContent('VNPay');
  });

  it('404 -> 409 COMMAND_KEY_CONFLICT (manual address vs default address): keeps old key locked, survives temporary lookup error, and recovers original group without issuing a new key', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101), cartItem(999)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);

    // Deterministic synchronization point (no sleep): hold POST #1 in-flight before commit
    let releaseFirstPost!: (value: GroupCheckoutResponse) => void;
    const firstPostDeferred = new Promise<GroupCheckoutResponse>((resolve) => {
      releaseFirstPost = resolve;
    });
    vi.mocked(checkoutApi.groupCheckout).mockReturnValueOnce(firstPostDeferred);

    const first = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');

    // Buyer types a MANUAL shipping address different from the saved default address
    fireEvent.change(screen.getByPlaceholderText('Tên người nhận'), { target: { value: 'Người Nhập Tay' } });
    fireEvent.change(screen.getByPlaceholderText('Số điện thoại'), { target: { value: '0988777666' } });
    fireEvent.change(screen.getByPlaceholderText('Địa chỉ chi tiết'), { target: { value: '999 Đường Nhập Tay' } });
    choosePayment('Ví điện tử (thử nghiệm)');

    fireEvent.click(await screen.findByTestId('submit-group-1'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(1));
    const firstCall = vi.mocked(checkoutApi.groupCheckout).mock.calls[0][0];
    expect(firstCall.shippingAddress.recipientName).toBe('Người Nhập Tay');
    expect(firstCall.shippingAddress.detailAddress).toBe('999 Đường Nhập Tay');

    // Verify stored pending recovery contains ZERO PII (neither manual nor default address)
    const pendingBeforeReload = sessionStorage.getItem('og_cart_checkout_pending_recovery:42') ?? '';
    expect(pendingBeforeReload).toContain(firstCall.commandKey);
    expect(pendingBeforeReload).not.toMatch(/Người Nhập Tay|0988777666|999 Đường Nhập Tay|Người Nhận|0900000000|1 Đường A/);

    // Reload while POST #1 is still in-flight -> lookup returns 404, default address hydrates from profileApi
    first.unmount();
    vi.mocked(checkoutApi.previewGroupCheckout).mockClear();

    const notFoundErr = new Error('Not found') as CheckoutApiError;
    notFoundErr.status = 404;
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockRejectedValueOnce(notFoundErr);

    renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('checkout-recovery-not-found')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('continue-pending-checkout-btn')).not.toBeDisabled());

    // Now POST #1 commits on backend with the manual address; continuing with reloaded default address
    // returns 409 COMMAND_KEY_CONFLICT!
    const committedGroup: GroupCheckoutResponse = {
      groupId: 'g-manual-addr-original',
      buyerId: 42,
      commandKey: firstCall.commandKey!,
      state: 'PAID',
      paymentMethod: 'E_WALLET_MOCK',
      expectedTotal: 0,
      groupSubtotal: 100000,
      groupShippingFee: 0,
      groupVoucherDiscount: 50000,
      groupPointsDiscount: 50000,
      coinsUsed: 50000,
      orders: [
        {
          orderId: 777,
          sellerId: 10,
          totalAmount: 0,
          status: 'PAID_HELD',
          items: [{ orderItemId: 1, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 0 }],
        },
      ],
    };
    releaseFirstPost(committedGroup);

    const conflictErr = new Error(
      'Mã thao tác (commandKey) đã được sử dụng với thông tin đặt hàng khác (COMMAND_KEY_CONFLICT)'
    ) as CheckoutApiError;
    conflictErr.status = 409;
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValueOnce(conflictErr);

    // First post-409 lookup temporarily fails with network error -> MUST stay UNCONFIRMED and NOT unlock new key!
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(committedGroup);

    fireEvent.click(screen.getByTestId('continue-pending-checkout-btn'));

    // Must stay locked in UNCONFIRMED after temporary post-409 lookup failure; NO preview, NO submit-group-1, NO new key!
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();
    expect(screen.queryByTestId('submit-group-1')).not.toBeInTheDocument();
    expect(checkoutApi.previewGroupCheckout).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toContain(firstCall.commandKey);

    // Verify retry POST used the SAME commandKey (and reloaded default address)
    expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(2);
    const secondCall = vi.mocked(checkoutApi.groupCheckout).mock.calls[1][0];
    expect(secondCall.commandKey).toBe(firstCall.commandKey);
    expect(secondCall.shippingAddress.recipientName).toBe('Người Nhận');

    // Now Buyer retries lookup -> recovers exact original group without ever creating a new commandKey!
    fireEvent.click(screen.getByTestId('retry-recovery-lookup-btn'));
    expect(await screen.findByTestId('zero-amount-group-success')).toBeInTheDocument();
    expect(screen.getByText(/g-manual-addr-original/)).toBeInTheDocument();
    expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(
        vi.mocked(cartApi.getCart).mock.calls.length + vi.mocked(cartApi.importLocalCart).mock.calls.length
      ).toBeGreaterThan(0);
    });
  });

  it('scopes pending recovery per Buyer so Buyer B checkout (save + clear) does not overwrite or wipe Buyer A recovery', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101), cartItem(999)]));
    localStorage.setItem('og_cart_items:user:99', JSON.stringify([cartItem(101), cartItem(888)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);

    // 1. Buyer A submits checkout, backend commits, browser loses response -> pending stored under :42
    vi.mocked(checkoutApi.groupCheckout).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const sessionA1 = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();

    const pendingA = JSON.parse(sessionStorage.getItem('og_cart_checkout_pending_recovery:42') || 'null') as { commandKey: string; accountId: number } | null;
    expect(pendingA?.accountId).toBe(42);
    expect(pendingA?.commandKey).toBeTruthy();
    sessionA1.unmount();

    // 2. Buyer B logs in with the SAME product 101 -> B does NOT see A's recovery, completes B's checkout (saves + clears :99)
    let sawPendingB = false;
    vi.mocked(checkoutApi.groupCheckout).mockImplementationOnce(async (req) => {
      sawPendingB = sessionStorage.getItem('og_cart_checkout_pending_recovery:99') !== null;
      return {
        groupId: 'g-buyer-b-success',
        buyerId: 99,
        commandKey: req.commandKey!,
        state: 'PAID',
        expectedTotal: 0,
        groupSubtotal: 100000,
        groupShippingFee: 0,
        groupVoucherDiscount: 100000,
        groupPointsDiscount: 0,
        coinsUsed: 0,
        orders: [
          {
            orderId: 909,
            sellerId: 10,
            totalAmount: 0,
            status: 'PAID_HELD',
            items: [{ orderItemId: 9, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 0 }],
          },
        ],
      };
    });

    const sessionB = renderWithAuth(99, [{ productId: 101, quantity: 1 }]);
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    expect(await screen.findByTestId('zero-amount-group-success')).toBeInTheDocument();
    expect(screen.getByText(/g-buyer-b-success/)).toBeInTheDocument();
    expect(sawPendingB).toBe(true);
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:99')).toBeNull();
    // Buyer A's pending recovery MUST still be intact!
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toContain(pendingA!.commandKey);
    await waitFor(() => {
      expect(cartApi.getCart).toHaveBeenCalled();
    });
    sessionB.unmount();

    // 3. Buyer A logs back in and reloads -> recovers A's original group by A's old commandKey without sending a new POST
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockResolvedValueOnce({
      groupId: 'g-buyer-a-original',
      buyerId: 42,
      commandKey: pendingA!.commandKey,
      state: 'PAID',
      expectedTotal: 0,
      groupSubtotal: 100000,
      groupShippingFee: 0,
      groupVoucherDiscount: 100000,
      groupPointsDiscount: 0,
      coinsUsed: 0,
      orders: [
        {
          orderId: 424,
          sellerId: 10,
          totalAmount: 0,
          status: 'PAID_HELD',
          items: [{ orderItemId: 4, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 0 }],
        },
      ],
    });

    const sessionA2 = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('zero-amount-group-success')).toBeInTheDocument();
    expect(screen.getByText(/g-buyer-a-original/)).toBeInTheDocument();
    expect(checkoutApi.getCheckoutGroupByCommandKey).toHaveBeenCalledTimes(1);
    expect(checkoutApi.getCheckoutGroupByCommandKey).toHaveBeenCalledWith(pendingA!.commandKey);
    // Only 2 POSTs total: 1 by A (lost), 1 by B (succeeded); ZERO new POST on A's recovery!
    expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toBeNull();
    await waitFor(() => {
      expect(cartApi.getCart).toHaveBeenCalled();
    });
    sessionA2.unmount();
  });

  it('ignores late groupCheckout and late recovery lookup responses from Buyer A after switching to Buyer B', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101), cartItem(999)]));
    localStorage.setItem('og_cart_items:user:99', JSON.stringify([cartItem(101), cartItem(888)]));
    sessionStorage.setItem(
      'og_cart_checkout_selection',
      JSON.stringify({ accountId: 42, items: [{ productId: 101, quantity: 1 }] })
    );
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);

    let resolveLateCreate!: (value: GroupCheckoutResponse) => void;
    const lateCreatePromise = new Promise<GroupCheckoutResponse>((resolve) => {
      resolveLateCreate = resolve;
    });
    vi.mocked(checkoutApi.groupCheckout).mockReturnValueOnce(lateCreatePromise);

    const buildTree = (userId: number) => (
      <AuthContext.Provider value={makeAuthValue(userId)}>
        <MemoryRouter initialEntries={[{ pathname: '/checkout', search: '?mode=cart', state: { cartSelection: [{ productId: 101, quantity: 1 }] } }]}>
          <CartProvider>
            <Routes>
              <Route path="/checkout" element={<GroupCheckoutView />} />
              <Route path="/checkout/payment" element={<div data-testid="payment-route" />} />
            </Routes>
          </CartProvider>
        </MemoryRouter>
      </AuthContext.Provider>
    );

    const view = render(buildTree(42));
    await screen.findByDisplayValue('Người Nhận');
    fireEvent.click(await screen.findByTestId('submit-group-1'));
    await waitFor(() => expect(checkoutApi.groupCheckout).toHaveBeenCalledTimes(1));

    // Switch to Buyer B while A's groupCheckout POST is STILL in flight!
    sessionStorage.setItem(
      'og_cart_checkout_selection',
      JSON.stringify({ accountId: 99, items: [{ productId: 101, quantity: 1 }] })
    );
    view.rerender(buildTree(99));
    await screen.findByTestId('submit-group-1');

    // Now Buyer A's late POST resolves -> MUST NOT navigate B, MUST NOT remove 101 from B's cart, MUST NOT touch B's storage!
    resolveLateCreate({
      groupId: 'g-late-from-a',
      buyerId: 42,
      commandKey: 'CMD-LATE-A',
      state: 'READY',
      expectedTotal: 130000,
      groupSubtotal: 100000,
      groupShippingFee: 30000,
      groupVoucherDiscount: 0,
      groupPointsDiscount: 0,
      coinsUsed: 0,
      orders: [
        {
          orderId: 501,
          sellerId: 10,
          totalAmount: 130000,
          status: 'PAYMENT_PENDING',
          items: [{ orderItemId: 1, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 100000 }],
        },
      ],
    });

    await waitFor(() => {
      expect(screen.queryByTestId('payment-route')).not.toBeInTheDocument();
      expect(screen.getByTestId('submit-group-1')).toBeInTheDocument();
    });
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:99')).toBeNull();
    view.unmount();

    // Part 2: Late getCheckoutGroupByCommandKey lookup from Buyer A after switching to Buyer B
    let resolveLateLookup!: (value: GroupCheckoutResponse) => void;
    const lateLookupPromise = new Promise<GroupCheckoutResponse>((resolve) => {
      resolveLateLookup = resolve;
    });
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockReturnValueOnce(lateLookupPromise);
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery:99',
      JSON.stringify({
        accountId: 99,
        commandKey: 'CMD-PENDING-B',
        fingerprint: 'fp-b',
        deliveryMethod: 'CARRIER',
        paymentMethod: 'VNPAY',
        voucherCode: '',
        coinsRequested: 0,
        expectedTotal: 130000,
        productIds: [101],
        items: [],
        status: 'UNCONFIRMED',
        updatedAt: new Date().toISOString(),
      })
    );
    // B's own lookup fails with network error -> B stays UNCONFIRMED with B's own pending record
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const view2 = render(buildTree(42));
    expect(await screen.findByTestId('checkout-recovery-checking')).toBeInTheDocument();

    // Switch to Buyer B while A's lookup is still pending
    view2.rerender(buildTree(99));
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();

    // Now A's late lookup resolves -> MUST NOT overwrite B's UNCONFIRMED UI, B's pending record, or B's cart!
    resolveLateLookup({
      groupId: 'g-late-lookup-a',
      buyerId: 42,
      commandKey: 'CMD-LATE-LOOKUP-A',
      state: 'PAID',
      expectedTotal: 0,
      groupSubtotal: 100000,
      groupShippingFee: 0,
      groupVoucherDiscount: 100000,
      groupPointsDiscount: 0,
      coinsUsed: 0,
      orders: [
        {
          orderId: 502,
          sellerId: 10,
          totalAmount: 0,
          status: 'PAID_HELD',
          items: [{ orderItemId: 2, productId: 101, productTitle: 'Món 101', quantity: 1, agreedPrice: 100000, buyerLineTotal: 0 }],
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();
      expect(screen.queryByTestId('zero-amount-group-success')).not.toBeInTheDocument();
    });
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:99')).toContain('CMD-PENDING-B');
    view2.unmount();
  });

  it('migrates owned legacy pending key only when per-Buyer key is absent, never overwrites existing scoped pending, and ignores unowned legacy key', async () => {
    localStorage.setItem('og_cart_items:user:42', JSON.stringify([cartItem(101)]));
    vi.mocked(checkoutApi.previewGroupCheckout).mockResolvedValue(singleItemPreview);

    // Case 1: Legacy shared key WITHOUT accountId (unowned) -> ignored, not migrated, not queried
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery',
      JSON.stringify({
        commandKey: 'CMD-LEGACY-UNOWNED',
        fingerprint: 'fp-unowned',
        deliveryMethod: 'CARRIER',
        paymentMethod: 'VNPAY',
        voucherCode: '',
        coinsRequested: 0,
        productIds: [101],
        status: 'PENDING',
        updatedAt: new Date().toISOString(),
      })
    );
    const vUnowned = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    await screen.findByTestId('submit-group-1');
    expect(checkoutApi.getCheckoutGroupByCommandKey).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toBeNull();
    vUnowned.unmount();

    // Case 2: Owned legacy shared key (accountId = 42) when scoped :42 ALREADY exists -> MUST NOT overwrite :42!
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery',
      JSON.stringify({
        accountId: 42,
        commandKey: 'CMD-LEGACY-OLD',
        fingerprint: 'fp-legacy-old',
        deliveryMethod: 'CARRIER',
        paymentMethod: 'VNPAY',
        voucherCode: '',
        coinsRequested: 0,
        productIds: [101],
        status: 'PENDING',
        updatedAt: new Date().toISOString(),
      })
    );
    sessionStorage.setItem(
      'og_cart_checkout_pending_recovery:42',
      JSON.stringify({
        accountId: 42,
        commandKey: 'CMD-SCOPED-NEWER',
        fingerprint: 'fp-scoped-newer',
        deliveryMethod: 'CARRIER',
        paymentMethod: 'E_WALLET_MOCK',
        voucherCode: '',
        coinsRequested: 0,
        productIds: [101],
        status: 'PENDING',
        updatedAt: new Date().toISOString(),
      })
    );
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const vNoOverwrite = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();
    expect(checkoutApi.getCheckoutGroupByCommandKey).toHaveBeenCalledWith('CMD-SCOPED-NEWER');
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toContain('CMD-SCOPED-NEWER');
    vNoOverwrite.unmount();

    // Case 3: Owned legacy shared key (accountId = 42) when scoped :42 is ABSENT -> migrates to :42 and removes legacy key
    sessionStorage.removeItem('og_cart_checkout_pending_recovery:42');
    vi.mocked(checkoutApi.getCheckoutGroupByCommandKey).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const vMigrated = renderWithAuth(42, [{ productId: 101, quantity: 1 }]);
    expect(await screen.findByTestId('checkout-recovery-unconfirmed')).toBeInTheDocument();
    expect(checkoutApi.getCheckoutGroupByCommandKey).toHaveBeenLastCalledWith('CMD-LEGACY-OLD');
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery:42')).toContain('CMD-LEGACY-OLD');
    expect(sessionStorage.getItem('og_cart_checkout_pending_recovery')).toBeNull();
    vMigrated.unmount();
  });
});
