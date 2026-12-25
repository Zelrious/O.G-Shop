import React, { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, StatusBadge } from '../../shared/components';
import { Icon } from '../../shared/components/Icon/Icon';
import { formatVnd } from '../../shared/utils/currency';
import '../../features/listing/components/seller-listings.css';
import { useAuth } from '../../features/auth';
import { sellerSettingsApi, SellerSettings } from '../../features/seller/sellerSettingsApi';
import { publicSellerApi, PublicSellerProfile } from '../../features/seller/publicSellerApi';
import { ordersApi } from '../../features/orders/ordersApi';
import { SellerDashboardSummary } from '../../features/orders/types';
import { listingApi } from '../../features/listing/listingApi';

export const SellerDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [settings, setSettings] = useState<SellerSettings | null>(null);
  const [summary, setSummary] = useState<SellerDashboardSummary | null>(null);
  const [publicProfile, setPublicProfile] = useState<PublicSellerProfile | null>(null);
  const [activeListingsCount, setActiveListingsCount] = useState<number>(0);
  const [totalListingsCount, setTotalListingsCount] = useState<number>(0);
  const [awaitingFeeCount, setAwaitingFeeCount] = useState<number>(0);
  const [rejectedCount, setRejectedCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const userId = user?.userId;

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [settingsRes, summaryRes, productsRes, profileRes] = await Promise.allSettled([
      sellerSettingsApi.getSettings(),
      ordersApi.getSellerDashboardSummary(),
      listingApi.getSellerProducts(0, 100),
      userId ? publicSellerApi.getPublicProfile(userId) : Promise.resolve(null),
    ]);

    if (settingsRes.status === 'fulfilled') {
      setSettings(settingsRes.value);
    }

    if (summaryRes.status === 'fulfilled') {
      setSummary(summaryRes.value);
    } else {
      setError(
        summaryRes.reason instanceof Error
          ? summaryRes.reason.message
          : 'Chưa tải được số liệu đơn hàng.',
      );
    }

    const loadedProfile = profileRes.status === 'fulfilled' ? profileRes.value : null;
    setPublicProfile(loadedProfile);

    if (productsRes.status === 'fulfilled') {
      const items = productsRes.value.items ?? [];
      const activeFromPage = items.filter((item) => item.status === 'ACTIVE').length;
      setAwaitingFeeCount(items.filter((item) => item.status === 'APPROVED_AWAITING_FEE').length);
      setRejectedCount(items.filter((item) => item.status === 'REJECTED').length);
      setTotalListingsCount(productsRes.value.totalElements ?? items.length);
      // Khi đã tải đủ tin thì đếm như trang Tin đăng; nếu thiếu mới dùng số trên trang công khai.
      const hasAll = items.length >= (productsRes.value.totalElements ?? items.length);
      setActiveListingsCount(hasAll ? activeFromPage : loadedProfile?.stats?.activeProductsCount ?? activeFromPage);
    } else if (loadedProfile?.stats) {
      setActiveListingsCount(loadedProfile.stats.activeProductsCount ?? 0);
      setTotalListingsCount(loadedProfile.stats.activeProductsCount ?? 0);
    }

    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const isVerified = settings?.verifiedSeller ?? Boolean(user?.verifiedSeller);
  const hasStoreInfo =
    settings?.hasStoreInfo ??
    (!!settings?.storeName &&
      !!settings?.pickupAddressId &&
      !!settings?.returnAddressId &&
      !!settings?.bankAccountNumberMasked);

  const escrowHeldAmount = summary?.escrowHeldAmount ?? 0;
  const disputedAmount = summary?.disputedAmount ?? 0;
  const ordersToPackCount = summary?.ordersToPackCount ?? 0;
  const shippingOrdersCount = summary?.shippingOrdersCount ?? 0;
  const completedOrdersCount =
    summary?.completedOrdersCount ?? publicProfile?.stats?.completedTransactionsCount ?? 0;
  const averageRating = publicProfile?.stats?.averageRating ?? null;
  const totalReviews = publicProfile?.stats?.totalReviews ?? 0;
  const recentOrders = summary?.recentOrdersToShip ?? [];

  // Số liệu đơn hàng tải lỗi thì để trống, không hiện số 0 dễ hiểu nhầm.
  const figure = (value: ReactNode) => (loading ? '…' : summary ? value : 'Chưa có');
  const todo = [
    { count: ordersToPackCount, text: 'đơn cần đóng gói', to: '/seller/orders', action: 'Xem đơn' },
    { count: summary?.disputedOrdersCount ?? 0, text: 'đơn đang có yêu cầu trả hàng', to: '/seller/orders?tab=DISPUTED', action: 'Trả lời' },
    { count: awaitingFeeCount, text: 'tin đã duyệt, chờ trả phí', to: '/seller/products', action: 'Trả phí' },
    { count: rejectedCount, text: 'tin bị từ chối', to: '/seller/products', action: 'Xem lý do' },
  ].filter((item) => item.count > 0);

  if (loading && !summary && !settings) {
    return <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải tổng quan…</p></div>;
  }

  return (
    <>
      <div className="og-page-head">
        <h1 className="og-title-l">Tổng quan</h1>
        <div className="og-page-head__actions">
          <Button variant="outline" onClick={() => void loadDashboard()} disabled={loading}><Icon name="refresh" size={18} />{loading ? 'Đang tải…' : 'Tải lại'}</Button>
        </div>
      </div>

      {error && <Alert type="danger">{error}{' '}<button className="og-link-button" type="button" onClick={() => void loadDashboard()}>Thử lại</button></Alert>}

      {!loading && (!isVerified || !hasStoreInfo) && (
        <section className="og-open-shop">
          <h2 className="og-title-m">Mở cửa hàng trong ba bước</h2>
          <ol>
            <li className={isVerified ? '' : 'is-now'}><Icon name={isVerified ? 'check' : 'shield'} size={18} />Xác minh danh tính</li>
            <li className={isVerified ? 'is-now' : ''}><Icon name="store" size={18} />Điền nơi lấy hàng và tài khoản nhận tiền</li>
            <li><Icon name="tag" size={18} />Đăng món đầu tiên</li>
          </ol>
          <Link className="og-button og-button--gold" to={isVerified ? '/seller/settings' : '/ekyc/verification'}>{isVerified ? 'Điền thông tin cửa hàng' : 'Xác minh danh tính'}</Link>
        </section>
      )}

      <div className="og-stats">
        <div className="is-ink">
          <span>Tiền đang giữ</span>
          <strong>{figure(formatVnd(escrowHeldAmount))}</strong>
          <small>{disputedAmount > 0 ? `${formatVnd(disputedAmount)} đang chờ xử lý trả hàng` : 'Chuyển cho bạn khi người mua ưng món'}</small>
        </div>
        <div>
          <span>Cần đóng gói</span>
          <strong>{figure(`${ordersToPackCount} đơn`)}</strong>
          {shippingOrdersCount > 0 && <small>{shippingOrdersCount} đơn đang trên đường</small>}
        </div>
        <div>
          <span>Tin đang bán</span>
          <strong>{loading ? '…' : `${activeListingsCount} tin`}</strong>
          <small>Tổng {totalListingsCount} tin</small>
        </div>
        <div>
          <span>Đánh giá</span>
          <strong>{loading ? '…' : averageRating !== null ? `${averageRating.toFixed(1)} / 5` : 'Chưa có'}</strong>
          <small>{completedOrdersCount} đơn hoàn tất, {totalReviews} đánh giá</small>
        </div>
      </div>

      {todo.length > 0 && (
        <section className="og-panel">
          <div className="og-panel__head"><h2 className="og-title-s">Cần làm hôm nay</h2></div>
          <ul className="og-rows">
            {todo.map((item) => (
              <li key={item.text}>
                <span className="og-rows__text"><strong>{item.count} {item.text}</strong></span>
                <Link className="og-button og-button--outline og-button--sm" to={item.to}>{item.action}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="og-panel">
        <div className="og-panel__head"><h2 className="og-title-s">Đơn chờ gửi</h2><Link to="/seller/orders">Tất cả đơn</Link></div>
        {loading ? <p className="og-muted" role="status">Đang tải đơn…</p> : recentOrders.length === 0 ? <p className="og-muted">Chưa có đơn nào chờ gửi.</p> : (
          <ul className="og-rows">
            {recentOrders.map((order) => (
              <li key={order.orderId}>
                <span className="og-rows__text">
                  <strong>{order.productTitle}</strong>
                  <small>Đơn {order.orderId}, <span>{order.partnerName}</span></small>
                </span>
                <StatusBadge category="order" status={order.status} />
                <strong>{formatVnd(order.totalAmount)}</strong>
                <Link to={`/seller/orders/${order.orderId}`} className="og-button og-button--outline og-button--sm">{order.status === 'PAID_HELD' ? 'Xác nhận đơn' : 'Gửi hàng'}</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
};
