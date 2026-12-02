import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Card, Select } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  adminAlertsApi,
  AdminAlertsOverview,
  PaymentAlertItem,
  PaymentAlertStatusFilter,
} from '../../features/management/adminAlertsApi';
import { notificationApi, notificationTarget } from '../../features/notifications/notificationApi';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '---';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

export const AdminEmergencyAlertsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'NOTIFICATIONS' | 'PAYMENT_ALERTS'>('PAYMENT_ALERTS');
  const [statusFilter, setStatusFilter] = useState<PaymentAlertStatusFilter>('ALL');
  const [overview, setOverview] = useState<AdminAlertsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  const [selectedCase, setSelectedCase] = useState<PaymentAlertItem | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [isResolving, setIsResolving] = useState(false);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminAlertsApi.getOverview(statusFilter);
      setOverview(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải trung tâm cảnh báo & thông báo quản trị.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const handleConfirmResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || isResolving) return;
    if (resolutionNote.trim().length < 5) {
      setResolveError('Ghi chú xử lý cần ít nhất 5 ký tự.');
      return;
    }

    setIsResolving(true);
    setResolveError(null);
    setFeedback(null);
    try {
      const res = await adminAlertsApi.resolvePaymentCase(selectedCase.caseId, resolutionNote.trim());
      setFeedback({ type: 'success', message: res.message });
      setSelectedCase(null);
      setResolutionNote('');
      await loadAlerts();
    } catch (err: unknown) {
      setResolveError(err instanceof Error ? err.message : 'Cập nhật xử lý cảnh báo thất bại.');
    } finally {
      setIsResolving(false);
    }
  };

  const handleMarkNotificationRead = async (id: number) => {
    try {
      await notificationApi.read(id);
      await loadAlerts();
    } catch (err: unknown) {
      setFeedback({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Không thể đánh dấu đã đọc.',
      });
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationApi.readAll();
      setFeedback({ type: 'success', message: 'Đã đánh dấu đã đọc toàn bộ thông báo quản trị.' });
      await loadAlerts();
    } catch (err: unknown) {
      setFeedback({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Không thể đánh dấu đã đọc toàn bộ.',
      });
    }
  };

  const paymentAlerts = overview?.paymentAlerts ?? [];
  const adminNotifications = overview?.adminNotifications ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Trung tâm Thông báo & Cảnh báo vận hành Admin
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Tiếp nhận cảnh báo bất thường cổng thanh toán / đối soát (`payment_reconciliation_cases`) và hộp thư thông báo quản trị trực tiếp từ hệ thống.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAlerts()} disabled={loading}>
          <ConsoleIcons.Refresh size={15} />
          <span style={{ marginLeft: '6px' }}>{loading ? 'Đang tải...' : 'Làm mới'}</span>
        </Button>
      </div>

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* KPI Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>
            Cảnh báo đối soát thanh toán đang mở
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-danger, #dc2626)', marginTop: '4px' }}>
            {loading && !overview ? '...' : overview?.openPaymentAlertsCount ?? 0}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>
            Thông báo quản trị chưa đọc
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-primary)', marginTop: '4px' }}>
            {loading && !overview ? '...' : overview?.unreadAdminNotificationsCount ?? 0}
          </div>
        </Card>
      </div>

      {/* Tabs + Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Button
            variant={activeTab === 'PAYMENT_ALERTS' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('PAYMENT_ALERTS')}
          >
            Cảnh báo đối soát thanh toán ({paymentAlerts.length})
          </Button>
          <Button
            variant={activeTab === 'NOTIFICATIONS' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('NOTIFICATIONS')}
          >
            Thông báo của Admin ({overview?.unreadAdminNotificationsCount ?? 0} chưa đọc)
          </Button>
        </div>

        {activeTab === 'PAYMENT_ALERTS' ? (
          <Select
            hideLabel
            label="Lọc trạng thái cảnh báo"
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as PaymentAlertStatusFilter)}
            options={[
              { value: 'ALL', label: 'Tất cả cảnh báo' },
              { value: 'OPEN', label: 'Đang mở (OPEN)' },
              { value: 'RESOLVED', label: 'Đã khắc phục (RESOLVED)' },
            ]}
          />
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={(overview?.unreadAdminNotificationsCount ?? 0) === 0}
            onClick={() => void handleMarkAllRead()}
          >
            Đánh dấu tất cả đã đọc
          </Button>
        )}
      </div>

      {activeTab === 'PAYMENT_ALERTS' ? (
        loading && !overview ? (
          <Card>
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
              Đang tải cảnh báo đối soát thanh toán...
            </div>
          </Card>
        ) : paymentAlerts.length === 0 ? (
          <Card>
            <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
              <div style={{ fontWeight: 700, color: 'var(--og-color-text-primary)', marginBottom: '6px' }}>
                Hệ thống thanh toán vận hành ổn định
              </div>
              <div>Hiện không có cảnh báo bất thường thanh toán nào khớp bộ lọc.</div>
            </div>
          </Card>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {paymentAlerts.map((item) => {
              const isOpen = item.caseStatus === 'OPEN';
              return (
                <Card key={item.caseId}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            padding: '3px 8px',
                            borderRadius: '6px',
                            fontSize: '0.73rem',
                            fontWeight: 700,
                            background: item.severity === 'CRITICAL'
                              ? 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.14))'
                              : 'rgba(217, 119, 6, 0.14)',
                            color: item.severity === 'CRITICAL'
                              ? 'var(--og-color-danger, #dc2626)'
                              : 'var(--og-color-warning, #d97706)',
                          }}
                        >
                          {item.severity}
                        </span>
                        <strong style={{ color: 'var(--og-color-text-primary)' }}>
                          Hồ sơ #{item.caseId} • {item.caseType}
                        </strong>
                        <span style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)' }}>
                          Lúc {formatDateTime(item.createdAt)}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            padding: '3px 9px',
                            borderRadius: '12px',
                            fontSize: '0.73rem',
                            fontWeight: 700,
                            background: isOpen ? 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.14))' : 'rgba(22, 163, 74, 0.14)',
                            color: isOpen ? 'var(--og-color-danger, #dc2626)' : 'var(--og-color-success, #16a34a)',
                          }}
                        >
                          {isOpen ? 'CHƯA XỬ LÝ' : 'ĐÃ KHẮC PHỤC'}
                        </span>
                        {isOpen && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              setSelectedCase(item);
                              setResolutionNote(item.resolutionNote ?? '');
                              setResolveError(null);
                            }}
                          >
                            Ghi nhận xử lý xong
                          </Button>
                        )}
                      </div>
                    </div>

                    <div style={{ fontSize: '0.86rem', color: 'var(--og-color-text-secondary)' }}>
                      Nguồn: <strong>{item.sourceType}</strong>
                      {item.orderId !== null && <> • Đơn hàng: <strong>#OG-ORD-{item.orderId}</strong></>}
                      {item.vnpTransactionNo && <> • Mã GD VNPay: <code>{item.vnpTransactionNo}</code></>}
                    </div>

                    {item.resolutionNote && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          background: 'var(--og-color-bg)',
                          border: '1px solid var(--og-color-border)',
                          fontSize: '0.85rem',
                        }}
                      >
                        <strong>Kết quả xử lý ({item.assignedTo || 'Admin'}):</strong> {item.resolutionNote}
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : adminNotifications.length === 0 ? (
        <Card>
          <div style={{ padding: '32px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
            Hiện chưa có thông báo quản trị nào trong hộp thư của bạn.
          </div>
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {adminNotifications.map((n) => {
            const targetPath = notificationTarget(
              {
                id: n.id,
                type: n.type,
                title: n.title,
                content: n.content,
                read: n.read,
                createdAt: n.createdAt,
                destination: n.destination as never,
                productId: n.productId,
                userId: n.targetUserId,
                orderId: n.orderId,
              },
              ['ADMIN'],
            );
            return (
              <Card key={n.id}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                      {!n.read && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: '10px',
                            fontSize: '0.7rem',
                            fontWeight: 700,
                            background: 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.14))',
                            color: 'var(--og-color-danger, #dc2626)',
                          }}
                        >
                          MỚI
                        </span>
                      )}
                      <strong style={{ color: 'var(--og-color-text-primary)' }}>{n.title}</strong>
                      <span style={{ fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>
                        {formatDateTime(n.createdAt)}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.88rem', color: 'var(--og-color-text-secondary)' }}>{n.content}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {targetPath && (
                      <Link to={targetPath} className="og-button og-button--outline og-button--sm">
                        Mở xử lý →
                      </Link>
                    )}
                    {!n.read && (
                      <Button variant="outline" size="sm" onClick={() => void handleMarkNotificationRead(n.id)}>
                        Đánh dấu đã đọc
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Resolve Payment Alert Modal */}
      {selectedCase && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Đóng cảnh báo đối soát #${selectedCase.caseId}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
          }}
        >
          <div
            style={{
              background: 'var(--og-color-surface)',
              borderRadius: '14px',
              border: '1px solid var(--og-color-border)',
              padding: '24px',
              width: '100%',
              maxWidth: '520px',
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
              Xác nhận hoàn tất xử lý cảnh báo #{selectedCase.caseId}
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: '0.85rem', color: 'var(--og-color-text-secondary)' }}>
              Loại sự cố: <strong>{selectedCase.caseType}</strong>
              {selectedCase.orderId !== null && <> • Đơn #OG-ORD-{selectedCase.orderId}</>}
            </p>
            {resolveError && <div style={{ marginBottom: '12px' }}><Alert type="danger">{resolveError}</Alert></div>}
            <form onSubmit={handleConfirmResolve} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label htmlFor="alert-resolution-note" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                  Biên bản / Ghi chú khắc phục (tối thiểu 5 ký tự) *
                </label>
                <textarea
                  id="alert-resolution-note"
                  rows={4}
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  required
                  disabled={isResolving}
                  placeholder="VD: Đã đối soát giao dịch VNPay và cập nhật trạng thái hoàn tiền cho người mua..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--og-color-border-strong)',
                    background: 'var(--og-color-surface)',
                    color: 'var(--og-color-text-primary)',
                    fontSize: '0.88rem',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <Button variant="outline" size="sm" type="button" disabled={isResolving} onClick={() => setSelectedCase(null)}>
                  Hủy bỏ
                </Button>
                <Button variant="primary" size="sm" type="submit" isLoading={isResolving}>
                  Xác nhận hoàn tất
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
