import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../features/auth';
import {
  notificationApi,
  NotificationAuthRequiredError,
  notificationTarget,
  type NotificationItem,
  type NotificationPage,
} from '../features/notifications/notificationApi';
import { PENDING_RESUME_STORAGE_KEY, useNotificationRouting } from '../features/notifications/useNotificationRouting';
import { Alert } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import '../features/notifications/notifications.css';

export function NotificationsPage() {
  const { user, logout } = useAuth();
  const userId = user?.userId;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedNotificationId = Number(searchParams.get('notificationId')) || null;
  const resumeNotificationId = Number(searchParams.get('resumeNotificationId')) || null;

  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState<{ owner: number | undefined; data: NotificationPage } | null>(null);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [detailState, setDetailState] = useState<{
    owner: number | undefined;
    notificationId: number;
    item: NotificationItem | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const resumedKeyRef = useRef<string | null>(null);

  const data = snapshot && snapshot.owner === userId ? snapshot.data : null;

  const markLocalItemRead = useCallback((owner: number, id: number) => {
    setSnapshot(old => {
      if (!old || old.owner !== owner) return old;
      const alreadyRead = old.data.items.find(i => i.id === id)?.read ?? false;
      if (alreadyRead) return old;
      return {
        ...old,
        data: {
          ...old.data,
          unreadCount: Math.max(0, old.data.unreadCount - 1),
          items: old.data.items.map(i => (i.id === id ? { ...i, read: true } : i)),
        },
      };
    });
  }, []);

  const {
    homePath,
    failedTarget,
    routeFeedback,
    clearRouteFeedback,
    openNotification,
    resumeNotification,
  } = useNotificationRouting({
    onMarkedRead: markLocalItemRead,
    onError: setError,
  });

  useEffect(() => {
    setPage(0);
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    let ignore = false;
    setLoading(true);
    setError(null);
    clearRouteFeedback();
    notificationApi
      .list(page, 20, controller.signal)
      .then(result => {
        if (!ignore && !controller.signal.aborted) setSnapshot({ owner: userId, data: result });
      })
      .catch((e: unknown) => {
        if (!ignore && !controller.signal.aborted) setError(e instanceof Error ? e.message : 'Không tải được thông báo.');
      })
      .finally(() => {
        if (!ignore && !controller.signal.aborted) setLoading(false);
      });
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [page, refresh, userId, clearRouteFeedback]);

  const resumeNotificationRef = useRef(resumeNotification);
  useLayoutEffect(() => {
    resumeNotificationRef.current = resumeNotification;
  }, [resumeNotification]);

  // Resume pending notification open after login or eKYC completion
  useEffect(() => {
    if (!resumeNotificationId || !userId) return;
    let cancelled = false;
    try {
      window.sessionStorage.removeItem(PENDING_RESUME_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    const key = `${userId}:${resumeNotificationId}`;
    if (resumedKeyRef.current === key) return;
    resumedKeyRef.current = key;
    void resumeNotificationRef.current(resumeNotificationId).then(navigated => {
      if (cancelled || navigated) return;
      setSearchParams(
        prev => {
          if (!prev.has('resumeNotificationId')) return prev;
          const next = new URLSearchParams(prev);
          next.delete('resumeNotificationId');
          return next;
        },
        { replace: true }
      );
    });
    return () => {
      cancelled = true;
      if (resumedKeyRef.current === key) {
        resumedKeyRef.current = null;
      }
    };
  }, [resumeNotificationId, userId, setSearchParams]);

  // Load selected notification detail (e.g. ADMIN_BROADCAST on any page or direct URL/reload)
  useEffect(() => {
    if (!selectedNotificationId || !userId) {
      setDetailState(null);
      return;
    }

    const controller = new AbortController();
    let ignore = false;
    setDetailState({
      owner: userId,
      notificationId: selectedNotificationId,
      item: null,
      loading: true,
      error: null,
    });

    const loadDetail = async () => {
      try {
        const fetched =
          typeof notificationApi.getDetail === 'function'
            ? await notificationApi.getDetail(selectedNotificationId, controller.signal)
            : null;

        if (ignore || controller.signal.aborted) return;

        if (!fetched) {
          setDetailState({
            owner: userId,
            notificationId: selectedNotificationId,
            item: null,
            loading: false,
            error: 'Thông báo không còn tồn tại hoặc bạn không có quyền truy cập.',
          });
          return;
        }

        setDetailState({
          owner: userId,
          notificationId: selectedNotificationId,
          item: fetched,
          loading: false,
          error: null,
        });

        if (!fetched.read) {
          try {
            await notificationApi.read(fetched.id);
            if (!ignore && !controller.signal.aborted) {
              markLocalItemRead(userId, fetched.id);
              setDetailState(prev =>
                prev && prev.owner === userId && prev.notificationId === fetched.id && prev.item
                  ? { ...prev, item: { ...prev.item, read: true } }
                  : prev
              );
              window.dispatchEvent(new Event('og-notifications-read'));
            }
          } catch (readErr: unknown) {
            if (!ignore && !controller.signal.aborted) {
              setError(readErr instanceof Error ? readErr.message : 'Chưa cập nhật được trạng thái đã đọc.');
            }
          }
        }
      } catch (err: unknown) {
        if (ignore || controller.signal.aborted) return;
        if (err instanceof NotificationAuthRequiredError) {
          await logout?.();
          navigate('/login', {
            state: {
              from: location,
              notice: err.message,
            },
          });
          return;
        }
        setDetailState({
          owner: userId,
          notificationId: selectedNotificationId,
          item: null,
          loading: false,
          error: err instanceof Error ? err.message : 'Không tải được chi tiết thông báo.',
        });
      }
    };

    void loadDetail();
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [selectedNotificationId, userId, markLocalItemRead, logout, navigate, location]);

  const markAllAsRead = async () => {
    if (markingAll || !data) return;
    setMarkingAll(true);
    setError(null);
    try {
      await notificationApi.readAll();
      setSnapshot(old =>
        old && old.owner === userId
          ? {
              ...old,
              data: {
                ...old.data,
                unreadCount: 0,
                items: old.data.items.map(item => ({ ...item, read: true })),
              },
            }
          : old
      );
      window.dispatchEvent(new Event('og-notifications-read'));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Chưa cập nhật được trạng thái đã đọc toàn bộ.');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleItemClick = (item: NotificationItem) => {
    void openNotification(item);
  };

  const activeDetail =
    selectedNotificationId && detailState && detailState.owner === userId && detailState.notificationId === selectedNotificationId
      ? detailState
      : null;

  const selectedBroadcast =
    activeDetail?.item ??
    (selectedNotificationId && !activeDetail?.error && data
      ? data.items.find(i => i.id === selectedNotificationId) ?? null
      : null);

  const closeSelectedBroadcast = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('notificationId');
    setSearchParams(next, { replace: true });
    setDetailState(null);
  };

  return (
    <section className="og-notifications-page">
      <header className="og-notifications-header">
        <div>
          <span className="og-eyebrow">HOẠT ĐỘNG CỦA BẠN</span>
          <h1>Thông báo</h1>
          <p>
            {data?.unreadCount ?? 0} thông báo chưa đọc
            {data && ` • Tổng số ${data.totalElements} thông báo`}
          </p>
        </div>
        <div className="og-notifications-actions">
          {(data?.unreadCount ?? 0) > 0 && (
            <button
              type="button"
              className="og-button og-button--primary og-button--sm"
              disabled={markingAll || loading}
              onClick={() => void markAllAsRead()}
            >
              {markingAll ? 'Đang xử lý...' : 'Đánh dấu đã đọc hết'}
            </button>
          )}
          <button
            type="button"
            className="og-button og-button--outline og-button--sm"
            disabled={loading}
            onClick={() => setRefresh(n => n + 1)}
          >
            Làm mới
          </button>
        </div>
      </header>

      {error && (
        <div role="alert">
          <Alert type="danger">{error}</Alert>
        </div>
      )}

      {routeFeedback && (
        <div role="alert" style={{ marginBottom: 16 }}>
          <Alert type={routeFeedback.status === 'REQUIRES_EKYC' ? 'warning' : 'danger'}>
            <div>
              <p style={{ margin: '0 0 10px' }}>{routeFeedback.reason}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {routeFeedback.nextStepPath && (
                  <Link to={routeFeedback.nextStepPath} className="og-button og-button--primary og-button--sm">
                    {routeFeedback.nextStepPath.startsWith('/cart')
                      ? 'Quay lại giỏ hàng'
                      : routeFeedback.nextStepPath.startsWith('/marketplace') ? 'Tìm mặt hàng khác' : 'Hoàn tất xác minh eKYC'}
                  </Link>
                )}
                {routeFeedback.fallbackPath !== routeFeedback.nextStepPath && (
                  <Link
                    to={routeFeedback.fallbackPath}
                    className="og-button og-button--outline og-button--sm"
                    onClick={() => clearRouteFeedback()}
                  >
                    {routeFeedback.fallbackPath.startsWith('/cart')
                      ? 'Quay lại giỏ hàng'
                      : routeFeedback.fallbackPath.startsWith('/marketplace') ? 'Tìm mặt hàng khác' : 'Về danh sách thông báo'}
                  </Link>
                )}
              </div>
            </div>
          </Alert>
        </div>
      )}

      {failedTarget && (
        <div style={{ marginBottom: 16 }}>
          <Link to={failedTarget} className="og-button og-button--outline og-button--sm">
            Mở nội dung dù chưa ghi được đã đọc
          </Link>
        </div>
      )}

      {activeDetail?.loading && !selectedBroadcast && (
        <div role="status" aria-busy="true" style={{ marginBottom: 16 }}>
          <p>Đang tải chi tiết thông báo...</p>
        </div>
      )}

      {activeDetail?.error && (
        <div role="alert" style={{ marginBottom: 16 }}>
          <Alert type="danger">
            <div>
              <p style={{ margin: '0 0 10px' }}>{activeDetail.error}</p>
              <Link
                to={homePath}
                className="og-button og-button--outline og-button--sm"
                onClick={closeSelectedBroadcast}
              >
                Về danh sách thông báo
              </Link>
            </div>
          </Alert>
        </div>
      )}

      {selectedBroadcast && (
        <aside
          aria-label="Chi tiết thông báo"
          style={{
            marginBottom: 20,
            padding: 20,
            borderRadius: 12,
            border: '1px solid var(--og-color-primary, #166534)',
            background: '#f0fdf4',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div>
              <span className="og-eyebrow">CHI TIẾT THÔNG BÁO</span>
              <h2 style={{ margin: '4px 0 6px' }}>{selectedBroadcast.title}</h2>
              <time dateTime={selectedBroadcast.createdAt} style={{ fontSize: '0.85rem', color: '#4b5563' }}>
                {new Date(selectedBroadcast.createdAt).toLocaleString('vi-VN')}
              </time>
            </div>
            <button
              type="button"
              className="og-button og-button--outline og-button--sm"
              onClick={closeSelectedBroadcast}
            >
              Đóng chi tiết
            </button>
          </div>
          <p style={{ marginTop: 12, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
            {selectedBroadcast.content}
          </p>
        </aside>
      )}

      {loading ? (
        <div className="og-notification-loading" aria-busy="true" role="status">
          <p>Đang tải thông báo...</p>
        </div>
      ) : !data ? null : !data.items.length ? (
        <div className="og-notification-empty">
          <div className="og-notification-empty-icon">
            <Icon name="bell" size={40} />
          </div>
          <h2>Chưa có thông báo</h2>
          <p>Cập nhật giao dịch, đơn hàng, trao đổi và kiểm duyệt sẽ xuất hiện tại đây.</p>
        </div>
      ) : (
        <ul className="og-notification-list">
          {data.items.map(item => {
            const isClickable = Boolean(notificationTarget(item, user?.roles ?? []));
            return (
              <li
                key={item.id}
                className={`og-notification-item ${!item.read ? 'is-unread' : ''} ${isClickable ? 'is-clickable' : ''}`}
                tabIndex={0}
                role="button"
                onClick={() => handleItemClick(item)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleItemClick(item);
                  }
                }}
                aria-label={`Mở thông báo: ${item.title}`}
              >
                <div className="og-notification-item-icon" aria-hidden="true">
                  <Icon
                    name={
                      item.destination === 'CONVERSATION'
                        ? 'message'
                        : item.destination === 'VOUCHER_WALLET' ||
                          item.destination === 'ADMIN_VOUCHERS' ||
                          item.destination === 'KTV_VOUCHERS'
                        ? 'tag'
                        : item.destination === 'ACCOUNT_SELF' || item.destination === 'KTV_ACCOUNT'
                        ? 'user'
                        : 'package'
                    }
                    size={20}
                  />
                </div>
                <article className="og-notification-body">
                  <div className="og-notification-top">
                    <div className="og-notification-heading-wrap">
                      {!item.read && <span className="og-notification-dot" aria-label="Chưa đọc" />}
                      <h2>{item.title}</h2>
                    </div>
                    <time dateTime={item.createdAt}>
                      {new Date(item.createdAt).toLocaleString('vi-VN')}
                    </time>
                  </div>
                  <p>{item.content}</p>
                </article>
                <div className="og-notification-action-arrow" aria-hidden="true">
                  <Icon name="chevron" size={18} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data && data.totalElements > data.size && (
        <nav className="og-notification-pages" aria-label="Trang thông báo">
          <button
            type="button"
            className="og-button og-button--outline og-button--sm"
            disabled={loading || page === 0}
            onClick={() => setPage(n => n - 1)}
          >
            Trang trước
          </button>
          <span>
            {page + 1} / {Math.ceil(data.totalElements / data.size)}
          </span>
          <button
            type="button"
            className="og-button og-button--outline og-button--sm"
            disabled={loading || (page + 1) * data.size >= data.totalElements}
            onClick={() => setPage(n => n + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}
    </section>
  );
}
