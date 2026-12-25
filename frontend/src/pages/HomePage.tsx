import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import {
  Category,
  ProductSummary,
  RecommendationSource,
  marketplaceApi,
  ProductCard,
  ProductGridSkeleton,
} from '../features/marketplace';
import { useAuth } from '../features/auth';
import { Alert, Button, EmptyState, ErrorState, PriceSlider, PriceTag } from '../shared/components';
import { Icon, type IconName } from '../shared/components/Icon/Icon';
import { useSellPath } from '../shared/layout/useSellPath';
import { formatVnd } from '../shared/utils/currency';
import './storefront.css';
import './home.css';

/** Các mốc ngân sách trên thanh kéo; mốc cuối là không giới hạn. */
const BUDGETS = [500_000, 1_000_000, 2_000_000, 3_000_000, 5_000_000, 7_000_000, 10_000_000, 15_000_000, 20_000_000, 30_000_000, null];
const HERO_SIZE = 4;

const MONEY_STEPS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'credit', title: 'Bạn thanh toán', text: 'Qua VNPay, một lần cho cả đơn.' },
  { icon: 'lock', title: 'O.G Shop giữ tiền', text: 'Người bán thấy đơn nhưng chưa nhận tiền.' },
  { icon: 'package', title: 'Bạn nhận và kiểm tra', text: 'Có 3 ngày để xem kỹ hoặc yêu cầu trả hàng.' },
  { icon: 'check', title: 'Người bán nhận tiền', text: 'Khi bạn xác nhận món đồ đúng mô tả.' },
];

function Hero({ products }: { products: ProductSummary[] }) {
  const [round, setRound] = useState(0);
  const [broken, setBroken] = useState<number[]>([]);
  const sellPath = useSellPath();
  const pool = products.filter((product) => product.thumbnailUrl && !product.soldOut && !broken.includes(product.productId));
  const shown = pool.length <= HERO_SIZE
    ? pool
    : Array.from({ length: HERO_SIZE }, (_, index) => pool[(round * HERO_SIZE + index) % pool.length]);

  return (
    <section className="og-hero" aria-label="Giới thiệu">
      <div className="og-hero__inner">
        <div className="og-hero__text">
          <h1>Đồ cũ<br /> tìm chủ mới</h1>
          <p>Mỗi món có giá, có tình trạng thật và được giữ tiền cho đến khi bạn cầm trên tay.</p>
          <div className="og-hero__actions">
            <Link to="/marketplace" className="og-button og-button--gold">Xem món đồ</Link>
            <Link to={sellPath} className="og-button og-hero__sell">Đăng bán món của bạn</Link>
          </div>
        </div>
        {shown.length > 0 ? shown.map((product, index) => (
          <Link key={`${round}-${product.productId}`} to={`/products/${product.productId}`} className={`og-hero__item og-hero__item--${index + 1}`} aria-label={`Xem chi tiết ${product.title}`}>
            <span className="og-hero__photo"><img src={product.thumbnailUrl!} alt="" onError={() => setBroken((ids) => [...ids, product.productId])} /></span>
            <PriceTag size={index === 0 || index === 3 ? 'lg' : 'md'}>{formatVnd(product.listedPrice)}</PriceTag>
          </Link>
        )) : <span className="og-hero__cover"><img src="/auth/buyer-visual.jpg" alt="" /></span>}
        {pool.length > HERO_SIZE && (
          <button type="button" className="og-hero__shuffle" onClick={() => setRound((value) => value + 1)}><Icon name="shuffle" size={18} />Lật món khác</button>
        )}
      </div>
    </section>
  );
}

function BudgetPicker() {
  const [stop, setStop] = useState(4);
  const [items, setItems] = useState<ProductSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const budget = BUDGETS[stop];

  useEffect(() => {
    let ignore = false;
    // Chờ người dùng dừng tay rồi mới lọc.
    const timer = window.setTimeout(() => {
      marketplaceApi.getProducts({ maxPrice: budget ?? undefined, sort: 'price_desc', size: 4 })
        .then((page) => { if (!ignore) { setItems(page.items); setFailed(false); } })
        .catch(() => { if (!ignore) setFailed(true); });
    }, 250);
    return () => { ignore = true; window.clearTimeout(timer); };
  }, [budget, attempt]);

  return (
    <section className="og-home__section" aria-labelledby="budget-title">
      <div className="og-budget">
        <div>
          <h2 id="budget-title" className="og-title-m">Có chừng này thì mua được gì?</h2>
          <p>Kéo thẻ giá để đổi ngân sách.</p>
        </div>
        <PriceSlider label="Ngân sách" min={0} max={BUDGETS.length - 1} step={1} value={stop} onChange={setStop} valueText={budget === null ? 'Không giới hạn' : `Dưới ${formatVnd(budget)}`} />
      </div>
      {failed ? <ErrorState title="Chưa tải được món đồ" message="Kiểm tra kết nối rồi thử lại." onRetry={() => setAttempt((value) => value + 1)} />
        : !items ? <ProductGridSkeleton count={4} />
          : items.length === 0 ? <EmptyState title="Chưa có món nào trong tầm giá này" />
            : <div className="og-items">{items.map((product) => <ProductCard key={product.productId} product={product} />)}</div>}
    </section>
  );
}

export function HomePage() {
  const navigate = useNavigate();
  const sellPath = useSellPath();
  const { user, isAuthenticated } = useAuth();
  const [searchParams] = useSearchParams();
  const pendingOrderId = searchParams.get('pendingOrder');
  const [dismissPending, setDismissPending] = useState(false);

  const buyerUserId =
    isAuthenticated && user && user.roles.includes('BUYER') ? user.userId : null;

  const [recommendations, setRecommendations] = useState<ProductSummary[]>([]);
  const [recSource, setRecSource] = useState<RecommendationSource>('PERSONALIZED');
  const [recRequestId, setRecRequestId] = useState<string | null>(null);
  const [recOwnerId, setRecOwnerId] = useState<number | null>(null);
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recStaleNotice, setRecStaleNotice] = useState<string | null>(null);
  const recSeqRef = useRef(0);
  const recAbortRef = useRef<AbortController | null>(null);
  const activeBuyerRef = useRef<number | null>(buyerUserId);

  const isRecOwnerSynced = buyerUserId !== null && recOwnerId === buyerUserId;
  const isPopular = isRecOwnerSynced && recSource === 'POPULAR';
  const visibleRecommendations = isRecOwnerSynced ? recommendations : [];
  const visibleRecError = isRecOwnerSynced ? recError : null;
  const visibleStaleNotice = isRecOwnerSynced ? recStaleNotice : null;
  const showRecLoading =
    buyerUserId !== null && (recLoading || (!isRecOwnerSynced && !visibleRecError));

  const fetchRecommendations = useCallback((targetBuyerId: number | null) => {
    recAbortRef.current?.abort();
    const seq = ++recSeqRef.current;

    if (targetBuyerId === null) {
      setRecOwnerId(null);
      setRecommendations([]);
      setRecError(null);
      setRecStaleNotice(null);
      setRecLoading(false);
      return;
    }

    const controller = new AbortController();
    recAbortRef.current = controller;
    setRecLoading(true);
    setRecError(null);

    marketplaceApi
      .getRecommendations(8, controller.signal)
      .then((res) => {
        if (recSeqRef.current !== seq || activeBuyerRef.current !== targetBuyerId) {
          return;
        }
        setRecOwnerId(targetBuyerId);
        setRecommendations(res.items || []);
        setRecRequestId(res.requestId ?? null);
        setRecSource(res.source === 'POPULAR' ? 'POPULAR' : 'PERSONALIZED');
        setRecLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (recSeqRef.current !== seq || activeBuyerRef.current !== targetBuyerId) {
          return;
        }
        setRecOwnerId(targetBuyerId);
        setRecommendations([]);
        setRecError(
          err instanceof Error ? err.message : 'Không thể tải danh sách gợi ý lúc này.'
        );
        setRecLoading(false);
      });
  }, []);

  useEffect(() => {
    activeBuyerRef.current = buyerUserId;
    setRecOwnerId(null);
    setRecommendations([]);
    setRecError(null);
    setRecStaleNotice(null);
    fetchRecommendations(buyerUserId);
    return () => {
      recAbortRef.current?.abort();
    };
  }, [buyerUserId, fetchRecommendations]);

  useEffect(() => {
    if (isRecOwnerSynced && !showRecLoading && !recError && recommendations.length > 0 && recRequestId) {
      void marketplaceApi.reportRecommendationImpressions(recRequestId);
    }
  }, [isRecOwnerSynced, showRecLoading, recError, recommendations.length, recRequestId]);

  const handleRecommendationClick = useCallback(
    async (product: ProductSummary, event: MouseEvent<HTMLAnchorElement>) => {
      // TASK-0146: mở tab mới cũng tính là một lượt bấm.
      void marketplaceApi.reportRecommendationClick(recRequestId, product.productId);
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      const clickBuyerId = activeBuyerRef.current;
      const clickSeq = recSeqRef.current;
      setRecStaleNotice(null);
      try {
        const live = await marketplaceApi.fetchLiveProductStatus(product.productId);
        if (activeBuyerRef.current !== clickBuyerId || recSeqRef.current !== clickSeq) {
          return;
        }
        if (live.state === 'UNAVAILABLE') {
          setRecStaleNotice(
            `Tin đăng "${product.title}" không còn công khai nữa. Danh sách gợi ý đã được làm mới.`
          );
          fetchRecommendations(clickBuyerId);
          return;
        }
        navigate(`/products/${product.productId}`);
      } catch (err: unknown) {
        if (activeBuyerRef.current !== clickBuyerId || recSeqRef.current !== clickSeq) {
          return;
        }
        setRecStaleNotice(
          err instanceof Error
            ? err.message
            : 'Không thể kiểm tra trạng thái tin đăng. Vui lòng thử lại.'
        );
      }
    },
    [fetchRecommendations, navigate, recRequestId]
  );

  const [categories, setCategories] = useState<Category[]>([]);
  const [latest, setLatest] = useState<ProductSummary[] | null>(null);
  const [latestFailed, setLatestFailed] = useState(false);
  const [latestAttempt, setLatestAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    marketplaceApi.getCategories()
      .then((list) => { if (!ignore) setCategories(list); })
      .catch(() => { /* Dải danh mục chỉ là lối tắt; menu Danh mục vẫn còn trên đầu trang. */ });
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    let ignore = false;
    marketplaceApi.getProducts({ sort: 'newest', size: 16 })
      .then((page) => { if (!ignore) { setLatest(page.items); setLatestFailed(false); } })
      .catch(() => { if (!ignore) setLatestFailed(true); });
    return () => { ignore = true; };
  }, [latestAttempt]);

  return (
    <div className="og-store og-store--flush">
      {pendingOrderId && !dismissPending && (
        <section className="og-pending" aria-label="Đơn chưa thanh toán">
          <Icon name="clock" />
          <p><strong>Đơn #{pendingOrderId} chưa thanh toán.</strong> Món đồ được giữ cho bạn trong 1 giờ.</p>
          <Link to={`/checkout/payment?orderId=${pendingOrderId}`} className="og-button og-button--primary og-button--sm">Thanh toán ngay</Link>
          <Link to={`/orders/${pendingOrderId}`} className="og-button og-button--outline og-button--sm">Xem đơn</Link>
          <button type="button" className="og-icon-button" aria-label="Đóng thông báo" onClick={() => setDismissPending(true)}><Icon name="close" size={18} /></button>
        </section>
      )}

      <Hero products={latest ?? []} />

      <div className="og-home">
        {categories.length > 0 && (
          <nav className="og-cat-tags" aria-label="Danh mục">
            {categories.map((category) => <Link key={category.categoryId} to={`/marketplace?categoryId=${category.categoryId}`}>{category.categoryName}</Link>)}
          </nav>
        )}

        <BudgetPicker />

        {buyerUserId !== null && (
          <section className="og-home__section" aria-label={isPopular ? 'Đang được quan tâm' : 'Gợi ý cho bạn'} data-testid="buyer-recommendations-section">
            <div className="og-home__head">
              <div>
                <h2 className="og-title-m">{isPopular ? 'Đang được quan tâm' : 'Gợi ý cho bạn'}</h2>
                <p data-testid="recommendations-subtitle">
                  {isPopular
                    ? 'Những món được nhiều người xem gần đây.'
                    : 'Dựa trên những món bạn đã xem, tìm, thêm vào giỏ hoặc trả giá.'}
                </p>
              </div>
              <Link to="/marketplace" className="og-button og-button--outline">Tìm thêm món</Link>
            </div>
            {visibleStaleNotice && <div data-testid="recommendations-stale-notice"><Alert type="warning">{visibleStaleNotice}</Alert></div>}
            {showRecLoading ? (
              <div data-testid="recommendations-loading"><ProductGridSkeleton count={4} /></div>
            ) : visibleRecError ? (
              <div className="og-home__error" data-testid="recommendations-error">
                <Alert type="danger">{visibleRecError}</Alert>
                <Button variant="outline" size="sm" data-testid="recommendations-retry-btn" onClick={() => fetchRecommendations(buyerUserId)}>Thử lại</Button>
              </div>
            ) : visibleRecommendations.length > 0 ? (
              <div className="og-items" data-testid="recommendations-grid">
                {visibleRecommendations.map((product) => <ProductCard key={product.productId} product={product} onCardClick={handleRecommendationClick} />)}
              </div>
            ) : (
              <div className="og-home__empty" data-testid="recommendations-empty">
                <p>Chưa có gợi ý phù hợp cho bạn. Xem hoặc tìm vài món để nhận gợi ý sát hơn.</p>
                <Link to="/marketplace" className="og-button og-button--outline og-button--sm" data-testid="recommendations-uc12-link">Xem món đồ</Link>
              </div>
            )}
          </section>
        )}

        <section className="og-home__section" aria-labelledby="latest-title">
          <div className="og-home__head">
            <h2 id="latest-title" className="og-title-m">Mới lên chợ</h2>
            <Link to="/marketplace" className="og-button og-button--outline">Xem tất cả</Link>
          </div>
          {latestFailed ? <ErrorState title="Chưa tải được món đồ" message="Kiểm tra kết nối rồi thử lại." onRetry={() => setLatestAttempt((value) => value + 1)} />
            : !latest ? <ProductGridSkeleton count={4} />
              : latest.length === 0 ? <EmptyState title="Chợ chưa có món nào" description="Hãy là người đầu tiên đăng bán." />
                : <div className="og-items">{latest.slice(0, latest.length < 5 ? 4 : 5).map((product, index) => <ProductCard key={product.productId} product={product} featured={index === 0 && latest.length >= 5} />)}</div>}
        </section>

        <section className="og-moneyflow" aria-labelledby="money-title">
          <h2 id="money-title" className="og-title-m">Tiền của bạn đang ở đâu?</h2>
          <div className="og-moneyflow__line" aria-hidden="true"><PriceTag>Tiền đang ở đây</PriceTag></div>
          <ol>
            {MONEY_STEPS.map((step) => (
              <li key={step.icon} className={step.icon === 'lock' ? 'is-here' : undefined}>
                <span><Icon name={step.icon} /></span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="og-sell-tag" aria-labelledby="sell-title">
          <svg viewBox="0 0 130 260" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path fillRule="evenodd" d="M130 0H104L0 83V177L104 260H130V0ZM68 104a26 26 0 1 0 0 52 26 26 0 0 0 0-52Z" /></svg>
          <div>
            <h2 id="sell-title" className="og-title-l">Nhà còn món nào chưa dùng tới?</h2>
            <p>Chụp ảnh, quay một đoạn cận cảnh, ghi giá. Kỹ thuật viên duyệt trước khi lên chợ.</p>
          </div>
          <Link to={sellPath} className="og-button og-button--primary"><Icon name="plus" size={18} />Đăng bán</Link>
        </section>
      </div>
    </div>
  );
}
