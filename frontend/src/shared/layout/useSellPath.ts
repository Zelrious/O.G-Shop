import { useAuth } from '../../features/auth';

/** Nơi nút "Đăng bán" dẫn tới, tùy người dùng đã đăng nhập và đã là người bán chưa. */
export function useSellPath(): string {
  const { isAuthenticated, user } = useAuth();
  // Khách vào thẳng trang đăng bán: đăng nhập xong sẽ được đưa lại đúng trang này.
  return !isAuthenticated || user?.roles.includes('SELLER') ? '/seller/products/new' : '/seller-verification';
}
