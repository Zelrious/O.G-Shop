import { useContext } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth';
import { Button } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import { ThemeContext } from '../shared/context/themeContext';
import { accountItems } from '../shared/layout/accountNav';
import { initials } from '../shared/utils/initials';

/** Trang mục lục khu tài khoản trên điện thoại, nơi không có menu bên. */
export function AccountHubPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const theme = useContext(ThemeContext);
  if (!user) return null;
  const isSeller = user.roles.includes('SELLER');

  return (
    <>
      <div className="og-side__who">
        {user.avatarUrl ? <img className="og-side__avatar" src={user.avatarUrl} alt="" /> : <span className="og-side__avatar" aria-hidden="true">{initials(user.fullName)}</span>}
        <h1 className="og-title-s">{user.fullName}</h1>
      </div>
      <Link className="og-account-shop" to={isSeller ? '/seller' : '/seller-verification'}>
        <Icon name="store" size={24} />
        <span><strong>{isSeller ? 'Kênh người bán' : 'Mở cửa hàng'}</strong>{isSeller ? 'Tin đăng, đơn bán, tiền đang giữ' : 'Bán món đồ bạn không dùng nữa'}</span>
        <Icon name="chevron" size={18} />
      </Link>
      <ul className="og-account-list">
        {accountItems(user.roles).map((item) => (
          <li key={item.to}><Link to={item.to}><Icon name={item.icon} size={20} />{item.label}<Icon name="chevron" size={18} /></Link></li>
        ))}
        {theme && (
          <li><label className="og-account-list__row"><Icon name="moon" size={20} />Giao diện tối<input type="checkbox" role="switch" checked={theme.resolvedTheme === 'dark'} onChange={theme.toggleTheme} /></label></li>
        )}
      </ul>
      <Button variant="outline" onClick={async () => { await logout(); navigate('/login'); }}>Đăng xuất</Button>
    </>
  );
}
