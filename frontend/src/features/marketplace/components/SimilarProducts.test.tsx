import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { marketplaceApi } from '../marketplaceApi';
import type { ProductSummary } from '../types';
import { SimilarProducts } from './SimilarProducts';

const makeProduct = (id: number, title: string): ProductSummary => ({
  productId: id,
  title,
  listedPrice: 200000,
  currency: 'VND',
  condition: 'GOOD',
  location: 'Hà Nội',
  thumbnailUrl: null,
  category: { categoryId: 1, categoryName: 'Điện tử', slug: 'dien-tu', description: '', displayOrder: 1 },
  seller: { sellerId: 7, displayName: 'Người bán', trustLabel: 'Đã xác minh eKYC' },
  createdAt: '2026-12-01T00:00:00Z',
});

const renderBlock = (productId = 10) =>
  render(
    <MemoryRouter>
      <SimilarProducts productId={productId} />
    </MemoryRouter>
  );

describe('SimilarProducts (TASK-0142)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('loads similar products for the current product and links each card to its detail page', async () => {
    const spy = vi.spyOn(marketplaceApi, 'getSimilarProducts').mockResolvedValue({
      items: [makeProduct(11, 'Ống kính Canon 50mm'), makeProduct(12, 'Pin máy ảnh zin')],
      total: 2,
      source: 'SIMILAR',
    });

    renderBlock(10);

    expect(screen.getByTestId('similar-products-loading')).toBeInTheDocument();
    expect(await screen.findByText('Ống kính Canon 50mm')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sản phẩm tương tự' })).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(10, 6, expect.any(AbortSignal));
    expect(screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/products/12')).toBe(true);
  });

  it('hides the whole block when there is nothing similar', async () => {
    vi.spyOn(marketplaceApi, 'getSimilarProducts').mockResolvedValue({ items: [], total: 0, source: 'SIMILAR' });

    const { container } = renderBlock();

    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('shows an error with retry that reloads the list', async () => {
    const spy = vi
      .spyOn(marketplaceApi, 'getSimilarProducts')
      .mockRejectedValueOnce(new Error('Không thể tải sản phẩm tương tự (503).'))
      .mockResolvedValueOnce({ items: [makeProduct(13, 'Chân máy ảnh')], total: 1, source: 'SIMILAR' });

    renderBlock();

    expect(await screen.findByTestId('similar-products-error')).toHaveTextContent('503');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Chân máy ảnh')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it('reports a click on a similar product with the response requestId (TASK-0146)', async () => {
    vi.spyOn(marketplaceApi, 'getSimilarProducts').mockResolvedValue({
      items: [makeProduct(21, 'Đèn flash Godox')],
      total: 1,
      source: 'SIMILAR',
      requestId: 'req-similar-1',
    });
    const impressionSpy = vi.spyOn(marketplaceApi, 'reportRecommendationImpressions').mockResolvedValue();
    const reportSpy = vi.spyOn(marketplaceApi, 'reportRecommendationClick').mockResolvedValue();

    renderBlock(20);

    const link = (await screen.findAllByRole('link')).find((a) => a.getAttribute('href') === '/products/21');
    expect(link).toBeDefined();
    expect(impressionSpy).toHaveBeenCalledExactlyOnceWith('req-similar-1');
    fireEvent.click(link!);
    expect(reportSpy).toHaveBeenCalledWith('req-similar-1', 21);
  });
});
