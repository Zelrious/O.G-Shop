import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { type ProductDetail, ProductDetailView, SimilarProducts, marketplaceApi } from '../features/marketplace';
import { ErrorState } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import './storefront.css';

type State = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; product: ProductDetail };

export function ProductDetailPage() {
  const { productId } = useParams<{ productId: string }>();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!productId) return;
    let ignore = false;
    setState({ status: 'loading' });
    marketplaceApi.getProductDetail(productId)
      .then((product) => { if (!ignore) setState({ status: 'ready', product }); })
      .catch((reason: unknown) => {
        if (ignore) return;
        const message = reason instanceof Error ? reason.message : 'Không thể tải món đồ này.';
        setState(message === 'PRODUCT_NOT_FOUND' ? { status: 'missing' } : { status: 'error', message });
      });
    return () => { ignore = true; };
  }, [productId, attempt]);

  if (state.status === 'loading') {
    return <div className="og-store og-store--center" role="status"><span className="og-spinner" aria-hidden="true" /><p>Đang tải món đồ…</p></div>;
  }
  if (state.status === 'missing') {
    return (
      <div className="og-store og-store--center">
        <Icon name="package" size={40} />
        <h1 className="og-title-l">Món này không còn trên chợ</h1>
        <p>Tin đăng có thể đã được gỡ, hoặc đường dẫn bị sai.</p>
        <div className="og-store__actions"><Link to="/marketplace" className="og-button og-button--primary">Xem món khác</Link></div>
      </div>
    );
  }
  if (state.status === 'error') {
    return <div className="og-store"><ErrorState title="Chưa tải được món đồ" message={state.message} onRetry={() => setAttempt((value) => value + 1)} /></div>;
  }
  return (
    <div className="og-store">
      <ProductDetailView product={state.product} />
      <SimilarProducts productId={state.product.productId} />
    </div>
  );
}
