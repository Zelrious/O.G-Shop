import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ActiveFilters,
  type Category,
  MarketplaceFilters,
  ProductCard,
  type ProductFilterParams,
  ProductGridSkeleton,
  type ProductSummary,
  SORT_OPTIONS,
  marketplaceApi,
} from '../features/marketplace';
import { Alert, Button, EmptyState, ErrorState, Select } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import { formatNumber } from '../shared/utils/currency';
import './storefront.css';

const PAGE_SIZE = 12;

function readNumber(raw: string | null): number | undefined {
  const value = Number(raw);
  return raw && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function readFilters(params: URLSearchParams): ProductFilterParams {
  const list = (many: string, one: string) => (params.get(many) || params.get(one) || '').split(',').map((item) => item.trim()).filter(Boolean);
  const categoryIds = list('categoryIds', 'categoryId').map(Number).filter((id) => id > 0);
  const conditions = list('conditions', 'condition').map((item) => item.toUpperCase());
  return {
    query: params.get('query')?.trim() || undefined,
    categoryIds: categoryIds.length ? categoryIds : undefined,
    conditions: conditions.length ? conditions : undefined,
    minPrice: readNumber(params.get('minPrice')),
    maxPrice: readNumber(params.get('maxPrice')),
    sort: SORT_OPTIONS.some((option) => option.value === params.get('sort')) ? params.get('sort')! : 'newest',
  };
}

function toParams(filters: ProductFilterParams): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.query) params.query = filters.query;
  if (filters.categoryIds?.length) params.categoryIds = filters.categoryIds.join(',');
  if (filters.conditions?.length) params.conditions = filters.conditions.join(',');
  if (filters.minPrice !== undefined) params.minPrice = String(filters.minPrice);
  if (filters.maxPrice !== undefined) params.maxPrice = String(filters.maxPrice);
  if (filters.sort && filters.sort !== 'newest') params.sort = filters.sort;
  return params;
}

export function MarketplacePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.toString();
  const filters = useMemo(() => readFilters(new URLSearchParams(search)), [search]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Bỏ qua kết quả "Xem thêm" trả về sau khi bộ lọc đã đổi.
  const listRef = useRef(0);

  useEffect(() => {
    let ignore = false;
    marketplaceApi.getCategories()
      .then((list) => { if (!ignore) setCategories(list); })
      .catch(() => { /* Vẫn lọc được theo tình trạng, giá và từ khóa. */ });
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    const list = ++listRef.current;
    setLoading(true);
    setLoadingMore(false);
    setMoreError(null);
    marketplaceApi.getProducts({ ...filters, page: 0, size: PAGE_SIZE })
      .then((data) => {
        if (listRef.current !== list) return;
        setProducts(data.items);
        setTotal(data.totalElements);
        setHasNext(data.hasNext);
        setPage(0);
        setError(null);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (listRef.current !== list) return;
        setError(reason instanceof Error ? reason.message : 'Không thể tải danh sách món đồ.');
        setLoading(false);
      });
    return () => { listRef.current += 1; };
  }, [filters, attempt]);

  const loadMore = async () => {
    const list = listRef.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const data = await marketplaceApi.getProducts({ ...filters, page: page + 1, size: PAGE_SIZE });
      if (listRef.current !== list) return;
      // Có tin mới đăng giữa hai lần tải thì trang sau có thể lặp lại món đã hiện.
      setProducts((shown) => [...shown, ...data.items.filter((item) => !shown.some((old) => old.productId === item.productId))]);
      setTotal(data.totalElements);
      setHasNext(data.hasNext);
      setPage(page + 1);
    } catch (reason: unknown) {
      if (listRef.current === list) setMoreError(reason instanceof Error ? reason.message : 'Chưa tải thêm được món đồ.');
    } finally {
      if (listRef.current === list) setLoadingMore(false);
    }
  };

  const apply = (next: ProductFilterParams) => setSearchParams(toParams(next));
  const reset = () => setSearchParams({});
  const filterProps = { categories, filters, onApplyFilters: apply, onResetFilters: reset };
  const onlyCategory = filters.categoryIds?.length === 1 ? categories.find((category) => category.categoryId === filters.categoryIds![0]) : undefined;
  const filtered = Object.keys(toParams({ ...filters, sort: undefined })).length > 0;

  return (
    <div className="og-store og-market">
      <MarketplaceFilters key={search} {...filterProps} />
      <div className="og-market__main">
        <div className="og-market__head">
          <div>
            <h1 className="og-title-l">{filters.query ? `Tìm “${filters.query}”` : onlyCategory?.categoryName ?? 'Tất cả món đồ'}</h1>
            {!loading && !error && <p role="status">{formatNumber(total)} món phù hợp</p>}
          </div>
          <div className="og-market__sort">
            <Select label="Sắp xếp" value={filters.sort!} options={SORT_OPTIONS} onChange={(sort) => apply({ ...filters, sort })} />
          </div>
        </div>
        <ActiveFilters {...filterProps} />
        {error ? <ErrorState title="Chưa tải được món đồ" message={error} onRetry={() => setAttempt((value) => value + 1)} />
          : loading ? <ProductGridSkeleton count={6} columns={3} />
            : products.length === 0 ? (
              <EmptyState
                icon={<Icon name="search" size={28} />}
                title={filtered ? 'Không tìm thấy món phù hợp' : 'Chợ chưa có món nào'}
                description={filtered ? 'Thử từ khóa khác hoặc bớt điều kiện lọc.' : undefined}
                actionText={filtered ? 'Xóa bộ lọc' : undefined}
                onAction={filtered ? reset : undefined}
              />
            ) : (
              <>
                <div className="og-items og-items--3">{products.map((product) => <ProductCard key={product.productId} product={product} />)}</div>
                {moreError && <Alert type="danger">{moreError}</Alert>}
                {hasNext && <div className="og-more"><Button variant="outline" isLoading={loadingMore} onClick={() => void loadMore()}>Xem thêm món</Button></div>}
              </>
            )}
      </div>
    </div>
  );
}
