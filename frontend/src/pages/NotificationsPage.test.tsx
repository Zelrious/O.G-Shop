import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPage } from './NotificationsPage';
import {
  notificationApi,
  NotificationNotFoundError,
  notificationTarget,
  type NotificationItem,
  type NotificationTargetResolution,
} from '../features/notifications/notificationApi';

const actor = vi.hoisted(() => ({ userId: 1, roles: ['BUYER', 'SELLER'] }));
vi.mock('../features/auth', () => ({ useAuth: () => ({ user: actor, reloadCurrentUser: vi.fn() }) }));
vi.mock('../features/notifications/notificationApi', async original => ({
  ...await original<typeof import('../features/notifications/notificationApi')>(),
  notificationApi: { list: vi.fn(), getDetail: vi.fn(), resolveTarget: vi.fn(), read: vi.fn(), readAll: vi.fn() },
}));

const item: NotificationItem = {
  id: 1,
  type: 'LISTING_REVIEWED',
  title: 'Tin đã được duyệt',
  content: 'Phí còn phải trả: 10.000 đồng.',
  read: false,
  createdAt: '2026-10-12T02:00:00Z',
  destination: 'SELLER_LISTING',
  productId: 10,
};

beforeEach(() => {
  vi.resetAllMocks();
  actor.userId = 1;
  actor.roles = ['BUYER', 'SELLER'];
  vi.mocked(notificationApi.list).mockResolvedValue({
    items: [item],
    page: 0,
    size: 20,
    totalElements: 1,
    unreadCount: 1,
  });
  vi.mocked(notificationApi.resolveTarget).mockResolvedValue({
    notificationId: 1,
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

describe('Private notifications & UC60 routing', () => {
  it.each(['MARKETPLACE', 'PRODUCT_DETAIL'] as const)('UC37 routes %s notices to search without an incorrect eKYC action', async destination => {
    vi.mocked(notificationApi.list).mockResolvedValue({ page: 0, size: 20, totalElements: 1, unreadCount: 1,
      items: [{ ...item, id: 371, type: 'CART_ADD_UNAVAILABLE', title: 'Chưa thể thêm mặt hàng vào giỏ', destination,
        productId: destination === 'PRODUCT_DETAIL' ? 10 : null }] });
    vi.mocked(notificationApi.resolveTarget).mockResolvedValue({ notificationId: 371,
      status: destination === 'MARKETPLACE' ? 'ALLOWED' : 'NOT_FOUND', destination,
      referenceType: destination === 'MARKETPLACE' ? 'NONE' : 'PRODUCT', referenceId: destination === 'MARKETPLACE' ? null : 10,
      targetPath: destination === 'MARKETPLACE' ? '/marketplace' : null,
      fallbackPath: '/marketplace', nextStepPath: destination === 'PRODUCT_DETAIL' ? '/marketplace' : null,
      reason: destination === 'PRODUCT_DETAIL' ? 'Mặt hàng không còn công khai.' : null });
    function Destination() { return <output data-testid="destination-path">{useLocation().pathname}</output>; }
    render(<MemoryRouter initialEntries={['/notifications']}><Routes>
      <Route path="/notifications" element={<NotificationsPage />} /><Route path="*" element={<Destination />} />
    </Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Mở thông báo/ }));
    if (destination === 'PRODUCT_DETAIL') {
      const search = await screen.findByRole('link', { name: 'Tìm mặt hàng khác' });
      expect(search).toHaveAttribute('href', '/marketplace');
      expect(screen.queryByText('Hoàn tất xác minh eKYC')).not.toBeInTheDocument();
      fireEvent.click(search);
    }
    expect(await screen.findByTestId('destination-path')).toHaveTextContent('/marketplace');
  });
  it('maps standardized destinations with explicit typed IDs', () => {
    expect(notificationTarget(item, ['SELLER'])).toBe('/seller/listings/10/review');
    expect(notificationTarget(item, ['BUYER'])).toBeNull();
    expect(notificationTarget({ ...item, destination: 'KTV_MODERATION' }, ['KTV'])).toBe('/ktv/moderation?productId=10');
    expect(
      notificationTarget(
        { ...item, destination: 'KTV_CHAT_MODERATION', reportId: 42, productId: null },
        ['KTV']
      )
    ).toBe('/ktv/chat-moderation?reportId=42');
    expect(
      notificationTarget(
        { ...item, destination: 'KTV_ESCROW', orderId: 88, productId: null },
        ['KTV']
      )
    ).toBe('/ktv/escrow/orders/88');
    expect(
      notificationTarget(
        { ...item, destination: 'KTV_ESCROW', orderId: null, productId: null },
        ['KTV']
      )
    ).toBe('/ktv/escrow');
    expect(
      notificationTarget(
        { ...item, destination: 'KTV_ESCROW', orderId: 88, productId: null },
        ['ADMIN']
      )
    ).toBeNull();
    expect(
      notificationTarget(
        { ...item, destination: 'PRODUCT_DETAIL', productId: 55 },
        ['BUYER']
      )
    ).toBe('/products/55');
    expect(
      notificationTarget(
        { ...item, id: 7, type: 'ADMIN_BROADCAST', destination: 'ADMIN_BROADCAST', productId: null },
        ['BUYER']
      )
    ).toBe('/notifications?notificationId=7');
    expect(
      notificationTarget(
        { ...item, id: 8, type: 'CART_ITEM_OUT_OF_STOCK', destination: 'CART_ITEM', productId: 55 },
        ['BUYER']
      )
    ).toBe('/cart?highlightProductId=55');
    expect(
      notificationTarget(
        { ...item, id: 8, type: 'CART_ITEM_OUT_OF_STOCK', destination: 'CART_ITEM', productId: 55 },
        ['KTV']
      )
    ).toBeNull();
  });

  it.each(['BUYER', 'SELLER'] as const)('opens the correct order for the %s role of a dual-role account', async role => {
    const targetPath = role === 'SELLER' ? '/seller/orders/81' : '/orders/81';
    vi.mocked(notificationApi.list).mockResolvedValueOnce({
      items: [{ ...item, destination: 'ORDER_DETAIL', orderId: 81, orderRole: role }],
      page: 0,
      size: 20,
      totalElements: 1,
      unreadCount: 1,
    });
    vi.mocked(notificationApi.resolveTarget).mockResolvedValueOnce({
      notificationId: 1,
      status: 'ALLOWED',
      destination: 'ORDER_DETAIL',
      referenceType: 'ORDER',
      referenceId: 81,
      targetPath,
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: null,
    });
    function OrderDestination() {
      return <output>{useLocation().pathname}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="*" element={<OrderDestination />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: /Mở thông báo/ }));
    await screen.findByText(targetPath);
  });

  it.each(['BUYER', 'SELLER'] as const)('opens the order reviews anchor for %s when clicking a review notification', async role => {
    const targetPath = role === 'SELLER' ? '/seller/orders/81#order-reviews' : '/orders/81#order-reviews';
    vi.mocked(notificationApi.list).mockResolvedValueOnce({
      items: [
        {
          ...item,
          type: 'ORDER_REVIEW_RECEIVED',
          title: 'Bạn nhận được đánh giá 5 sao cho đơn #81',
          destination: 'ORDER_DETAIL',
          orderId: 81,
          orderRole: role,
        },
      ],
      page: 0,
      size: 20,
      totalElements: 1,
      unreadCount: 1,
    });
    vi.mocked(notificationApi.resolveTarget).mockResolvedValueOnce({
      notificationId: 1,
      status: 'ALLOWED',
      destination: 'ORDER_DETAIL',
      referenceType: 'ORDER',
      referenceId: 81,
      targetPath,
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: null,
    });
    function OrderDestination() {
      const loc = useLocation();
      return <output>{loc.pathname + loc.hash}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="*" element={<OrderDestination />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: /Mở thông báo/ }));
    await screen.findByText(targetPath);
  });

  it('opens ADMIN_BROADCAST detail inline inside UC59 even when outside page 0 via getDetail API', async () => {
    const broadcastItem: NotificationItem = {
      id: 999,
      type: 'ADMIN_BROADCAST',
      title: 'Thông báo bảo trì ngoài trang đầu',
      content: 'Hệ thống bảo trì từ 23:00 đến 23:30 (tải theo ID).',
      read: false,
      createdAt: '2026-10-12T02:00:00Z',
      destination: 'ADMIN_BROADCAST',
      productId: null,
    };
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [item],
      page: 0,
      size: 20,
      totalElements: 25,
      unreadCount: 1,
    });
    vi.mocked(notificationApi.getDetail).mockResolvedValueOnce(broadcastItem);
    render(
      <MemoryRouter initialEntries={['/notifications?notificationId=999']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
        </Routes>
      </MemoryRouter>
    );
    const detailPanel = await screen.findByRole('complementary', { name: 'Chi tiết thông báo' });
    expect(detailPanel).toHaveTextContent('Hệ thống bảo trì từ 23:00 đến 23:30 (tải theo ID).');
    expect(notificationApi.getDetail).toHaveBeenCalledWith(999, expect.any(AbortSignal));
    await waitFor(() => expect(notificationApi.read).toHaveBeenCalledWith(999));
  });

  it('shows safe error and fallback when another account opens a broadcast notificationId directly', async () => {
    vi.mocked(notificationApi.getDetail).mockRejectedValueOnce(new NotificationNotFoundError());
    render(
      <MemoryRouter initialEntries={['/notifications?notificationId=999']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('Thông báo không còn tồn tại hoặc bạn không có quyền truy cập.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Về danh sách thông báo' })).toHaveAttribute('href', '/notifications');
  });

  it('resumes pending notification via resumeNotificationId after login or eKYC and re-checks current session permissions', async () => {
    vi.mocked(notificationApi.resolveTarget).mockResolvedValueOnce({
      notificationId: 15,
      status: 'ALLOWED',
      destination: 'SELLER_LISTING',
      referenceType: 'PRODUCT',
      referenceId: 10,
      targetPath: '/seller/listings/10/review',
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: null,
    });
    render(
      <MemoryRouter initialEntries={['/notifications?resumeNotificationId=15']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/seller/listings/10/review" element={<h1>Đã tiếp tục mở UC17</h1>} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByRole('heading', { name: 'Đã tiếp tục mở UC17' })).toBeInTheDocument();
    expect(notificationApi.resolveTarget).toHaveBeenCalledWith(15, expect.any(AbortSignal));
  });

  it('blocks resumed notification safely when another user logs in or permission was lost while waiting', async () => {
    vi.mocked(notificationApi.resolveTarget).mockResolvedValueOnce({
      notificationId: 15,
      status: 'NOT_FOUND',
      destination: null,
      referenceType: null,
      referenceId: null,
      targetPath: null,
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: 'Thông báo không còn tồn tại hoặc bạn không có quyền truy cập.',
    });
    render(
      <MemoryRouter initialEntries={['/notifications?resumeNotificationId=15']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('Thông báo không còn tồn tại hoặc bạn không có quyền truy cập.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Về danh sách thông báo' })).toHaveAttribute('href', '/notifications');
  });

  it('marks notice as read when clicked directly', async () => {
    let finish!: () => void;
    vi.mocked(notificationApi.read).mockReturnValue(
      new Promise<void>(resolve => {
        finish = resolve;
      })
    );
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );
    const noticeCard = await screen.findByRole('button', { name: 'Mở thông báo: Tin đã được duyệt' });
    fireEvent.click(noticeCard);
    await waitFor(() => expect(notificationApi.read).toHaveBeenCalledWith(1));
    finish();
    await screen.findByText(/0 thông báo chưa đọc/);
  });

  it('marks all as read when button is clicked', async () => {
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );
    const markAllBtn = await screen.findByRole('button', { name: 'Đánh dấu đã đọc hết' });
    fireEvent.click(markAllBtn);
    expect(notificationApi.readAll).toHaveBeenCalledOnce();
    await screen.findByText(/0 thông báo chưa đọc/);
    expect(screen.queryByRole('button', { name: 'Đánh dấu đã đọc hết' })).not.toBeInTheDocument();
  });

  it('keeps an authorized destination available when marking read fails', async () => {
    vi.mocked(notificationApi.read).mockRejectedValue(new Error('Chưa cập nhật được trạng thái đã đọc.'));
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đã được duyệt' }));
    expect(await screen.findByText('Chưa cập nhật được trạng thái đã đọc.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mở nội dung dù chưa ghi được đã đọc' })).toHaveAttribute(
      'href',
      '/seller/listings/10/review'
    );
    expect(screen.getByText(/1 thông báo chưa đọc/)).toBeInTheDocument();
  });

  it('shows safe fallback feedback when destination is unsupported or missing reference', async () => {
    vi.mocked(notificationApi.resolveTarget).mockResolvedValueOnce({
      notificationId: 1,
      status: 'UNSUPPORTED',
      destination: 'FUTURE_DEST',
      referenceType: null,
      referenceId: null,
      targetPath: null,
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: 'Thông báo này chưa có màn hình đích phù hợp.',
    });
    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <NotificationsPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đã được duyệt' }));
    expect(await screen.findByText('Thông báo này chưa có màn hình đích phù hợp.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Về danh sách thông báo' })).toHaveAttribute('href', '/notifications');
  });

  it('ignores late target resolution when account switches while open is pending', async () => {
    let finishTarget!: (r: NotificationTargetResolution) => void;
    vi.mocked(notificationApi.resolveTarget).mockReturnValueOnce(
      new Promise(resolve => {
        finishTarget = resolve;
      })
    );
    function Dest() {
      return <h1>Đích cũ không được mở</h1>;
    }
    const { rerender } = render(
      <MemoryRouter initialEntries={['/notifications']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/seller/listings/10/review" element={<Dest />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Mở thông báo: Tin đã được duyệt' }));

    actor.userId = 2;
    vi.mocked(notificationApi.list).mockResolvedValue({ items: [], page: 0, size: 20, totalElements: 0, unreadCount: 0 });
    rerender(
      <MemoryRouter initialEntries={['/notifications']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/seller/listings/10/review" element={<Dest />} />
        </Routes>
      </MemoryRouter>
    );

    finishTarget({
      notificationId: 1,
      status: 'ALLOWED',
      destination: 'SELLER_LISTING',
      referenceType: 'PRODUCT',
      referenceId: 10,
      targetPath: '/seller/listings/10/review',
      fallbackPath: '/notifications',
      nextStepPath: null,
      reason: null,
    });

    await screen.findByText('Chưa có thông báo');
    expect(screen.queryByRole('heading', { name: 'Đích cũ không được mở' })).not.toBeInTheDocument();
    expect(notificationApi.read).not.toHaveBeenCalled();
  });

  it('has empty and retry states without pretending a failed load succeeded', async () => {
    vi.mocked(notificationApi.list)
      .mockRejectedValueOnce(new Error('Không tải được thông báo'))
      .mockResolvedValue({ items: [], page: 0, size: 20, totalElements: 0, unreadCount: 0 });
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );
    await screen.findByText('Không tải được thông báo');
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));
    await waitFor(() => expect(screen.getByText('Chưa có thông báo')).toBeInTheDocument());
  });
});
