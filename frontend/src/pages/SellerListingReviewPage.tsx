import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { listingApi, type SellerProductDetail, LISTING_STATUS_LABELS, LISTING_STATUS_VARIANTS } from '../features/listing';
import { ListingFeeDialog } from '../features/listing/components/ListingFeeDialog';
import { Alert, Badge, Button } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';

export function SellerListingReviewPage() {
  const { productId } = useParams();
  const [product, setProduct] = useState<SellerProductDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [payOpen, setPayOpen] = useState(false);
  useEffect(() => {
    let ignore = false;
    setLoading(true); setError(null);
    listingApi.getSellerProduct(productId ?? '').then(value => { if (!ignore) setProduct(value); })
      .catch((e: unknown) => { if (!ignore) setError(e instanceof Error ? e.message : 'Không tải được tin đăng.'); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [productId, refresh]);
  return <>
    <Link to="/seller/listings" className="og-back"><Icon name="back" size={18} />Tin đăng</Link>
    <div className="og-page-head">
      <div className="og-page-head__title">
        <h1 className="og-title-l">Kết quả duyệt tin</h1>
        {product && <Badge variant={LISTING_STATUS_VARIANTS[product.status] ?? 'neutral'}>{LISTING_STATUS_LABELS[product.status] ?? product.status}</Badge>}
      </div>
    </div>
    {loading && <div className="og-loading" role="status" aria-busy="true"><div className="og-spinner" /><p>Đang tải kết quả…</p></div>}
    {error && <Alert type="danger">{error}{' '}<button type="button" className="og-link-button" onClick={() => setRefresh(n => n + 1)}>Thử lại</button></Alert>}
    {!loading && !error && product && <section className="og-panel og-return">
      <h2 className="og-title-s">{product.title}</h2>
      {product.reviewedAt && <p className="og-muted">Duyệt lúc {new Date(product.reviewedAt).toLocaleString('vi-VN')}</p>}
      {product.status === 'APPROVED_AWAITING_FEE' && <><p>Tin đã được duyệt. Trả phí đăng là tin lên chợ ngay.</p><div className="og-flow__actions"><Button variant="gold" onClick={() => setPayOpen(true)}>Xem và trả phí</Button></div></>}
      {product.status === 'REJECTED' && <><Alert type="warning">{product.rejectionReason || 'Chưa có lý do cụ thể.'}</Alert><p>Sửa theo góp ý rồi gửi duyệt lại. Phí đã trả trước đó vẫn được giữ.</p><div className="og-flow__actions"><Link className="og-button og-button--primary" to={`/seller/listings/${product.productId}/edit`}>Sửa tin đăng</Link></div></>}
      {product.status === 'PENDING' && <p>Kỹ thuật viên đang xem ảnh và video. Bạn sẽ nhận thông báo khi có kết quả.</p>}
      {product.status === 'ACTIVE' && <><p>Tin đang hiện trên chợ.</p><div className="og-flow__actions"><Link className="og-button og-button--primary" to={`/products/${product.productId}`}>Xem trên chợ</Link></div></>}
    </section>}
    {payOpen && product && <ListingFeeDialog productId={product.productId} onClose={() => setPayOpen(false)} onPaid={() => { setPayOpen(false); setRefresh(n => n + 1); }} />}
  </>;
}
