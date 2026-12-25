import { Link } from 'react-router-dom';
import { PriceTag } from '../shared/components';
import './storefront.css';

export function NotFoundPage() {
  return (
    <div className="og-store og-store--center">
      <PriceTag size="lg">404</PriceTag>
      <h1 className="og-title-l">Món này đi đâu mất rồi</h1>
      <p>Trang không còn hoặc đường dẫn bị sai.</p>
      <div className="og-store__actions">
        <Link to="/marketplace" className="og-button og-button--primary">Xem món đồ</Link>
        <Link to="/" className="og-button og-button--outline">Về trang chủ</Link>
      </div>
    </div>
  );
}
