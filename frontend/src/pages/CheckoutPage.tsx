import React from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { CheckoutView, GroupCheckoutView } from '../features/checkout';

export const CheckoutPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const mode = searchParams.get('mode');
  if (mode === 'cart') {
    return <GroupCheckoutView />;
  }

  const productIdStr = searchParams.get('productId');
  const productId = productIdStr ? Number(productIdStr) : null;
  const offerId = Number(searchParams.get('offerId')) || undefined;
  const voucherCode = searchParams.get('voucherCode') || undefined;
  const quantityParam = Math.floor(Number(searchParams.get('quantity')));
  const quantity = quantityParam > 1 ? quantityParam : undefined;

  if (!productId || isNaN(productId)) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Chưa chọn món để mua</h1>
        <p>Mở một món đang bán rồi bấm Mua ngay.</p>
        <div className="og-store__actions"><Link className="og-button og-button--primary" to="/marketplace">Xem các món đang bán</Link></div>
      </section>
    );
  }

  return <CheckoutView key={`${productId}:${offerId ?? ''}:${voucherCode ?? ''}:${quantity ?? 1}`} productId={productId} offerId={offerId} initialVoucherCode={voucherCode} quantity={quantity} />;
};

export default CheckoutPage;
