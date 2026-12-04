import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationBell } from './NotificationBell';
import {
  notificationApi,
  NotificationAuthRequiredError,
  type NotificationPage,
  type NotificationTargetResolution,
} from './notificationApi';

const actor = vi.hoisted(() => ({ userId: 1, roles: ['SELLER'] }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: actor, reloadCurrentUser: vi.fn() }) }));
vi.mock('./notificationApi', async original => ({
  ...await original<typeof import('./notificationApi')>(),
  notificationApi: { list: vi.fn(), resolveTarget: vi.fn(), read: vi.fn(), readAll: vi.fn() },
}));

const page: NotificationPage = {
  page: 0,
  size: 6,
  totalElements: 1,
  unreadCount: 1,
  items: [
    {
      id: 9,
      type: 'LISTING',
      title: 'Tin đăng được duyệt',
      content: 'Xem kết quả kiểm duyệt',
      read: false,
      createdAt: '2026-10-13T01:00:00Z',
      destination: 'SELLER_LISTING',
      productId: 10,
    },
  ],
};

function LoginProbe() {
  const loc = useLocation();
  const state = loc.state as { notice?: string; from?: { pathname?: string; search?: string } } | null;
  const notice = state?.notice ?? '';
  const fromPath = state?.from ? `${state.from.pathname ?? ''}${state.from.search ?? ''}` : '';
  return (
    <div>
      <h1>Đăng nhập: {notice}</h1>
      <output data-testid="login-from">{fromPath}</output>
    </div>
  );
}

function App() {
  return (
    <MemoryRouter>
      <NotificationBell />
      <Routes>
        <Route path="/seller/listings/10/review" element={<h1>Kết quả kiểm duyệt</h1>} />
        <Route path="/notifications" element={<h1>Toàn bộ thông báo</h1>} />
        <Route path="/ktv/notifications" element={<h1>Thông báo KTV</h1>} />
        <Route path="/seller-verification" element={<h1>Xác minh eKYC</h1>} />
        <Route path="/cart" element={<h1>Giỏ hàng</h1>} />
        <Route path="/marketplace" element={<h1>Tìm mặt hàng khác</h1>} />
        <Route path="/login" element={<LoginProbe />} />
        <Route path="*" element={<h1>Trang đang xem</h1>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  actor.userId = 1;
  actor.roles = ['SELLER'];
  vi.mocked(notificationApi.list).mockResolvedValue(page);
  vi.mocked(notificationApi.resolveTarget).mockResolvedValue({
    notificationId: 9,
    status: 'ALLOWED',
    destination: 'SELLER_LISTING',
    referenceType: 'PRODUCT',
    referenceId: 10,
    targetPath: '/seller/listings/10/review',
    fallbackPath: '/notifications',
    nextStepPath: null,
    reason: null,
  });
  vi.mocked(notificationApi.read).mockResolvedValue();
  vi.mocked(notificationApi.readAll).mockResolvedValue();
});

describe('Notification quick menu', () => {
  it('UC37 shows search action instead of eKYC when the product is no longer accessible', async () => {
    actor.roles = ['BUYER'];
    vi.mocked(notificationApi.list).mockResolvedValue({ ...page, items: [{ ...page.items[0],
      id: 371, type: 'CART_ADD_UNAVAILABLE', title: 'Chưa thể thêm mặt hàng vào giỏ', destination: 'PRODUCT_DETAIL',
    }] });
    vi.mocked(notificationApi.resolveTarget).mockResolvedValue({ notificationId: 371, status: 'NOT_FOUND',
      destination: 'PRODUCT_DETAIL', referenceType: 'PRODUCT', referenceId: 10, targetPath: null,
      fallbackPath: '/marketplace', nextStepPath: '/marketplace', reason: 'Mặt hàng không còn công khai.' });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Chưa thể thêm mặt hàng vào giỏ' }));
    expect(await screen.findByText('Mặt hàng không còn công khai.')).toBeInTheDocument();
    expect(screen.queryByText('Hoàn tất xác minh eKYC')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Tìm mặt hàng khác' }));
    expect(await screen.findByRole('heading', { name: 'Tìm mặt hàng khác' })).toBeInTheDocument();
  });
  it('reads the notice and opens its authorized destination', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đăng được duyệt' }));
    expect(await screen.findByRole('heading', { name: 'Kết quả kiểm duyệt' })).toBeInTheDocument();
    expect(notificationApi.resolveTarget).toHaveBeenCalledWith(9, expect.any(AbortSignal));
    expect(notificationApi.read).toHaveBeenCalledWith(9);
    expect(screen.queryByRole('dialog', { name: 'Thông báo' })).not.toBeInTheDocument();
  });

  it('provides top action bar with view all link and mark all read button', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    const viewAllLink = await screen.findByRole('link', { name: /Xem toàn bộ/ });
    expect(viewAllLink).toHaveAttribute('href', '/notifications');
    const markAllBtn = screen.getByRole('button', { name: 'Đánh dấu đã xem' });
    fireEvent.click(markAllBtn);
    expect(notificationApi.readAll).toHaveBeenCalledOnce();
  });

  it('keeps the menu and badge on read failure and offers an explicit fallback', async () => {
    vi.mocked(notificationApi.read).mockRejectedValue(new Error('Không ghi được đã đọc'));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đăng được duyệt' }));
    expect(await screen.findByText('Không ghi được đã đọc')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Trang đang xem' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thông báo, 1 chưa đọc' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mở nội dung dù chưa ghi được đã đọc' }));
    expect(await screen.findByRole('heading', { name: 'Kết quả kiểm duyệt' })).toBeInTheDocument();
  });

  it('shows safe reason and role-aware UC59 fallback when target is deleted or forbidden', async () => {
    actor.roles = ['KTV'];
    vi.mocked(notificationApi.resolveTarget).mockResolvedValue({
      notificationId: 9,
      status: 'NOT_FOUND',
      destination: 'KTV_CHAT_MODERATION',
      referenceType: 'CHAT_REPORT',
      referenceId: 55,
      targetPath: null,
      fallbackPath: '/ktv/notifications',
      nextStepPath: null,
      reason: 'Hồ sơ kiểm duyệt tin nhắn không còn tồn tại.',
    });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đăng được duyệt' }));
    expect(await screen.findByText('Hồ sơ kiểm duyệt tin nhắn không còn tồn tại.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Về danh sách thông báo' })).toHaveAttribute('href', '/ktv/notifications');
  });

  it('guides to eKYC with resumeNotificationId when backend reports REQUIRES_EKYC', async () => {
    vi.mocked(notificationApi.resolveTarget).mockResolvedValue({
      notificationId: 9,
      status: 'REQUIRES_EKYC',
      destination: 'SELLER_LISTING',
      referenceType: 'PRODUCT',
      referenceId: 10,
      targetPath: null,
      fallbackPath: '/notifications',
      nextStepPath: '/seller-verification?resumeNotificationId=9',
      reason: 'Bạn cần hoàn tất eKYC Người bán để mở tin đăng.',
    });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đăng được duyệt' }));
    expect(await screen.findByText('Bạn cần hoàn tất eKYC Người bán để mở tin đăng.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hoàn tất xác minh eKYC' })).toHaveAttribute(
      'href',
      '/seller-verification?resumeNotificationId=9'
    );
  });

  it('redirects to login preserving resumeNotificationId when resolveTarget returns 401', async () => {
    vi.mocked(notificationApi.resolveTarget).mockRejectedValue(new NotificationAuthRequiredError());
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đăng được duyệt' }));
    expect(await screen.findByRole('heading', { name: /Đăng nhập:/ })).toBeInTheDocument();
    expect(screen.getByTestId('login-from')).toHaveTextContent('/notifications?resumeNotificationId=9');
  });

  it('closes with Escape and restores focus to the bell', () => {
    render(<App />);
    const bell = screen.getByRole('button', { name: /^Thông báo/ });
    fireEvent.click(bell);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Thông báo' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Thông báo' })).not.toBeInTheDocument();
    expect(bell).toHaveFocus();
  });

  it('ignores a late inbox result from the previous account', async () => {
    let oldResult!: (result: NotificationPage) => void;
    vi.mocked(notificationApi.list).mockReturnValueOnce(new Promise(resolve => { oldResult = resolve; }));
    const { rerender } = render(<App />);
    actor.userId = 8;
    vi.mocked(notificationApi.list).mockResolvedValue({ ...page, items: [], unreadCount: 0 });
    rerender(<App />);
    oldResult(page);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    await waitFor(() => expect(screen.getByText('Chưa có thông báo')).toBeInTheDocument());
    expect(screen.queryByText('Tin đăng được duyệt')).not.toBeInTheDocument();
  });

  it('ignores a late resolveTarget result after switching accounts', async () => {
    let resolveOldTarget!: (result: NotificationTargetResolution) => void;
    vi.mocked(notificationApi.resolveTarget).mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldTarget = resolve;
      })
    );
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đăng được duyệt' }));

    actor.userId = 2;
    vi.mocked(notificationApi.list).mockResolvedValue({ ...page, items: [], unreadCount: 0 });
    rerender(<App />);

    resolveOldTarget({
      notificationId: 9,
      status: 'ALLOWED',
      destination: 'SELLER_LISTING',
      referenceType: 'PRODUCT',
      referenceId: 10,
      targetPath: '/seller/listings/10/review',
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: null,
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Trang đang xem' })).toBeInTheDocument();
    });
    expect(notificationApi.read).not.toHaveBeenCalled();
  });

  it('UC36: opens viewable CART_ITEM notice to /cart?highlightProductId and renders Quay lại giỏ hàng for hidden/blocked fallback', async () => {
    actor.roles = ['BUYER'];
    vi.mocked(notificationApi.list).mockResolvedValue({
      page: 0,
      size: 6,
      totalElements: 2,
      unreadCount: 2,
      items: [
        {
          id: 361,
          type: 'CART_ITEM_OUT_OF_STOCK',
          title: 'Sản phẩm trong giỏ hàng đã hết',
          content: 'Sản phẩm "Máy ảnh cổ" đã hết hàng.',
          read: false,
          createdAt: '2026-10-13T01:00:00Z',
          destination: 'CART_ITEM',
          productId: 77,
        },
        {
          id: 362,
          type: 'CART_ITEM_UNAVAILABLE',
          title: 'Sản phẩm trong giỏ hàng đã ngừng hiển thị',
          content: 'Sản phẩm "Đài cổ" đã bị ẩn.',
          read: false,
          createdAt: '2026-10-13T01:05:00Z',
          destination: 'CART_ITEM',
          productId: 78,
        },
      ],
    });
    vi.mocked(notificationApi.resolveTarget)
      .mockResolvedValueOnce({
        notificationId: 362,
        status: 'NOT_FOUND',
        destination: 'CART_ITEM',
        referenceType: 'PRODUCT',
        referenceId: 78,
        targetPath: null,
        fallbackPath: '/notifications',
        nextStepPath: '/cart',
        reason: 'Sản phẩm không còn hiển thị. Bạn có thể quay lại giỏ hàng để cập nhật hoặc xóa món này.',
      })
      .mockResolvedValueOnce({
        notificationId: 361,
        status: 'ALLOWED',
        destination: 'CART_ITEM',
        referenceType: 'PRODUCT',
        referenceId: 77,
        targetPath: '/cart?highlightProductId=77',
        fallbackPath: '/notifications',
        nextStepPath: null,
        reason: null,
      });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Sản phẩm trong giỏ hàng đã ngừng hiển thị' }));
    expect(
      await screen.findByText('Sản phẩm không còn hiển thị. Bạn có thể quay lại giỏ hàng để cập nhật hoặc xóa món này.')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Quay lại giỏ hàng' })).toHaveAttribute('href', '/cart');

    fireEvent.click(screen.getByRole('button', { name: 'Mở thông báo: Sản phẩm trong giỏ hàng đã hết' }));
    expect(await screen.findByRole('heading', { name: 'Giỏ hàng' })).toBeInTheDocument();
  });
});
