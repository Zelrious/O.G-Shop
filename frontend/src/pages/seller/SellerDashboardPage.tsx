import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Card, StatusBadge } from '../../shared/components';
import { useAuth } from '../../features/auth';
import { sellerSettingsApi, SellerSettings } from '../../features/seller/sellerSettingsApi';
import { publicSellerApi, PublicSellerProfile } from '../../features/seller/publicSellerApi';
import { ordersApi } from '../../features/orders/ordersApi';
import { SellerDashboardSummary } from '../../features/orders/types';
import { listingApi } from '../../features/listing/listingApi';

function formatVnd(amount: number | null | undefined): string {
  const safe = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return `${Math.round(safe).toLocaleString('vi-VN')}₫`;
}

export const SellerDashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [settings, setSettings] = useState<SellerSettings | null>(null);
  const [summary, setSummary] = useState<SellerDashboardSummary | null>(null);
  const [publicProfile, setPublicProfile] = useState<PublicSellerProfile | null>(null);
  const [activeListingsCount, setActiveListingsCount] = useState<number>(0);
  const [totalListingsCount, setTotalListingsCount] = useState<number>(0);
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
          : 'Không thể tải dữ liệu tổng quan đơn hàng ký quỹ.',
      );
    }

    const loadedProfile = profileRes.status === 'fulfilled' ? profileRes.value : null;
    setPublicProfile(loadedProfile);

    if (productsRes.status === 'fulfilled') {
      const items = productsRes.value.items ?? [];
      const activeFromPage = items.filter((item) => item.status === 'ACTIVE').length;
      setTotalListingsCount(productsRes.value.totalElements ?? items.length);
      setActiveListingsCount(loadedProfile?.stats?.activeProductsCount ?? activeFromPage);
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)' }}>
            Trung Tâm Bán Hàng
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)' }}>
            Theo dõi dòng tiền ký quỹ, đơn hàng cần đóng gói và tình trạng các món đồ đang niêm yết.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Button variant="outline" size="md" onClick={() => void loadDashboard()} disabled={loading}>
            {loading ? 'Đang tải...' : 'Làm mới dữ liệu'}
          </Button>
          <Link to="/seller/settings">
            <Button variant="outline" size="md">
              Thiết lập gian hàng
            </Button>
          </Link>
          <Button
            variant="gold"
            size="md"
            onClick={() => {
              if (!isVerified) {
                navigate('/ekyc/verification');
              } else if (!hasStoreInfo) {
                navigate('/seller/settings');
              } else {
                navigate('/seller/products/new');
              }
            }}
          >
            Đăng tin bán mới
          </Button>
        </div>
      </div>

      {error && (
        <Alert type="danger">
          {error}{' '}
          <button
            type="button"
            onClick={() => void loadDashboard()}
            style={{
              marginLeft: '8px',
              background: 'none',
              border: 'none',
              color: 'inherit',
              textDecoration: 'underline',
              cursor: 'pointer',
              fontWeight: 700,
            }}
          >
            Thử lại
          </button>
        </Alert>
      )}

      {/* Onboarding Guidance Banners */}
      {!loading && !isVerified && (
        <div
          style={{
            padding: '18px 22px',
            borderRadius: '16px',
            border: '1.5px solid var(--og-color-warning, #f59e0b)',
            backgroundColor: 'rgba(245, 158, 11, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '1.5rem' }}>🛡️</span>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.98rem', color: 'var(--og-color-text-primary)' }}>
                Yêu cầu hoàn tất định danh eKYC trước khi bán hàng
              </div>
              <div style={{ fontSize: '0.86rem', color: 'var(--og-color-text-secondary)', marginTop: '2px' }}>
                Để đảm bảo an toàn giao dịch, bạn cần xác thực CCCD và khuôn mặt trước khi đăng tin bán và nhận thanh toán.
              </div>
            </div>
          </div>
          <Link to="/ekyc/verification">
            <Button variant="gold" size="sm">
              Xác thực danh tính ngay (eKYC)
            </Button>
          </Link>
        </div>
      )}

      {!loading && isVerified && !hasStoreInfo && (
        <div
          style={{
            padding: '18px 22px',
            borderRadius: '16px',
            border: '1.5px solid var(--og-color-primary, #3b82f6)',
            backgroundColor: 'rgba(59, 130, 246, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '1.5rem' }}>🏪</span>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.98rem', color: 'var(--og-color-text-primary)' }}>
                Bước cuối cùng: Đăng ký thông tin gian hàng Người bán
              </div>
              <div style={{ fontSize: '0.86rem', color: 'var(--og-color-text-secondary)', marginTop: '2px' }}>
                Vui lòng điền Kho gửi hàng GHN và Tài khoản ngân hàng nhận tiền quyết toán để mở khóa toàn bộ tính năng bán hàng.
              </div>
            </div>
          </div>
          <Link to="/seller/settings">
            <Button variant="primary" size="sm">
              Hoàn tất thiết lập gian hàng
            </Button>
          </Link>
        </div>
      )}

      {/* KPI Overview Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
        <Card>
          <div style={{ fontSize: '0.85rem', color: 'var(--og-color-text-muted)', marginBottom: '6px' }}>
            Tiền đang bảo vệ tại Escrow (Held)
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-primary)' }}>
            {loading ? '...' : formatVnd(escrowHeldAmount)}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', marginTop: '4px' }}>
            {disputedAmount > 0
              ? `Đang tạm giữ tranh chấp: ${formatVnd(disputedAmount)}`
              : 'Sẽ giải ngân khi người mua xác nhận hoặc hết hạn kiểm tra'}
          </div>
        </Card>

        <Card>
          <div style={{ fontSize: '0.85rem', color: 'var(--og-color-text-muted)', marginBottom: '6px' }}>
            Đơn hàng cần đóng gói
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-warning)' }}>
            {loading ? '...' : `${ordersToPackCount} đơn`}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', marginTop: '2px' }}>
            {!loading && shippingOrdersCount > 0
              ? `${shippingOrdersCount} đơn đang vận chuyển / chờ nhận`
              : 'Xác nhận và bàn giao GHN đúng hạn'}
          </div>
          <Link
            to="/seller/orders"
            style={{
              fontSize: '0.82rem',
              color: 'var(--og-color-primary)',
              fontWeight: 600,
              marginTop: '6px',
              display: 'inline-block',
            }}
          >
            Xem đơn cần xử lý →
          </Link>
        </Card>

        <Card>
          <div style={{ fontSize: '0.85rem', color: 'var(--og-color-text-muted)', marginBottom: '6px' }}>
            Tin đang hiển thị trên sàn
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-text-primary)' }}>
            {loading ? '...' : `${activeListingsCount} tin`}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', marginTop: '2px' }}>
            {!loading ? `Tổng ${totalListingsCount} tin đăng trong kho của bạn` : 'Đang đồng bộ kho tin...'}
          </div>
          <Link
            to="/seller/products"
            style={{
              fontSize: '0.82rem',
              color: 'var(--og-color-primary)',
              fontWeight: 600,
              marginTop: '6px',
              display: 'inline-block',
            }}
          >
            Quản lý kho tin đăng →
          </Link>
        </Card>

        <Card>
          <div style={{ fontSize: '0.85rem', color: 'var(--og-color-text-muted)', marginBottom: '6px' }}>
            Điểm uy tín người bán
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-gold-text)' }}>
            {loading
              ? '...'
              : averageRating !== null
                ? `${averageRating.toFixed(1)} / 5.0`
                : 'Chưa có đánh giá'}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', marginTop: '4px' }}>
            {loading
              ? 'Đang tải thống kê...'
              : `${completedOrdersCount} giao dịch hoàn tất • ${totalReviews} lượt đánh giá`}
          </div>
        </Card>
      </div>

      {/* Real Orders Requiring Packing / Handover */}
      <Card title="Đơn hàng gần nhất cần xác nhận / gửi bưu tá">
        {loading ? (
          <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--og-color-text-muted)' }}>
            Đang tải danh sách đơn hàng cần xử lý...
          </div>
        ) : recentOrders.length === 0 ? (
          <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--og-color-text-muted)' }}>
            Hiện chưa có đơn hàng nào đang chờ đóng gói hoặc bàn giao vận chuyển.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--og-color-border)', color: 'var(--og-color-text-muted)' }}>
                  <th style={{ padding: '12px 8px' }}>Mã đơn</th>
                  <th style={{ padding: '12px 8px' }}>Sản phẩm</th>
                  <th style={{ padding: '12px 8px' }}>Người mua</th>
                  <th style={{ padding: '12px 8px' }}>Số tiền</th>
                  <th style={{ padding: '12px 8px' }}>Trạng thái đơn</th>
                  <th style={{ padding: '12px 8px' }}>Thanh toán</th>
                  <th style={{ padding: '12px 8px' }}>Hành động</th>
                </tr>
              </thead>
              <tbody>
                {recentOrders.map((order) => (
                  <tr key={order.orderId} style={{ borderBottom: '1px solid var(--og-color-border)' }}>
                    <td style={{ padding: '12px 8px', fontWeight: 600 }}>#OG-ORD-{order.orderId}</td>
                    <td style={{ padding: '12px 8px' }}>{order.productTitle}</td>
                    <td style={{ padding: '12px 8px', color: 'var(--og-color-text-secondary)' }}>
                      {order.partnerName}
                    </td>
                    <td style={{ padding: '12px 8px', fontWeight: 700 }}>{formatVnd(order.totalAmount)}</td>
                    <td style={{ padding: '12px 8px' }}>
                      <StatusBadge category="order" status={order.status} />
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <StatusBadge category="payment" status={order.paymentStatus} />
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <Link
                        to={`/seller/orders/${order.orderId}`}
                        className="og-button og-button--outline og-button--sm"
                      >
                        {order.status === 'PAID_HELD' ? 'Xác nhận đơn' : 'Gửi hàng / In phiếu'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
