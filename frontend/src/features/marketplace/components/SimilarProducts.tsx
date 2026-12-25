import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '../../../shared/components';
import { marketplaceApi } from '../marketplaceApi';
import type { ProductSummary } from '../types';
import { ProductCard } from './ProductCard';
import { ProductGridSkeleton } from './ProductGridSkeleton';

interface SimilarProductsProps {
  productId: number;
  limit?: number;
}

/**
 * Khối "Món tương tự" ở trang chi tiết (TASK-0142).
 * Không có món nào thì ẩn hẳn khối; lỗi thì cho thử lại mà không ảnh hưởng phần chi tiết phía trên.
 */
export const SimilarProducts: React.FC<SimilarProductsProps> = ({ productId, limit = 4 }) => {
  const [items, setItems] = useState<ProductSummary[]>([]);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    marketplaceApi
      .getSimilarProducts(productId, limit, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items || []);
        setRequestId(res.requestId ?? null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setItems([]);
        setRequestId(null);
        setError(err instanceof Error ? err.message : 'Không thể tải món tương tự.');
        setLoading(false);
      });
  }, [productId, limit]);

  useEffect(() => {
    load();
    return () => abortRef.current?.abort();
  }, [load]);

  useEffect(() => {
    if (!loading && !error && items.length > 0 && requestId) {
      void marketplaceApi.reportRecommendationImpressions(requestId);
    }
  }, [loading, error, items.length, requestId]);

  if (!loading && !error && items.length === 0) {
    return null;
  }

  return (
    <section
      className="og-similar-products"
      aria-label="Món tương tự"
      data-testid="similar-products"
    >
      <h2 className="og-title-m">Món tương tự</h2>
      {loading ? (
        <div data-testid="similar-products-loading" aria-busy="true">
          <ProductGridSkeleton count={Math.min(limit, 4)} />
        </div>
      ) : error ? (
        <div className="og-similar-products__error" data-testid="similar-products-error">
          <Alert type="danger">{error}</Alert>
          <button
            type="button"
            className="og-button og-button--outline og-button--sm"
            onClick={load}
          >
            Thử lại
          </button>
        </div>
      ) : (
        <div className="og-items">
          {items.map((product) => (
            <ProductCard
              key={product.productId}
              product={product}
              onCardClick={(clicked) => {
                void marketplaceApi.reportRecommendationClick(requestId, clicked.productId);
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
};
