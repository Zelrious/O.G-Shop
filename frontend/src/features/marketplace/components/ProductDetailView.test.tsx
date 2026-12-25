import type { ComponentProps } from 'react';
import { ChatContext } from '../../chat-offer/chatContext';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../../auth/context';
import type { AuthContextType, UserPrincipal } from '../../auth/types';
import { CartProvider, CART_IMPORTED_PREFIX } from '../../../shared/context/CartContext';
import { cartApi, type ServerCartResponse } from '../../cart/cartApi';
import { ProductDetailView } from './ProductDetailView';
import type { ProductDetail } from '../types';

vi.mock('../../cart/cartApi', async () => {
  const actual = await vi.importActual<typeof import('../../cart/cartApi')>('../../cart/cartApi');
  return { ...actual, cartApi: { ...actual.cartApi, getCart: vi.fn(), addItem: vi.fn() } };
});
vi.mock('../../seller/publicSellerApi', () => ({ publicSellerApi: {
  getPublicProfile: vi.fn().mockRejectedValue(new Error('No profile fixture')),
  getPublicReviews: vi.fn().mockResolvedValue({ content: [], totalPages: 0, totalElements: 0 }),
} }));

const product: ProductDetail = {
  productId: 101, title: 'UC37 Máy ảnh phim', description: 'Máy ảnh kiểm thử', listedPrice: 250000,
  currency: 'VND', condition: 'GOOD', usageDuration: null, defects: null, repairHistory: null,
  includedAccessories: null, location: 'Hà Nội', thumbnailUrl: null,
  category: { categoryId: 1, categoryName: 'Máy ảnh', slug: 'cameras', description: '', displayOrder: 0 },
  seller: { sellerId: 99, displayName: 'Seller kiểm thử', trustLabel: 'Tốt' }, media: [],
  createdAt: '2026-12-01T00:00:00Z', returnAllowed: true, quantityAvailable: 1,
};
const emptyCart = (owner: number): ServerCartResponse => ({
  cartId: null, ownerUserId: owner, cartVersion: 0, totalItems: 0, totalQuantity: 0,
  referenceTotalAmount: 0, replayed: false, updatedAt: null, items: [],
});
function auth(id: number): AuthContextType {
  const user: UserPrincipal = { userId: id, email: `buyer${id}@test.local`, fullName: `Buyer ${id}`, roles: ['BUYER'],
    createdAt: '2026-12-01T00:00:00Z', sellerApprovalRequired: false, verifiedSeller: false };
  return { user, isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), register: vi.fn(),
    verifyRegistration: vi.fn(), reloadCurrentUser: vi.fn() };
}
function App({ buyer = 1, detail = product }: { buyer?: number; detail?: ProductDetail }) {
  return <AuthContext.Provider value={auth(buyer)}><MemoryRouter><CartProvider>
    <ProductDetailView product={detail} />
  </CartProvider></MemoryRouter></AuthContext.Provider>;
}

describe('TASK-0158 seller suspended while re-verifying identity', () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem(`${CART_IMPORTED_PREFIX}1`, 'fixture');
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
  });

  it('explains the pause and disables add-to-cart and buy-now', async () => {
    render(<App detail={{ ...product, sellerSuspended: true }} />);
    expect(await screen.findByText(/Người bán đang tạm ngưng bán để xác thực lại danh tính/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thêm vào giỏ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mua ngay' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Gửi đề nghị' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    expect(cartApi.addItem).not.toHaveBeenCalled();
  });

  it('shows no pause notice for an active seller', () => {
    render(<App />);
    expect(screen.queryByText(/tạm ngưng bán/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mua ngay' })).toBeEnabled();
  });
});

describe('Số lượng còn lại trên trang chi tiết', () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem(`${CART_IMPORTED_PREFIX}1`, 'fixture');
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
  });

  it('báo đúng số còn lại, không cho tăng quá số đó và thêm vào giỏ đúng số đã chọn', async () => {
    vi.mocked(cartApi.addItem).mockResolvedValue(emptyCart(1));
    const { rerender } = render(<App detail={{ ...product, quantityAvailable: 3 }} />);
    expect(screen.getByText('Còn 3 món')).toBeInTheDocument();
    const plus = screen.getByRole('button', { name: /^Tăng số lượng/ });
    fireEvent.click(plus); fireEvent.click(plus);
    expect(plus).toBeDisabled();
    fireEvent.click(plus);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    await waitFor(() => expect(cartApi.addItem).toHaveBeenCalledWith(expect.objectContaining({ quantity: 3 })));

    // Có người mua bớt: số đã chọn giảm theo.
    rerender(<App detail={{ ...product, quantityAvailable: 2 }} />);
    expect(screen.getByText('Còn 2 món')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: /^Số lượng/ })).getByText('2')).toBeInTheDocument();
  });

  it('chỉ còn 1 món thì không có nút tăng giảm', () => {
    render(<App />);
    expect(screen.getByText('Chỉ còn 1 món')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Tăng số lượng/ })).not.toBeInTheDocument();
  });
});

describe('Lối vào cửa hàng từ trang chi tiết', () => {
  it('ảnh và tên người bán đều dẫn tới trang cửa hàng', () => {
    localStorage.setItem(`${CART_IMPORTED_PREFIX}1`, 'fixture');
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
    render(<App />);
    const link = screen.getByRole('link', { name: 'Cửa hàng của Seller kiểm thử' });
    expect(link).toHaveAttribute('href', '/sellers/99');
    expect(within(link).getByText('Seller kiểm thử')).toBeInTheDocument();
  });
});

describe('Đề nghị giá từ trang chi tiết', () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem(`${CART_IMPORTED_PREFIX}1`, 'fixture');
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
  });

  it('chuyển đúng mức giá đã kéo sang khung nhắn tin', () => {
    const open = vi.fn();
    render(<AuthContext.Provider value={auth(1)}><MemoryRouter><CartProvider>
      <ChatContext.Provider value={{ enabled: true, open } as unknown as ComponentProps<typeof ChatContext.Provider>['value']}>
        <ProductDetailView product={product} />
      </ChatContext.Provider>
    </CartProvider></MemoryRouter></AuthContext.Provider>);
    const slider = screen.getByRole('slider', { name: 'Giá bạn đề nghị' });
    fireEvent.change(slider, { target: { value: slider.getAttribute('min') } });
    const chosen = Number((slider as HTMLInputElement).value);
    expect(chosen).toBeLessThan(product.listedPrice);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
    expect(open).toHaveBeenCalledWith({ productId: 101, offer: true, offerPrice: chosen });
  });
});

describe('UC37 product add feedback with real CartProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem(`${CART_IMPORTED_PREFIX}1`, 'fixture');
    localStorage.setItem(`${CART_IMPORTED_PREFIX}2`, 'fixture');
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
  });

  it('renders confirmed stock failure as an alert with search action, never a success toast', async () => {
    vi.mocked(cartApi.addItem).mockRejectedValue(Object.assign(new Error('Mặt hàng đã hết số lượng khả dụng.'), { status: 409 }));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    const error = await screen.findByTestId('add-to-cart-error');
    expect(error).toHaveAttribute('role', 'alert');
    expect(error).toHaveTextContent('Mặt hàng đã hết số lượng khả dụng.');
    expect(within(error).getByRole('link', { name: 'Tìm mặt hàng khác' })).toHaveAttribute('href', '/marketplace');
    expect(screen.queryByTestId('add-to-cart-success')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại thao tác thêm giỏ' })).not.toBeInTheDocument();
  });

  it('retries a lost response with the same commandKey and displays the committed rejection without false success', async () => {
    vi.mocked(cartApi.addItem).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('Mặt hàng đang được giữ.'), { status: 409 }));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại thao tác thêm giỏ' }));
    await waitFor(() => expect(cartApi.addItem).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(cartApi.addItem).mock.calls;
    expect(calls[1][0]).toEqual(calls[0][0]);
    expect(await screen.findByTestId('add-to-cart-error')).toHaveTextContent('Mặt hàng đang được giữ.');
    expect(screen.queryByTestId('add-to-cart-success')).not.toBeInTheDocument();
  });

  it('does not label a network error as sold out and retains a retry action', async () => {
    vi.mocked(cartApi.addItem).mockRejectedValue(new TypeError('Chưa kết nối được máy chủ.'));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    expect(await screen.findByTestId('add-to-cart-error')).toHaveTextContent('Chưa thể xác nhận kết quả thêm giỏ do mất kết nối.');
    expect(screen.getByTestId('add-to-cart-error')).not.toHaveTextContent(/hết hàng|đã bán/i);
    expect(screen.getByRole('button', { name: 'Thử lại thao tác thêm giỏ' })).toBeEnabled();
  });

  it('hides old owner error/retry and ignores their late response across A → B → A', async () => {
    let rejectOld: (reason: Error) => void = () => {};
    vi.mocked(cartApi.addItem).mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }));
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(2));
    view.rerender(<App buyer={2} />);
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
    view.rerender(<App buyer={1} />);
    await act(async () => rejectOld(new Error('Private old Buyer attempt')));
    expect(screen.queryByText('Private old Buyer attempt')).not.toBeInTheDocument();
    expect(screen.queryByTestId('add-to-cart-error')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại thao tác thêm giỏ' })).not.toBeInTheDocument();
  });
});

describe('TASK-0155 sold-out listing stays viewable', () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem(`${CART_IMPORTED_PREFIX}1`, 'fixture');
    vi.mocked(cartApi.getCart).mockResolvedValue(emptyCart(1));
  });

  it('labels a sold-out listing and disables add-to-cart, buy-now and offer while chat stays available', () => {
    render(<App detail={{ ...product, soldOut: true, quantityAvailable: 0 }} />);
    expect(screen.getByTestId('product-detail-sold-out')).toHaveTextContent('Hết hàng');
    expect(screen.getByRole('status')).toHaveTextContent('Món này đã hết hàng.');
    expect(screen.getByRole('button', { name: 'Thêm vào giỏ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mua ngay' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Gửi đề nghị' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Nhắn người bán' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    expect(cartApi.addItem).not.toHaveBeenCalled();
  });

  it('keeps purchase actions enabled for an available listing', () => {
    render(<App detail={{ ...product, soldOut: false }} />);
    expect(screen.queryByTestId('product-detail-sold-out')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thêm vào giỏ' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Mua ngay' })).toBeEnabled();
  });
});
