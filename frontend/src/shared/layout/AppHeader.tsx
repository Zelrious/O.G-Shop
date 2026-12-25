import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../features/auth';
import { MessageBell } from '../../features/chat-offer/MessageBell';
import { marketplaceApi, type Category } from '../../features/marketplace';
import { NotificationBell } from '../../features/notifications/NotificationBell';
import { BrandLogo } from '../components/BrandLogo/BrandLogo';
import { ConfirmDialog } from '../components/Dialog/ConfirmDialog';
import { Icon, type IconName } from '../components/Icon/Icon';
import { useCart } from '../context';
import { ThemeContext } from '../context/themeContext';

type OpenMenu = 'categories' | 'user' | null;

/** Đầu trang cho khách, người mua và người bán. */
export function AppHeader() {
  const { user, isAuthenticated, logout } = useAuth();
  const { totalCount } = useCart();
  const theme = useContext(ThemeContext);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const activeQuery = pathname === '/marketplace' ? searchParams.get('query') ?? '' : '';

  const [query, setQuery] = useState(activeQuery);
  const [lastActiveQuery, setLastActiveQuery] = useState(activeQuery);
  const [categories, setCategories] = useState<Category[]>([]);
  const [menu, setMenu] = useState<OpenMenu>(null);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  // Ô tìm kiếm theo đúng từ khóa đang lọc, kể cả khi người dùng xóa nó ở trang kết quả.
  if (activeQuery !== lastActiveQuery) {
    setLastActiveQuery(activeQuery);
    setQuery(activeQuery);
  }

  useEffect(() => {
    let ignore = false;
    marketplaceApi.getCategories()
      .then((list) => { if (!ignore) setCategories(list ?? []); })
      .catch(() => { /* Vẫn còn mục "Tất cả món đồ" và ô tìm kiếm. */ });
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const closeOutside = (event: MouseEvent) => {
      const wrap = headerRef.current?.querySelector(`[data-menu="${menu}"]`);
      if (!wrap?.contains(event.target as Node)) setMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenu(null);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menu]);

  const toggle = (next: Exclude<OpenMenu, null>, trigger: HTMLButtonElement) => {
    triggerRef.current = trigger;
    setMenu((current) => (current === next ? null : next));
  };
  const close = () => setMenu(null);

  const search = (event: FormEvent) => {
    event.preventDefault();
    const keyword = query.trim();
    navigate(keyword ? `/marketplace?query=${encodeURIComponent(keyword)}` : '/marketplace');
  };

  const signOut = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
      setConfirmLogout(false);
      navigate('/login');
    }
  };

  const isSeller = Boolean(isAuthenticated && user?.roles.includes('SELLER'));
  const avatarUrl = user?.avatarUrl && user.avatarUrl !== failedAvatarUrl ? user.avatarUrl : null;
  const links: { to: string; icon: IconName; label: string }[] = [
    { to: '/profile', icon: 'user', label: 'Hồ sơ và địa chỉ' },
    { to: '/orders', icon: 'package', label: 'Đơn mua' },
    { to: '/vouchers', icon: 'tag', label: 'Voucher và xu' },
    isSeller
      ? { to: '/seller', icon: 'store', label: 'Kênh người bán' }
      : { to: '/seller-verification', icon: 'store', label: 'Mở bán hàng' },
    { to: '/system-complaints', icon: 'file', label: 'Khiếu nại' },
    { to: '/account/status', icon: 'shield', label: 'Trạng thái tài khoản' },
  ];

  return (
    <>
      <header className="og-topbar" ref={headerRef}>
        <div className="og-topbar__inner">
          <Link to="/" className="og-topbar__brand" aria-label="O.G Shop, về trang chủ"><BrandLogo /></Link>

          <div className="og-topbar__cat-wrap" data-menu="categories">
            <button type="button" className="og-topbar__cat" aria-label="Danh mục" aria-haspopup="menu" aria-expanded={menu === 'categories'} onClick={(event) => toggle('categories', event.currentTarget)}>
              <Icon name="grid" size={18} /><span>Danh mục</span>
            </button>
            {menu === 'categories' && (
              <div className="og-topbar__menu" role="menu" aria-label="Danh mục">
                <Link role="menuitem" className="og-topbar__item" to="/marketplace" onClick={close}>Tất cả món đồ</Link>
                {categories.map((category) => (
                  <Link key={category.categoryId} role="menuitem" className="og-topbar__item" to={`/marketplace?categoryId=${category.categoryId}`} onClick={close}>{category.categoryName}</Link>
                ))}
              </div>
            )}
          </div>

          <form className="og-topbar__search" role="search" aria-label="Tìm món đồ" onSubmit={search}>
            <Icon name="search" size={18} />
            <input type="search" enterKeyHint="search" aria-label="Tìm món đồ" placeholder="Tìm món đồ cũ…" value={query} onChange={(event) => setQuery(event.target.value)} />
          </form>

          <div className="og-topbar__actions">
            {isAuthenticated && <><MessageBell /><NotificationBell /></>}
            <Link to="/cart" className="og-utility-button" aria-label={totalCount > 0 ? `Giỏ hàng, ${totalCount} món` : 'Giỏ hàng'} title="Giỏ hàng">
              <Icon name="cart" />
              {totalCount > 0 && <span className="og-utility-badge" aria-hidden="true">{totalCount > 99 ? '99+' : totalCount}</span>}
            </Link>
            {isAuthenticated && user ? (
              <div className="og-topbar__user" data-menu="user">
                <button type="button" className="og-topbar__avatar" aria-label={`Tài khoản: ${user.fullName}`} aria-haspopup="menu" aria-expanded={menu === 'user'} onClick={(event) => toggle('user', event.currentTarget)}>
                  {avatarUrl
                    ? <img src={avatarUrl} alt={user.fullName} onError={() => setFailedAvatarUrl(avatarUrl)} />
                    : <span aria-hidden="true">{(user.fullName || user.email || '?').trim().charAt(0).toUpperCase()}</span>}
                </button>
                {menu === 'user' && (
                  <div className="og-topbar__menu og-topbar__menu--user" role="menu" aria-label="Tài khoản">
                    <div className="og-topbar__who"><strong>{user.fullName}</strong><span>{user.email}</span></div>
                    {links.map((link) => (
                      <Link key={link.to} role="menuitem" className="og-topbar__item" to={link.to} onClick={close}><Icon name={link.icon} size={18} />{link.label}</Link>
                    ))}
                    <hr />
                    {theme && (
                      <button type="button" role="menuitem" className="og-topbar__item" onClick={theme.toggleTheme}>
                        <Icon name={theme.resolvedTheme === 'light' ? 'moon' : 'sun'} size={18} />{theme.resolvedTheme === 'light' ? 'Giao diện tối' : 'Giao diện sáng'}
                      </button>
                    )}
                    <button type="button" role="menuitem" className="og-topbar__item og-topbar__item--danger" onClick={() => { close(); setConfirmLogout(true); }}>
                      <Icon name="logout" size={18} />Đăng xuất
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <Link to="/login" className="og-topbar__link">Đăng nhập</Link>
                <Link to="/register" className="og-button og-button--gold og-topbar__wide">Đăng ký</Link>
              </>
            )}
          </div>
        </div>
      </header>
      <ConfirmDialog
        isOpen={confirmLogout}
        title="Xác nhận đăng xuất"
        message="Bạn có chắc muốn đăng xuất khỏi O.G Shop?"
        confirmText="Đăng xuất"
        cancelText="Ở lại"
        onConfirm={() => void signOut()}
        onCancel={() => setConfirmLogout(false)}
        isLoading={loggingOut}
      />
    </>
  );
}
