import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProductCard } from './components/ProductCard';
import { ActiveFilters, MarketplaceFilters } from './components/MarketplaceFilters';
import { MarketplacePage, ProductDetailPage } from '../../pages';
import { marketplaceApi } from './marketplaceApi';
import { SORT_OPTIONS } from './sortOptions';
import { Category, ProductDetail, ProductFilterParams, ProductSummary } from './types';

vi.mock('./marketplaceApi', () => ({
  marketplaceApi: {
    getCategories: vi.fn(),
    getProducts: vi.fn(),
    getProductDetail: vi.fn(),
    // TASK-0142: trang chi tiết có thêm khối sản phẩm tương tự
    getSimilarProducts: vi.fn().mockResolvedValue({ items: [], total: 0, source: 'SIMILAR' }),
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
  {
    categoryId: 2,
    categoryName: 'Thời trang',
    slug: 'fashion',
    description: 'Quần áo phụ kiện',
    displayOrder: 2,
  },
];

const mockProductSummary: ProductSummary = {
  productId: 101,
  title: 'iPhone 13 Pro Max 128GB',
  listedPrice: 15500000,
  currency: 'VND',
  condition: 'LIKE_NEW',
  location: 'Quận 1, TP.HCM',
  thumbnailUrl: null,
  category: mockCategories[0],
  seller: {
    sellerId: 5,
    displayName: 'Thanh Seller',
    trustLabel: 'Người bán MVP',
  },
  createdAt: '2026-09-20T10:00:00Z',
};

describe('ProductCard Component', () => {
  it('renders product summary data correctly with Vietnamese formatting', () => {
    render(
      <MemoryRouter>
        <ProductCard product={mockProductSummary} />
      </MemoryRouter>
    );

    expect(screen.getByText('iPhone 13 Pro Max 128GB')).toBeInTheDocument();
    expect(screen.getByText('15,500,000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText('Như mới')).toBeInTheDocument();
    expect(screen.getByText('TP.HCM')).toBeInTheDocument();
    expect(screen.getByText(/Chưa có ảnh/)).toBeInTheDocument();
  });

  it('shows a "Hết hàng" badge only for sold-out listings (TASK-0155)', () => {
    const view = render(
      <MemoryRouter>
        <ProductCard product={{ ...mockProductSummary, soldOut: true }} />
      </MemoryRouter>
    );
    expect(screen.getByTestId('product-card-sold-out')).toHaveTextContent('Hết hàng');
    expect(screen.getByRole('link', { name: /hết hàng/ })).toBeInTheDocument();
    view.rerender(
      <MemoryRouter>
        <ProductCard product={{ ...mockProductSummary, soldOut: false }} />
      </MemoryRouter>
    );
    expect(screen.queryByTestId('product-card-sold-out')).not.toBeInTheDocument();
  });

  it('renders agreed price, badge "Giá của bạn", and struck-through original price when agreedPrice exists', () => {
    const agreedProduct: ProductSummary = {
      ...mockProductSummary,
      agreedPrice: 14000000,
      acceptedOfferId: 88,
    };

    render(
      <MemoryRouter>
        <ProductCard product={agreedProduct} />
      </MemoryRouter>
    );

    expect(screen.getByText('14,000,000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText('Giá của bạn')).toBeInTheDocument();
    expect(screen.getByText('15,500,000 VNĐ')).toBeInTheDocument();
  });
});

// Mỗi nút lọc tình trạng phải gửi đúng một giá trị mà backend chấp nhận.
const BACKEND_CONDITIONS = ['LIKE_NEW', 'GOOD', 'FAIR', 'POOR', 'FOR_PARTS'];

describe('MarketplaceFilters', () => {
  const show = (filters: ProductFilterParams = {}) => {
    const onApplyFilters = vi.fn();
    const onResetFilters = vi.fn();
    const props = { categories: mockCategories, filters, onApplyFilters, onResetFilters };
    render(<><MarketplaceFilters {...props} /><ActiveFilters {...props} /></>);
    return { onApplyFilters, onResetFilters };
  };
  const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));

  it('lọc theo nhiều danh mục và giữ từ khóa đang tìm', () => {
    const { onApplyFilters } = show({ query: 'MacBook' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Điện tử' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Thời trang' }));
    expect(onApplyFilters).not.toHaveBeenCalled();
    apply();
    expect(onApplyFilters).toHaveBeenCalledWith(expect.objectContaining({ query: 'MacBook', categoryIds: [1, 2] }));
  });

  it('chỉ gửi các tình trạng backend hỗ trợ, có cả Có hao mòn và Lấy linh kiện', () => {
    const { onApplyFilters } = show();
    expect(screen.queryByRole('button', { name: 'Đồ cổ' })).not.toBeInTheDocument();
    for (const label of ['Như mới', 'Khá tốt', 'Chấp nhận được', 'Có hao mòn', 'Lấy linh kiện']) {
      const chip = screen.getByRole('button', { name: label });
      fireEvent.click(chip);
      expect(chip).toHaveAttribute('aria-pressed', 'true');
    }
    apply();
    expect([...onApplyFilters.mock.calls[0][0].conditions].sort()).toEqual([...BACKEND_CONDITIONS].sort());
  });

  it('lọc theo khoảng giá nhập tay hoặc mức có sẵn, chặn khoảng giá ngược', () => {
    const { onApplyFilters } = show();
    const min = screen.getByLabelText('Giá từ (VNĐ)');
    const max = screen.getByLabelText('Đến (VNĐ)');
    fireEvent.change(min, { target: { value: '9000000' } });
    fireEvent.change(max, { target: { value: '2000000' } });
    apply();
    expect(screen.getByText('Giá này phải lớn hơn giá từ.')).toBeInTheDocument();
    expect(onApplyFilters).not.toHaveBeenCalled();

    const preset = screen.getByRole('button', { name: '1 đến 5 triệu' });
    fireEvent.click(preset);
    apply();
    expect(onApplyFilters).toHaveBeenLastCalledWith(expect.objectContaining({ minPrice: 1000000, maxPrice: 5000000 }));

    fireEvent.click(preset);
    apply();
    expect(onApplyFilters).toHaveBeenLastCalledWith(expect.objectContaining({ minPrice: undefined, maxPrice: undefined }));
  });

  it('bỏ từng điều kiện đang lọc hoặc xóa hết', () => {
    const { onApplyFilters, onResetFilters } = show({ categoryIds: [1, 2], conditions: ['LIKE_NEW'] });
    expect(screen.getByRole('button', { name: 'Bỏ lọc Như mới' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ lọc Điện tử' }));
    expect(onApplyFilters).toHaveBeenCalledWith(expect.objectContaining({ categoryIds: [2], conditions: ['LIKE_NEW'] }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hết' }));
    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại' }));
    expect(onResetFilters).toHaveBeenCalledTimes(2);
  });

  it('trên điện thoại, bảng lọc có thêm sắp xếp và đóng lại sau khi áp dụng', () => {
    const { onApplyFilters } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Lọc và sắp xếp' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Lọc và sắp xếp' }));
    const sorts = sheet.getAllByRole('radio');
    fireEvent.click(sorts[1]);
    fireEvent.click(sheet.getByRole('button', { name: 'Áp dụng' }));
    expect(onApplyFilters).toHaveBeenCalledWith(expect.objectContaining({ sort: SORT_OPTIONS[1].value }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('MarketplacePage Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading, then products successfully', async () => {
    vi.mocked(marketplaceApi.getCategories).mockResolvedValue(mockCategories);
    vi.mocked(marketplaceApi.getProducts).mockResolvedValue({
      items: [mockProductSummary],
      page: 0,
      size: 12,
      totalElements: 1,
      totalPages: 1,
      hasNext: false,
    });

    render(
      <MemoryRouter initialEntries={['/marketplace']}>
        <MarketplacePage />
      </MemoryRouter>
    );

    expect(screen.getByLabelText(/Đang tải/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('iPhone 13 Pro Max 128GB')).toBeInTheDocument();
    });

    expect(screen.getByRole('status')).toHaveTextContent('1 món phù hợp');
  });

  it('renders zero search results empty state', async () => {
    vi.mocked(marketplaceApi.getCategories).mockResolvedValue(mockCategories);
    vi.mocked(marketplaceApi.getProducts).mockResolvedValue({
      items: [],
      page: 0,
      size: 12,
      totalElements: 0,
      totalPages: 0,
      hasNext: false,
    });

    render(
      <MemoryRouter initialEntries={['/marketplace?query=nonexistent']}>
        <MarketplacePage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Không tìm thấy món phù hợp')).toBeInTheDocument();
    });
  });

  it('handles API error and enables retry', async () => {
    vi.mocked(marketplaceApi.getCategories).mockResolvedValue(mockCategories);
    vi.mocked(marketplaceApi.getProducts)
      .mockRejectedValueOnce(new Error('Mạng không ổn định.'))
      .mockResolvedValueOnce({
        items: [mockProductSummary],
        page: 0,
        size: 12,
        totalElements: 1,
        totalPages: 1,
        hasNext: false,
      });

    render(
      <MemoryRouter initialEntries={['/marketplace']}>
        <MarketplacePage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Mạng không ổn định/i)).toBeInTheDocument();
    });

    const retryButton = screen.getByRole('button', { name: /Thử lại/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(screen.getByText('iPhone 13 Pro Max 128GB')).toBeInTheDocument();
    });
  });
});

describe('ProductDetailPage Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders product detail successfully when found', async () => {
    const mockDetail: ProductDetail = {
      ...mockProductSummary,
      description: 'Máy dùng lướt, pin 98%, nguyên zin áp suất.',
      usageDuration: '6 tháng',
      defects: 'Xước nhẹ viền',
      repairHistory: 'Chưa sửa chữa',
      includedAccessories: 'Hộp, cáp zin',
      media: [],
    };

    vi.mocked(marketplaceApi.getProductDetail).mockResolvedValue(mockDetail);

    render(
      <MemoryRouter initialEntries={['/products/101']}>
        <Routes>
          <Route path="/products/:productId" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'iPhone 13 Pro Max 128GB' })).toBeInTheDocument();
    });

    expect(screen.getByText(/Máy dùng lướt, pin 98%/i)).toBeInTheDocument();
    expect(screen.getByText('Xước nhẹ viền')).toBeInTheDocument();
    expect(screen.getByText('Hộp, cáp zin')).toBeInTheDocument();
  });

  it('báo trước trên trang chi tiết khi món đòi người mua xác minh danh tính', async () => {
    vi.mocked(marketplaceApi.getProductDetail).mockResolvedValue({
      ...mockProductSummary, description: 'Máy đẹp', usageDuration: null, defects: null, repairHistory: null,
      includedAccessories: null, media: [], requiresBuyerEkyc: true,
      seller: { sellerId: 7, displayName: 'Minh Shop', trustLabel: 'Đã xác minh eKYC' },
    } as ProductDetail);
    render(
      <MemoryRouter initialEntries={['/products/101']}>
        <Routes><Route path="/products/:productId" element={<ProductDetailPage />} /></Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('Cần xác minh danh tính để mua')).toBeInTheDocument();
    expect(screen.getByText('Đã xác minh danh tính')).toBeInTheDocument();
  });

  it('renders 404 state when product does not exist or is not active', async () => {
    vi.mocked(marketplaceApi.getProductDetail).mockRejectedValue(new Error('PRODUCT_NOT_FOUND'));

    render(
      <MemoryRouter initialEntries={['/products/999']}>
        <Routes>
          <Route path="/products/:productId" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Món này không còn trên chợ')).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: 'Xem món khác' })).toBeInTheDocument();
  });

  it('renders agreed price and offer info when agreedPrice exists on product detail', async () => {
    const agreedDetail: ProductDetail = {
      ...mockProductSummary,
      description: 'Máy dùng lướt, pin 98%, nguyên zin áp suất.',
      usageDuration: '6 tháng',
      defects: 'Xước nhẹ viền',
      repairHistory: 'Chưa sửa chữa',
      includedAccessories: 'Hộp, cáp zin',
      media: [],
      agreedPrice: 14000000,
      acceptedOfferId: 88,
    };

    vi.mocked(marketplaceApi.getProductDetail).mockResolvedValue(agreedDetail);

    render(
      <MemoryRouter initialEntries={['/products/101']}>
        <Routes>
          <Route path="/products/:productId" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Giá đã thỏa thuận')).toBeInTheDocument();
    });

    expect(screen.getAllByText('14,000,000 VNĐ').length).toBeGreaterThanOrEqual(1);
    // Mức đã chốt thì không mời trả giá nữa
    expect(screen.queryByRole('button', { name: 'Gửi đề nghị' })).not.toBeInTheDocument();
    expect(screen.getAllByText('15,500,000 VNĐ').length).toBeGreaterThanOrEqual(1);
  });
});
