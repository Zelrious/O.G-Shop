import { Link } from 'react-router-dom';
import { PriceTag } from '../../../shared/components';
import '../../../pages/storefront.css';

/** Hiện khi tài khoản chưa mở cửa hàng mà vào trang của người bán. */
export function SellerUpgradePrompt() {
  return (
    <div className="og-empty">
      <PriceTag size="lg">Có đồ muốn bán?</PriceTag>
      <h1 className="og-title-m">Mở cửa hàng để đăng bán</h1>
      <p>Xác minh danh tính một lần, mất khoảng 3 phút.</p>
      <Link to="/seller-verification" className="og-button og-button--primary">Mở cửa hàng</Link>
    </div>
  );
}
