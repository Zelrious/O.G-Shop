import { BrowserRouter, Routes, Route, Link, Outlet } from 'react-router-dom';
import { AuthProvider } from '../features/auth';
import { NotificationsPage } from '../pages/NotificationsPage';
import { SystemComplaintsPage } from '../pages/SystemComplaintsPage';
import { AccountStatusPage } from '../pages/AccountStatusPage';
import { VouchersPage } from '../pages/VouchersPage';
import { MessagesPage } from '../pages/MessagesPage';
import { BlockedBuyersPage } from '../pages/BlockedBuyersPage';
import { SellerListingReviewPage } from '../pages/SellerListingReviewPage';
import { ThemeProvider, I18nProvider, DemoProvider, CartProvider } from '../shared/context';
import { ShowcaseApp } from '../features/showcase/ShowcaseApp';
import { ProtectedRoute } from './ProtectedRoute';
import {
  AppLayout,
  GuestLayout,
  SellerLayoutShell,
  AdminLayoutShell,
  KtvLayoutShell,
} from '../shared/layout';
import {
  HomePage,
  LoginPage,
  RegisterPage,
  ForgotPasswordPage,
  ProfilePage,
  SellerVerificationPage,
  MarketplacePage,
  ProductDetailPage,
  CartPage,
  SellerListingsPage,
  CreateListingPage,
  EditListingPage,
  CheckoutPage,
  PaymentPage,
  VnPayReturnPage,
  BuyerOrdersPage,
  BuyerOrderDetailPage,
  SellerOrdersPage,
  SellerOrderDetailPage,
  SellerEkycPage,
  ModerationPage,
  KtvEscrowPage,
  KtvEscrowOrderDetailPage,
  KtvUsersPage,
  KtvDisputesPage,
  KtvKycPage,
  KtvWorkQueuePage,
  KtvComplaintsPage,
  KtvVouchersPage,
  KtvChatModerationPage,
  SellerKpiRewardsPage,
  AdminDashboardPage,
  AdminKtvAccountsPage,
  AdminEmergencyAlertsPage,
  AdminAuditLogsPage,
  AdminSystemFeesPage,
  AdminVouchersPage,
  AdminBroadcastsPage,
  AdminFulfillmentIncidentsPage,
  AdminEscalatedCasesPage,
} from '../pages';
import { SellerDashboardPage } from '../pages/seller/SellerDashboardPage';
import { SellerSettingsPage } from '../pages/seller/SellerSettingsPage';
import { PublicSellerProfilePage } from '../pages/PublicSellerProfilePage';
import './styles.css';
import './ui-theme.css';
import { ChatProvider } from '../features/chat-offer/ChatProvider';
import { RouteExperience } from './RouteExperience';

function NotFoundPage() {
  return (
    <div style={{ textAlign: 'center', padding: '80px 20px' }}>
      <h1 style={{ fontSize: '3rem', margin: '0 0 12px', color: 'var(--og-color-primary)' }}>404</h1>
      <p style={{ color: 'var(--og-color-text-secondary)', marginBottom: '24px' }}>
        Trang bạn tìm kiếm không tồn tại hoặc đã được di chuyển.
      </p>
      <Link to="/" className="og-button og-button--primary">
        Về Trang Chủ
      </Link>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <I18nProvider>
          <DemoProvider>
            <AuthProvider>
              <CartProvider>
                <ChatProvider>
                <RouteExperience />
                <Routes>
                  {/* 1. Guest / Auth Layout Shell */}
                  <Route element={<GuestLayout />}>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/register" element={<RegisterPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  </Route>

                  {/* 2. Main Public & Buyer Marketplace Layout Shell */}
                  <Route element={<AppLayout />}>
                    <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
                    <Route path="/system-complaints" element={<ProtectedRoute allowedRoles={['BUYER', 'SELLER']}><SystemComplaintsPage /></ProtectedRoute>} />
                    <Route path="/account/status" element={<ProtectedRoute allowedRoles={['BUYER', 'SELLER']}><AccountStatusPage /></ProtectedRoute>} />
                    <Route path="/messages" element={<ProtectedRoute allowedRoles={['BUYER', 'SELLER']}><MessagesPage /></ProtectedRoute>} />
                    <Route path="/blocked" element={<ProtectedRoute allowedRoles={['BUYER', 'SELLER']}><BlockedBuyersPage /></ProtectedRoute>} />
                    <Route path="/" element={<HomePage />} />
                    <Route path="/marketplace" element={<MarketplacePage />} />
                    <Route path="/vouchers" element={<ProtectedRoute allowedRoles={['BUYER', 'SELLER']}><VouchersPage /></ProtectedRoute>} />
                    <Route path="/products/:productId" element={<ProductDetailPage />} />
                    <Route path="/sellers/:sellerId" element={<PublicSellerProfilePage />} />
                    <Route path="/cart" element={<CartPage />} />
                  <Route
                    path="/checkout"
                    element={
                      <ProtectedRoute allowedRoles={['BUYER', 'SELLER']}>
                        <CheckoutPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/checkout/payment"
                    element={
                      <ProtectedRoute allowedRoles={['BUYER', 'SELLER']}>
                        <PaymentPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/payment/vnpay-return"
                    element={
                      <ProtectedRoute>
                        <VnPayReturnPage />
                      </ProtectedRoute>
                    }
                  />

                  <Route path="/payment/vnpay-return" element={
                    <ProtectedRoute allowedRoles={['BUYER', 'SELLER']}><VnPayReturnPage /></ProtectedRoute>
                  } />

                  {/* Buyer Orders Management */}
                  <Route
                    path="/orders"
                    element={
                      <ProtectedRoute allowedRoles={['BUYER', 'SELLER']}>
                        <BuyerOrdersPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/orders/:orderId"
                    element={
                      <ProtectedRoute allowedRoles={['BUYER', 'SELLER']}>
                        <BuyerOrderDetailPage />
                      </ProtectedRoute>
                    }
                  />

                  {/* Profile & Identity Verification */}
                  <Route
                    path="/profile"
                    element={
                      <ProtectedRoute>
                        <ProfilePage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/ekyc/verification"
                    element={
                      <ProtectedRoute>
                        <SellerVerificationPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/seller-verification"
                    element={
                      <ProtectedRoute>
                        <SellerVerificationPage />
                      </ProtectedRoute>
                    }
                  />

                  {/* Showcase prototype retains access */}
                  <Route path="/showcase" element={<ShowcaseApp />} />
                  <Route path="/demo" element={<ShowcaseApp />} />
                </Route>

                {/* 3. Seller Center Layout Shell */}
                <Route
                  element={
                    <ProtectedRoute allowedRoles={['SELLER', 'BUYER']}>
                      <SellerLayoutShell />
                    </ProtectedRoute>
                  }
                >
                  <Route path="/seller" element={<SellerDashboardPage />} />
                  <Route path="/seller/dashboard" element={<SellerDashboardPage />} />
                  <Route path="/seller/settings" element={<SellerSettingsPage />} />
                  <Route path="/seller/products" element={<SellerListingsPage />} />
                  <Route path="/seller/listings" element={<SellerListingsPage />} />
                  <Route path="/seller/listings/:productId/review" element={<SellerListingReviewPage />} />
                  <Route path="/seller/products/new" element={<CreateListingPage />} />
                  <Route path="/seller/listings/new" element={<CreateListingPage />} />
                  <Route path="/seller/products/:productId/edit" element={<EditListingPage />} />
                  <Route path="/seller/listings/:productId/edit" element={<EditListingPage />} />
                  <Route path="/seller/orders" element={<SellerOrdersPage />} />
                  <Route path="/seller/blocked" element={<BlockedBuyersPage />} />
                  <Route path="/seller/orders/:orderId" element={<SellerOrderDetailPage />} />
                  <Route path="/seller/verification" element={<SellerEkycPage />} />
                  <Route path="/seller/ekyc" element={<SellerEkycPage />} />
                </Route>

                {/* 4. KTV (Kiểm Tra Viên) Console Layout Shell */}
                <Route
                  element={
                    <ProtectedRoute allowedRoles={['KTV', 'ADMIN']}>
                      <KtvLayoutShell />
                    </ProtectedRoute>
                  }
                >
                  {/* Máy chủ chỉ cho KTV đọc các trang này; tài khoản chỉ có quyền Admin được đưa về /admin. */}
                  <Route element={<ProtectedRoute allowedRoles={['KTV']}><Outlet /></ProtectedRoute>}>
                    <Route path="/ktv" element={<KtvWorkQueuePage />} />
                    <Route path="/ktv/escrow" element={<KtvEscrowPage />} />
                    <Route path="/ktv/escrow/orders/:orderId" element={<KtvEscrowOrderDetailPage />} />
                    <Route path="/ktv/users" element={<KtvUsersPage />} />
                    <Route path="/ktv/kyc" element={<KtvKycPage />} />
                    <Route path="/ktv/complaints" element={<KtvComplaintsPage />} />
                    <Route path="/ktv/complaints/:caseId" element={<KtvComplaintsPage />} />
                    <Route path="/ktv/vouchers" element={<KtvVouchersPage />} />
                    <Route path="/ktv/chat-moderation" element={<KtvChatModerationPage />} />
                  </Route>
                  <Route path="/ktv/moderation" element={<ModerationPage />} />
                  <Route path="/moderation" element={<ModerationPage />} />
                  <Route path="/ktv/notifications" element={<NotificationsPage />} />
                  <Route path="/ktv/disputes" element={<KtvDisputesPage />} />
                  <Route path="/ktv/seller-kpi" element={<SellerKpiRewardsPage />} />
                </Route>

                {/* 5. Admin (Quản Trị Viên) Console Layout Shell */}
                <Route
                  element={
                    <ProtectedRoute allowedRoles={['ADMIN']}>
                      <AdminLayoutShell />
                    </ProtectedRoute>
                  }
                >
                  <Route path="/admin" element={<AdminDashboardPage />} />
                  <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
                  <Route path="/admin/notifications" element={<NotificationsPage />} />
                  <Route path="/admin/ktv-accounts" element={<AdminKtvAccountsPage />} />
                  <Route path="/admin/emergency-alerts" element={<AdminEmergencyAlertsPage />} />
                  <Route path="/admin/audit-logs" element={<AdminAuditLogsPage />} />
                  <Route path="/admin/system-fees" element={<AdminSystemFeesPage />} />
                  <Route path="/admin/vouchers" element={<AdminVouchersPage />} />
                  <Route path="/admin/broadcasts" element={<AdminBroadcastsPage />} />
                  <Route path="/admin/fulfillment-incidents" element={<AdminFulfillmentIncidentsPage />} />
                  <Route path="/admin/escalated-cases" element={<AdminEscalatedCasesPage />} />
                  <Route path="/admin/seller-kpi" element={<SellerKpiRewardsPage />} />
                </Route>

                {/* 404 Fallback */}
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
                </ChatProvider>
              </CartProvider>
            </AuthProvider>
          </DemoProvider>
      </I18nProvider>
    </ThemeProvider>
    </BrowserRouter>
  );
}
