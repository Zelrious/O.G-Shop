import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ListingForm } from './components/ListingForm';
import { SellerListingItem } from './components/SellerListingItem';
import { SellerListingsPage } from '../../pages/SellerListingsPage';
import { listingApi } from './listingApi';
import { AuthContext } from '../auth/context';
import { AuthContextType, UserPrincipal } from '../auth/types';
import { Category } from '../marketplace/types';
import { SellerProductDetail, SellerProductSummary } from './types';

vi.mock('./listingApi', () => ({
  listingApi: {
    getSellerProducts: vi.fn(),
    getSellerProduct: vi.fn(),
    createProduct: vi.fn(),
    updateProduct: vi.fn(),
    publishProduct: vi.fn(),
    submitProduct: vi.fn(),
    uploadMedia: vi.fn(),
    deleteMedia: vi.fn(),
    hideProduct: vi.fn(),
  },
}));

const mockCategories: Category[] = [
  {
    categoryId: 1,
    categoryName: 'Điện tử',
    slug: 'electronics',
    description: 'Thiết bị điện tử',
    displayOrder: 1,
  },
];

const mockSellerProduct: SellerProductSummary = {
  productId: 201,
  title: 'Bàn phím cơ Custom Akko',
  listedPrice: 1200000,
  currency: 'VND',
  status: 'DRAFT',
  condition: 'GOOD',
  location: 'Hà Nội',
  thumbnailUrl: null,
  category: mockCategories[0],
  version: 0,
  createdAt: '2026-09-20T11:00:00Z',
  updatedAt: '2026-09-20T11:00:00Z',
};

const createMockAuth = (user: UserPrincipal | null): AuthContextType => ({
  user,
  isAuthenticated: !!user,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  verifyRegistration: vi.fn(),
  logout: vi.fn(),
  reloadCurrentUser: vi.fn().mockResolvedValue(undefined),
});

describe('ListingForm Component', () => {
  it('validates required fields and rejects invalid submissions', async () => {
    const handleSubmit = vi.fn();

    render(
      <ListingForm
        categories={mockCategories}
        onSubmit={handleSubmit}
        isSubmitting={false}
      />
    );

    const submitBtn = screen.getByRole('button', { name: /Lưu tin đăng/i });
    fireEvent.click(submitBtn);

    expect(await screen.findByText(/Vui lòng nhập tiêu đề tin đăng/i)).toBeInTheDocument();
    expect(screen.getByText(/Vui lòng chọn ít nhất một danh mục sản phẩm/i)).toBeInTheDocument();
    expect(screen.getByText(/Giá niêm yết phải lớn hơn 0/i)).toBeInTheDocument();
    expect(handleSubmit).not.toHaveBeenCalled();
  });

  it('submits valid data and prevents double submit when isSubmitting is true', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <ListingForm
        categories={mockCategories}
        onSubmit={handleSubmit}
        isSubmitting={false}
      />
    );

    fireEvent.change(screen.getByLabelText(/Tiêu đề tin đăng/i), {
      target: { value: 'Sony WH-1000XM4 tai nghe chống ồn' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: mockCategories[0].categoryName }));
    fireEvent.change(screen.getByLabelText(/Tình trạng máy/i), {
      target: { value: 'LIKE_NEW' },
    });
    fireEvent.change(screen.getByLabelText(/Giá niêm yết/i), {
      target: { value: '4500000' },
    });
    fireEvent.change(screen.getByLabelText(/Nội dung bài đăng/i), {
      target: { value: 'Tai nghe ít dùng, còn đủ hộp và cáp sạc.' },
    });

    const submitBtn = screen.getByRole('button', { name: /Lưu tin đăng/i });
    fireEvent.click(submitBtn);

    expect(handleSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Sony WH-1000XM4 tai nghe chống ồn',
        categoryIds: [1],
        condition: 'LIKE_NEW',
        listedPrice: 4500000,
        description: 'Tai nghe ít dùng, còn đủ hộp và cáp sạc.',
      })
    );

    // When isSubmitting is true, the button is disabled
    rerender(
      <ListingForm
        categories={mockCategories}
        onSubmit={handleSubmit}
        isSubmitting={true}
      />
    );

    expect(screen.getByRole('button', { name: /Đang lưu/i })).toBeDisabled();
  });
});

describe('SellerListingItem Component', () => {
  it('consolidates edit and submit actions into the 3-dot action menu for DRAFT listings', () => {
    const handlePublish = vi.fn();
    const handleHide = vi.fn();
    const handleSubmitForReview = vi.fn();

    render(
      <MemoryRouter>
        <SellerListingItem
          product={mockSellerProduct}
          onPublish={handlePublish}
          onHide={handleHide}
          onSubmitForReview={handleSubmitForReview}
          isActionLoading={false}
        />
      </MemoryRouter>
    );

    expect(screen.getByText('Bản nháp')).toBeInTheDocument();
    // Standalone action buttons are consolidated into the 3-dot menu
    expect(screen.queryByRole('link', { name: /^Sửa$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Xem$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Thao tác cho Bàn phím cơ Custom Akko/i }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /Gửi duyệt/i })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Sửa tin đăng/i })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Kết quả kiểm duyệt/i })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Đăng lại/i })).not.toBeInTheDocument();
  });
});

describe('SellerListingsPage Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders upgrade explanation and CTA when user is not a SELLER', () => {
    const buyerAuth = createMockAuth({
      userId: 1,
      email: 'buyer@ogshop.com',
      fullName: 'Buyer Only',
      roles: ['BUYER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    render(
      <AuthContext.Provider value={buyerAuth}>
        <MemoryRouter>
          <SellerListingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    expect(screen.getByRole('heading', { level: 1, name: /Kích hoạt quyền Người bán/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Kích hoạt quyền Người bán ngay/i })).toBeInTheDocument();
  });

  it('renders empty listings state for seller with no products', async () => {
    const sellerAuth = createMockAuth({
      userId: 2,
      email: 'seller@ogshop.com',
      fullName: 'Valid Seller',
      roles: ['BUYER', 'SELLER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    vi.mocked(listingApi.getSellerProducts).mockResolvedValue({
      items: [],
      page: 0,
      size: 50,
      totalElements: 0,
      totalPages: 0,
      hasNext: false,
    });

    render(
      <AuthContext.Provider value={sellerAuth}>
        <MemoryRouter>
          <SellerListingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Bạn chưa có tin đăng nào/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /Đăng tin đầu tiên/i })).toBeInTheDocument();
  });

  it('enforces manual review: DRAFT submits via action menu and has no direct publish action', async () => {
    const sellerAuth = createMockAuth({
      userId: 2,
      email: 'seller@ogshop.com',
      fullName: 'Valid Seller',
      roles: ['BUYER', 'SELLER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    vi.mocked(listingApi.getSellerProducts)
      .mockResolvedValueOnce({
        items: [mockSellerProduct],
        page: 0,
        size: 50,
        totalElements: 1,
        totalPages: 1,
        hasNext: false,
      })
      .mockResolvedValueOnce({
        items: [{ ...mockSellerProduct, status: 'PENDING' }],
        page: 0,
        size: 50,
        totalElements: 1,
        totalPages: 1,
        hasNext: false,
      });

    vi.mocked(listingApi.submitProduct).mockResolvedValue({
      ...mockSellerProduct,
      status: 'PENDING',
    } as SellerProductDetail);

    render(
      <AuthContext.Provider value={sellerAuth}>
        <MemoryRouter>
          <SellerListingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Bàn phím cơ Custom Akko')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Thao tác cho Bàn phím cơ Custom Akko/i }));
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Đăng bán|Đăng lại/i })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('menuitem', { name: /Gửi duyệt/i }));

    await waitFor(() => {
      expect(listingApi.submitProduct).toHaveBeenCalledWith(201);
    });

    expect(await screen.findByText(/Đã gửi tin đăng cho KTV kiểm duyệt thành công/i)).toBeInTheDocument();
  });

  it('allows republishing a HIDDEN listing directly to ACTIVE via action menu', async () => {
    const sellerAuth = createMockAuth({
      userId: 2,
      email: 'seller@ogshop.com',
      fullName: 'Valid Seller',
      roles: ['BUYER', 'SELLER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    const hiddenProduct: SellerProductSummary = {
      ...mockSellerProduct,
      status: 'HIDDEN',
    };

    vi.mocked(listingApi.getSellerProducts)
      .mockResolvedValueOnce({
        items: [hiddenProduct],
        page: 0,
        size: 50,
        totalElements: 1,
        totalPages: 1,
        hasNext: false,
      })
      .mockResolvedValueOnce({
        items: [{ ...hiddenProduct, status: 'ACTIVE' }],
        page: 0,
        size: 50,
        totalElements: 1,
        totalPages: 1,
        hasNext: false,
      });

    vi.mocked(listingApi.publishProduct).mockResolvedValue({
      ...hiddenProduct,
      status: 'ACTIVE',
    } as SellerProductDetail);

    render(
      <AuthContext.Provider value={sellerAuth}>
        <MemoryRouter>
          <SellerListingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Bàn phím cơ Custom Akko')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Thao tác cho Bàn phím cơ Custom Akko/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Đăng lại/i }));

    await waitFor(() => {
      expect(listingApi.publishProduct).toHaveBeenCalledWith(201);
    });

    expect(await screen.findByText(/Đăng bán sản phẩm thành công/i)).toBeInTheDocument();
  });

  it('opens live listing when clicking an ACTIVE card, uses shared Select for sorting, and confirms hide via modal', async () => {
    const sellerAuth = createMockAuth({
      userId: 2,
      email: 'seller@ogshop.com',
      fullName: 'Valid Seller',
      roles: ['BUYER', 'SELLER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    const cheapActive: SellerProductSummary = {
      ...mockSellerProduct,
      productId: 301,
      title: 'Tai nghe Marshall Major IV',
      listedPrice: 900000,
      status: 'ACTIVE',
      reviewedAt: '2026-10-05T08:00:00Z',
    };
    const priceyActive: SellerProductSummary = {
      ...mockSellerProduct,
      productId: 302,
      title: 'Máy ảnh Sony A6400',
      listedPrice: 12500000,
      status: 'ACTIVE',
      reviewedAt: '2026-10-06T08:00:00Z',
    };

    vi.mocked(listingApi.getSellerProducts).mockResolvedValue({
      items: [cheapActive, priceyActive],
      page: 0,
      size: 50,
      totalElements: 2,
      totalPages: 1,
      hasNext: false,
    });
    vi.mocked(listingApi.hideProduct).mockResolvedValue({
      ...cheapActive,
      status: 'HIDDEN',
    } as SellerProductDetail);

    const { container } = render(
      <AuthContext.Provider value={sellerAuth}>
        <MemoryRouter initialEntries={['/seller/listings']}>
          <Routes>
            <Route path="/seller/listings" element={<SellerListingsPage />} />
            <Route path="/products/:productId" element={<h1>Chi tiết sản phẩm đang bán</h1>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Máy ảnh Sony A6400')).toBeInTheDocument();
    });

    // Shared Select component replaces native <select>
    expect(container.querySelector('select')).toBeNull();
    const sortTrigger = screen.getByRole('combobox', { name: /Sắp xếp tin đăng/i });
    fireEvent.click(sortTrigger);
    fireEvent.click(screen.getByRole('option', { name: 'Giá tăng dần' }));

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings[0]).toHaveTextContent('Tai nghe Marshall Major IV');
    expect(headings[1]).toHaveTextContent('Máy ảnh Sony A6400');

    // Hide action inside 3-dot menu uses theme-native ConfirmDialog
    fireEvent.click(screen.getByRole('button', { name: /Thao tác cho Tai nghe Marshall Major IV/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Ẩn tin đăng/i }));
    const confirmDialog = screen.getByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Ẩn tin đăng' }));

    await waitFor(() => {
      expect(listingApi.hideProduct).toHaveBeenCalledWith(301);
    });

    // Clicking an ACTIVE listing opens its live product page directly
    fireEvent.click(screen.getByRole('button', { name: 'Máy ảnh Sony A6400' }));
    expect(await screen.findByRole('heading', { name: 'Chi tiết sản phẩm đang bán' })).toBeInTheDocument();
  });

  it('supports search clear button and empty search recovery', async () => {
    const sellerAuth = createMockAuth({
      userId: 2,
      email: 'seller@ogshop.com',
      fullName: 'Valid Seller',
      roles: ['BUYER', 'SELLER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    vi.mocked(listingApi.getSellerProducts).mockResolvedValue({
      items: [{ ...mockSellerProduct, status: 'ACTIVE' }],
      page: 0,
      size: 50,
      totalElements: 1,
      totalPages: 1,
      hasNext: false,
    });

    render(
      <AuthContext.Provider value={sellerAuth}>
        <MemoryRouter>
          <SellerListingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Bàn phím cơ Custom Akko')).toBeInTheDocument();
    });

    // Does not show duplicate "Đã duyệt" badge on ACTIVE card
    expect(screen.queryByText('Đã duyệt')).not.toBeInTheDocument();

    const searchInput = screen.getByLabelText('Tìm kiếm tin đăng');
    fireEvent.change(searchInput, { target: { value: 'không tồn tại' } });
    expect(screen.getByText(/Không tìm thấy tin đăng phù hợp/i)).toBeInTheDocument();

    // Clear button restores listing
    fireEvent.click(screen.getByRole('button', { name: 'Xóa từ khóa tìm kiếm' }));
    expect(screen.getByText('Bàn phím cơ Custom Akko')).toBeInTheDocument();
  });

  it('opens inline moderation modal with multi-line KTV feedback list and quick edit/close actions when clicking a REJECTED listing', async () => {
    const sellerAuth = createMockAuth({
      userId: 2,
      email: 'seller@ogshop.com',
      fullName: 'Valid Seller',
      roles: ['BUYER', 'SELLER'],
      createdAt: '2026-09-20T10:00:00Z',
    });

    const rejectedProduct: SellerProductSummary = {
      ...mockSellerProduct,
      productId: 405,
      status: 'REJECTED',
      rejectionReason: '- Video chưa quay cận cảnh góc trầy xước\n- Thiếu ảnh tem mặt đáy sản phẩm',
      reviewedAt: '2026-10-03T10:30:00Z',
    };

    vi.mocked(listingApi.getSellerProducts).mockResolvedValue({
      items: [rejectedProduct],
      page: 0,
      size: 50,
      totalElements: 1,
      totalPages: 1,
      hasNext: false,
    });

    render(
      <AuthContext.Provider value={sellerAuth}>
        <MemoryRouter initialEntries={['/seller/listings']}>
          <Routes>
            <Route path="/seller/listings" element={<SellerListingsPage />} />
            <Route path="/seller/listings/:productId/edit" element={<h1>Trang chỉnh sửa tin đăng</h1>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Bàn phím cơ Custom Akko')).toBeInTheDocument();
    });

    // Click rejected listing -> opens inline modal with full structured list without leaving the page
    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));
    const modal = screen.getByRole('dialog', { name: /Kết quả xét duyệt tin đăng/i });
    const listItems = within(modal).getAllByRole('listitem');
    expect(listItems).toHaveLength(2);
    expect(listItems[0]).toHaveTextContent('Video chưa quay cận cảnh góc trầy xước');
    expect(listItems[1]).toHaveTextContent('Thiếu ảnh tem mặt đáy sản phẩm');
    expect(within(modal).getByRole('button', { name: 'Đóng' })).toBeInTheDocument();
    expect(within(modal).getByRole('button', { name: 'Sửa tin đăng' })).toBeInTheDocument();

    // Closing modal keeps user on listing page
    fireEvent.click(within(modal).getByRole('button', { name: 'Đóng' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Re-open by clicking card title and click "Sửa tin đăng" -> navigates directly to edit page
    fireEvent.click(screen.getByRole('button', { name: 'Bàn phím cơ Custom Akko' }));
    const reopenedModal = screen.getByRole('dialog', { name: /Kết quả xét duyệt tin đăng/i });
    fireEvent.click(within(reopenedModal).getByRole('button', { name: 'Sửa tin đăng' }));
    expect(await screen.findByRole('heading', { name: 'Trang chỉnh sửa tin đăng' })).toBeInTheDocument();
  });

  it('displays real rejection reason inline and triggers moderation modal on click for REJECTED listing', () => {
    const onOpenModeration = vi.fn();
    const rejectedProduct: SellerProductSummary = {
      ...mockSellerProduct,
      status: 'REJECTED',
      rejectionReason: 'Video không quay cận cảnh góc máy có vết nứt',
      reviewedAt: '2026-10-03T10:30:00Z',
    };

    render(
      <MemoryRouter>
        <SellerListingItem
          product={rejectedProduct}
          onPublish={vi.fn()}
          onHide={vi.fn()}
          onSubmitForReview={vi.fn()}
          onOpenModeration={onOpenModeration}
          isActionLoading={false}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/Lý do từ chối/i)).toBeInTheDocument();
    expect(screen.getByText(/Video không quay cận cảnh góc máy có vết nứt/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bàn phím cơ Custom Akko' }));
    expect(onOpenModeration).toHaveBeenCalledWith(rejectedProduct);
  });

  it('displays fallback when REJECTED listing has no rejection reason (legacy fixture)', () => {
    const legacyRejectedProduct: SellerProductSummary = {
      ...mockSellerProduct,
      status: 'REJECTED',
      rejectionReason: null,
      reviewedAt: null,
    };

    render(
      <MemoryRouter>
        <SellerListingItem
          product={legacyRejectedProduct}
          onPublish={vi.fn()}
          onHide={vi.fn()}
          onSubmitForReview={vi.fn()}
          isActionLoading={false}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/chưa có chi tiết lý do từ KTV/i)).toBeInTheDocument();
  });

  it('renders eKYC badge and PENDING state on SellerListingItem', () => {
    const ekycProduct: SellerProductSummary = {
      ...mockSellerProduct,
      status: 'PENDING',
      requiresBuyerEkyc: true,
    };

    render(
      <MemoryRouter>
        <SellerListingItem
          product={ekycProduct}
          onPublish={vi.fn()}
          onHide={vi.fn()}
          isActionLoading={false}
        />
      </MemoryRouter>
    );

    expect(screen.getByText('Chờ kiểm duyệt')).toBeInTheDocument();
    expect(screen.getByText('Yêu cầu eKYC')).toBeInTheDocument();
    expect(screen.getByText(/Tin đang được KTV kiểm duyệt nội dung/i)).toBeInTheDocument();
  });

  it('allows checking requiresBuyerEkyc in ListingForm and submitting', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <ListingForm
        categories={mockCategories}
        onSubmit={handleSubmit}
        isSubmitting={false}
      />
    );

    fireEvent.change(screen.getByLabelText(/Tiêu đề tin đăng/i), {
      target: { value: 'iPhone 15 Pro Max 256GB' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: mockCategories[0].categoryName }));
    fireEvent.change(screen.getByLabelText(/Tình trạng máy/i), {
      target: { value: 'LIKE_NEW' },
    });
    fireEvent.change(screen.getByLabelText(/Giá niêm yết/i), {
      target: { value: '25000000' },
    });
    fireEvent.change(screen.getByLabelText(/Nội dung bài đăng/i), {
      target: { value: 'Hàng chính hãng VN/A, pin 100%' },
    });

    const ekycCheckbox = screen.getByLabelText(/Yêu cầu Người mua phải hoàn tất xác thực CCCD/i);
    expect(ekycCheckbox).not.toBeChecked();
    fireEvent.click(ekycCheckbox);
    expect(ekycCheckbox).toBeChecked();

    const submitBtn = screen.getByRole('button', { name: /Lưu tin đăng/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'iPhone 15 Pro Max 256GB',
          requiresBuyerEkyc: true,
        })
      );
    });
  });
});
