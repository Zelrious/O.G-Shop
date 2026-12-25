import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useAuth } from '../../features/auth';
import { voucherApi } from '../../features/vouchers/voucherApi';
import { formatNumber } from '../utils/currency';
import { accountItems, isCustomer } from './accountNav';
import { SideShell } from './SideShell';

/** Khu tài khoản: đơn mua, voucher, thông báo, hồ sơ… dùng chung một menu bên. */
export function AccountLayout() {
  const { user } = useAuth();
  // KTV và Admin không có ví xu (API trả 403).
  const walletOwnerId = user && isCustomer(user.roles) ? user.userId : undefined;
  const [points, setPoints] = useState<number | null>(null);

  useEffect(() => {
    let ignore = false;
    setPoints(null);
    // Số xu chỉ là dòng phụ trong menu; tải lỗi thì ẩn, trang Voucher và xu tự báo lỗi của nó.
    if (walletOwnerId) voucherApi.wallet().then((wallet) => { if (!ignore) setPoints(wallet.points); }).catch(() => {});
    return () => { ignore = true; };
  }, [walletOwnerId]);

  if (!user) return <Outlet />;
  return (
    <SideShell label="Tài khoản" name={user.fullName} avatarUrl={user.avatarUrl} note={points !== null && `${formatNumber(points)} xu`} items={accountItems(user.roles)} mobileHome="/account">
      <Outlet />
    </SideShell>
  );
}
