import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CartProvider } from '../../../shared/context';
import { GroupCheckoutView } from './GroupCheckoutView';
import { checkoutApi, GroupCheckoutPreviewResponse, GroupCheckoutResponse } from '../checkoutApi';

vi.mock('../checkoutApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../checkoutApi')>();
  return {
    ...actual,
    checkoutApi: {
      ...actual.checkoutApi,
      previewGroupCheckout: vi.fn(),
      groupCheckout: vi.fn(),
    },
  };
});

describe('GroupCheckoutView (PR1 Multi-Item Cart Checkout)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('displays price/stock/eKYC issues, requires reconfirmation, and removes only ordered items on 0-VND success', async () => {
    localStorage.setItem(
      'og_cart_items',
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

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId('zero-amount-group-success')).toBeInTheDocument();
    });

    // Verify ONLY 101 & 102 were removed from cart, while unselected 999 remains
    const remainingCart = JSON.parse(localStorage.getItem('og_cart_items') || '[]') as Array<{ productId: number }>;
    expect(remainingCart.map((i) => i.productId)).toEqual([999]);
  });
});

