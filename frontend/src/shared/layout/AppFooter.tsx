import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo/BrandLogo';
import { Icon } from '../components/Icon/Icon';
import { ThemeSwitch } from './ThemeSwitch';

const COLUMNS = [
  { title: 'Mua đồ', links: [['/marketplace', 'Tất cả món đồ'], ['/cart', 'Giỏ hàng'], ['/orders', 'Đơn mua']] },
  { title: 'Bán đồ', links: [['/seller/products/new', 'Đăng bán'], ['/seller', 'Kênh người bán'], ['/seller-verification', 'Xác minh danh tính']] },
  { title: 'Hỗ trợ', links: [['/system-complaints', 'Khiếu nại'], ['/messages', 'Tin nhắn']] },
];

// Cổng VNPay nhận các cách trả này; GHN là đơn vị giao duy nhất đang tích hợp.
const PAYMENTS = [['VNPay', '#005baa'], ['VietQR', '#b3131b'], ['Visa', '#1a1f71'], ['Mastercard', '#a8320a'], ['Thẻ ATM', '#1e3a8a']];
const CARRIERS = [['Giao Hàng Nhanh', '#b84300']];

function Partners({ title, items }: { title: string; items: string[][] }) {
  return (
    <div className="og-sitefoot__partners">
      <span>{title}</span>
      <ul aria-label={title}>{items.map(([name, color]) => <li key={name} style={{ color }}>{name}</li>)}</ul>
    </div>
  );
}

export function AppFooter() {
  return (
    <footer className="og-sitefoot">
      <div className="og-sitefoot__inner">
        <div className="og-sitefoot__cols">
          <div className="og-sitefoot__about">
            <Link to="/" aria-label="O.G Shop, về trang chủ"><BrandLogo /></Link>
            <p>Chợ đồ cũ giữ tiền hộ bạn cho đến khi nhận đúng món.</p>
          </div>
          <section aria-label="Liên hệ">
            <h2>Liên hệ</h2>
            <ul className="og-sitefoot__contact">
              <li><Icon name="phone" size={16} /><span><a href="tel:19008888">1900 8888</a> (8:00–21:00)</span></li>
              <li><Icon name="mail" size={16} /><a href="mailto:hotro@oldbutgold.vn">hotro@oldbutgold.vn</a></li>
              <li><Icon name="pin" size={16} /><span>Khu đô thị ĐHQG, TP. Hồ Chí Minh</span></li>
            </ul>
          </section>
          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <h2>{column.title}</h2>
              <ul>{column.links.map(([to, label]) => <li key={to}><Link to={to}>{label}</Link></li>)}</ul>
            </nav>
          ))}
        </div>
        <div className="og-sitefoot__bottom">
          <Partners title="Thanh toán" items={PAYMENTS} />
          <Partners title="Vận chuyển" items={CARRIERS} />
          <ThemeSwitch />
        </div>
      </div>
    </footer>
  );
}
