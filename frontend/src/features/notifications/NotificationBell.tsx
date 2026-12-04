import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { UtilityPopover } from '../../shared/components/Popover/UtilityPopover';
import { Icon } from '../../shared/components/Icon/Icon';
import { notificationApi, type NotificationItem, type NotificationPage } from './notificationApi';
import { useNotificationRouting } from './useNotificationRouting';
import './notifications.css';

export function NotificationBell() {
  const { user } = useAuth();
  const userId = user?.userId;
  const [snapshot, setSnapshot] = useState<{ owner: number; data: NotificationPage } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [markingAll, setMarkingAll] = useState(false);

  const data = snapshot && snapshot.owner === userId ? snapshot.data : null;

  const {
    homePath,
    failedTarget,
    routeFeedback,
    clearRouteFeedback,
    navigateToTarget,
    openNotification,
  } = useNotificationRouting({
    onMarkedRead: (owner, id) => {
      setSnapshot(previous => {
        if (!previous || previous.owner !== owner) return previous;
        const alreadyRead = previous.data.items.find(notice => notice.id === id)?.read ?? false;
        return {
          ...previous,
          data: {
            ...previous.data,
            unreadCount: Math.max(0, previous.data.unreadCount - (alreadyRead ? 0 : 1)),
            items: previous.data.items.map(notice => (notice.id === id ? { ...notice, read: true } : notice)),
          },
        };
      });
    },
    onError: setError,
  });

  useEffect(() => {
    if (!userId) return;
    let ignore = false;
    let fetching = false;
    let activeController: AbortController | null = null;
    setLoading(true);
    setError(null);
    clearRouteFeedback();
    const load = async () => {
      if (fetching || document.hidden) return;
      fetching = true;
      const controller = new AbortController();
      activeController = controller;
      try {
        const result = await notificationApi.list(0, 6, controller.signal);
        if (!ignore && !controller.signal.aborted) {
          setSnapshot({ owner: userId, data: result });
          setError(null);
        }
      } catch (reason) {
        if (!ignore && !controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Chưa tải được thông báo.');
        }
      } finally {
        fetching = false;
        if (activeController === controller) activeController = null;
        if (!ignore && !controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    window.addEventListener('og-notifications-read', load);
    window.addEventListener('og-chat-updated', load);
    document.addEventListener('visibilitychange', load);
    return () => {
      ignore = true;
      activeController?.abort();
      activeController = null;
      window.clearInterval(timer);
      window.removeEventListener('og-notifications-read', load);
      window.removeEventListener('og-chat-updated', load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [userId, revision, clearRouteFeedback]);

  if (!user) return null;

  const markAllAsRead = async () => {
    if (markingAll || !userId) return;
    setMarkingAll(true);
    try {
      await notificationApi.readAll();
      setSnapshot(prev => {
        if (!prev || prev.owner !== userId) return prev;
        return {
          ...prev,
          data: {
            ...prev.data,
            unreadCount: 0,
            items: prev.data.items.map(item => ({ ...item, read: true })),
          },
        };
      });
      window.dispatchEvent(new Event('og-notifications-read'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chưa cập nhật được trạng thái đã đọc.');
    } finally {
      setMarkingAll(false);
    }
  };

  const open = (item: NotificationItem, close: () => void) => {
    void openNotification(item, close);
  };

  return (
    <UtilityPopover
      title="Thông báo"
      icon="bell"
      unread={data?.unreadCount ?? 0}
      onOpen={() => {
        clearRouteFeedback();
        setRevision(value => value + 1);
      }}
    >
      {close => (
        <>
          <div className="og-utility-topbar">
            <Link className="og-utility-top-link" to={homePath} onClick={close}>
              Xem toàn bộ →
            </Link>
            {(data?.unreadCount ?? 0) > 0 && (
              <button
                type="button"
                className="og-utility-top-btn"
                disabled={markingAll}
                onClick={() => void markAllAsRead()}
              >
                {markingAll ? 'Đang xử lý...' : 'Đánh dấu đã xem'}
              </button>
            )}
          </div>
          {error && (
            <p className="og-utility-error" role="alert">
              {error}
            </p>
          )}
          {routeFeedback && (
            <div className="og-utility-error" role="alert">
              <p style={{ margin: '0 0 8px' }}>{routeFeedback.reason}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {routeFeedback.nextStepPath && (
                  <Link
                    className="og-button og-button--primary og-button--sm"
                    to={routeFeedback.nextStepPath}
                    onClick={close}
                  >
                    {routeFeedback.nextStepPath.startsWith('/cart')
                      ? 'Quay lại giỏ hàng'
                      : routeFeedback.nextStepPath.startsWith('/marketplace') ? 'Tìm mặt hàng khác' : 'Hoàn tất xác minh eKYC'}
                  </Link>
                )}
                {routeFeedback.fallbackPath !== routeFeedback.nextStepPath && (
                  <Link
                    className="og-button og-button--outline og-button--sm"
                    to={routeFeedback.fallbackPath}
                    onClick={close}
                  >
                    {routeFeedback.fallbackPath.startsWith('/cart')
                      ? 'Quay lại giỏ hàng'
                      : routeFeedback.fallbackPath.startsWith('/marketplace') ? 'Tìm mặt hàng khác' : 'Về danh sách thông báo'}
                  </Link>
                )}
              </div>
            </div>
          )}
          {failedTarget && (
            <button
              type="button"
              className="og-utility-footer"
              onClick={() => navigateToTarget(failedTarget, close)}
            >
              Mở nội dung dù chưa ghi được đã đọc
            </button>
          )}
          {loading && !data ? (
            <p className="og-utility-empty" role="status">
              Đang tải thông báo...
            </p>
          ) : !data ? (
            <div className="og-utility-empty">
              <button
                type="button"
                className="og-button og-button--outline og-button--sm"
                onClick={() => setRevision(value => value + 1)}
              >
                Thử lại
              </button>
            </div>
          ) : !data.items.length ? (
            <div className="og-utility-empty">
              <strong>Chưa có thông báo</strong>
              <p>Cập nhật giao dịch và tài khoản sẽ xuất hiện tại đây.</p>
            </div>
          ) : (
            <ul className="og-utility-list">
              {data.items.map(item => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="og-utility-row"
                    aria-label={`Mở thông báo: ${item.title}`}
                    onClick={() => open(item, close)}
                  >
                    <span className="og-utility-notice-icon">
                      <Icon
                        name={
                          item.destination === 'CONVERSATION'
                            ? 'message'
                            : item.destination === 'CART_ITEM'
                            ? 'cart'
                            : item.destination === 'ACCOUNT_SELF' || item.destination === 'KTV_ACCOUNT'
                            ? 'user'
                            : 'file'
                        }
                        size={19}
                      />
                    </span>
                    <span className="og-utility-row-body">
                      <strong>{item.title}</strong>
                      <span>{item.content}</span>
                      <small>
                        {new Date(item.createdAt).toLocaleDateString('vi-VN', {
                          day: '2-digit',
                          month: '2-digit',
                        })}
                      </small>
                    </span>
                    {!item.read && <span className="og-utility-unread" aria-label="Chưa đọc" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </UtilityPopover>
  );
}
