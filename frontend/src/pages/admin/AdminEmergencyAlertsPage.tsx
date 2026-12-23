import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert, Badge, Button, EmptyState, InfoList, LoadingSkeleton, Modal, PageHeader, ReasonField, Select, StatCard, StatRow,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  adminAlertsApi, type AdminAlertsOverview, type AdminNotificationAlert, type PaymentAlertItem, type PaymentAlertStatusFilter,
} from '../../features/management/adminAlertsApi';
import { formatDateTime, paymentCaseLabel, paymentSourceLabel, severityMeta } from '../../features/management/adminOpsLabels';
import { notificationApi, notificationTarget } from '../../features/notifications/notificationApi';

const MIN_NOTE = 5;
const FILTERS = [
  { value: 'ALL', label: 'Tất cả cảnh báo' },
  { value: 'OPEN', label: 'Chưa xử lý' },
  { value: 'RESOLVED', label: 'Đã xử lý' },
];
const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function PaymentAlert({ item, onResolve }: { item: PaymentAlertItem; onResolve: () => void }) {
  const open = item.caseStatus === 'OPEN';
  const severity = severityMeta(item.severity);
  return (
    <li className="og-cx-alert">
      <header>
        <h3>#{item.caseId} · {paymentCaseLabel(item.caseType)}</h3>
        <Badge variant={open ? severity.variant : 'success'}>{open ? severity.label : 'Đã xử lý'}</Badge>
      </header>
      <InfoList
        items={[
          { label: 'Nguồn', value: paymentSourceLabel(item.sourceType) },
          { label: 'Phát hiện', value: formatDateTime(item.createdAt) },
          ...(item.orderId !== null ? [{ label: 'Đơn hàng', value: `ORD-${item.orderId}` }] : []),
          ...(item.vnpTransactionNo ? [{ label: 'Mã giao dịch VNPay', value: item.vnpTransactionNo }] : []),
          ...(item.resolutionNote ? [{ label: 'Biên bản khắc phục', value: <>{item.resolutionNote}<small className="og-cx-info__sub">{[item.assignedTo, item.resolvedAt && formatDateTime(item.resolvedAt)].filter(Boolean).join(' · ')}</small></> }] : []),
        ]}
      />
      {open && <Button size="sm" onClick={onResolve}>Ghi nhận xử lý xong</Button>}
    </li>
  );
}

function AdminNotice({ item, busy, onRead }: { item: AdminNotificationAlert; busy: boolean; onRead: () => void }) {
  const target = notificationTarget({ ...item, destination: item.destination as never, userId: item.targetUserId }, ['ADMIN']);
  return (
    <li className={`og-cx-notice ${item.read ? '' : 'og-cx-notice--unread'}`}>
      <strong>{item.title}{!item.read && <span className="og-sr-only"> (chưa đọc)</span>}</strong>
      <p>{item.content}</p>
      <div>
        <small>{formatDateTime(item.createdAt)}</small>
        {target && <Link to={target}>Mở xử lý</Link>}
        {!item.read && <Button variant="ghost" size="sm" disabled={busy} onClick={onRead}>Đánh dấu đã đọc</Button>}
      </div>
    </li>
  );
}

export function AdminEmergencyAlertsPage() {
  const [filter, setFilter] = useState<PaymentAlertStatusFilter>('ALL');
  const [data, setData] = useState<AdminAlertsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [selected, setSelected] = useState<PaymentAlertItem | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [resolving, setResolving] = useState(false);
  const [marking, setMarking] = useState(false);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const overview = await adminAlertsApi.getOverview(filter);
      if (current === sequence.current) setData(overview);
    } catch (err) {
      if (current === sequence.current) setError(message(err, 'Không thể tải cảnh báo. Vui lòng thử lại.'));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openResolve = (item: PaymentAlertItem) => {
    setSelected(item);
    setNote('');
    setNoteError('');
  };

  async function resolve() {
    if (!selected) return;
    setResolving(true);
    setNoteError('');
    try {
      const res = await adminAlertsApi.resolvePaymentCase(selected.caseId, note.trim());
      setFeedback({ type: 'success', text: res.message });
      setSelected(null);
      await load();
    } catch (err) {
      setNoteError(message(err, 'Chưa ghi nhận được kết quả xử lý.'));
    } finally {
      setResolving(false);
    }
  }

  async function markRead(id?: number) {
    setMarking(true);
    try {
      await (id === undefined ? notificationApi.readAll() : notificationApi.read(id));
      await load();
    } catch (err) {
      setFeedback({ type: 'danger', text: message(err, 'Không thể đánh dấu đã đọc.') });
    } finally {
      setMarking(false);
    }
  }

  const alerts = data?.paymentAlerts ?? [];
  const notices = data?.adminNotifications ?? [];
  const unread = data?.unreadAdminNotificationsCount ?? 0;

  return (
    <section className="og-cx-page" aria-label="Cảnh báo khẩn">
      <PageHeader
        title="Cảnh báo khẩn"
        description="Cảnh báo đối soát thanh toán cần biên bản khắc phục, và thông báo quản trị từ KTV hoặc hệ thống."
        actions={<Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>}
      />
      {feedback && <Alert type={feedback.type} role={feedback.type === 'success' ? 'status' : 'alert'}>{feedback.text}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}
      <StatRow>
        <StatCard label="Cảnh báo thanh toán chưa xử lý" value={data?.openPaymentAlertsCount ?? '—'} tone={data?.openPaymentAlertsCount ? 'danger' : 'neutral'} icon={<ConsoleIcons.AlertTriangle size={18} />} />
        <StatCard label="Thông báo chưa đọc" value={data ? unread : '—'} tone={unread > 0 ? 'info' : 'neutral'} icon={<ConsoleIcons.BellRing size={18} />} />
      </StatRow>

      <div className="og-cx-wide">
        <section className="og-cx-panel" aria-label="Cảnh báo đối soát thanh toán" aria-busy={loading}>
          <div className="og-cx-panel__head">
            <div>
              <h2>Cảnh báo đối soát thanh toán</h2>
              <p>Tối đa 50 cảnh báo, chưa xử lý xếp trước</p>
            </div>
            <Select hideLabel label="Trạng thái cảnh báo" size="sm" value={filter} onChange={(value) => setFilter(value as PaymentAlertStatusFilter)} options={FILTERS} />
          </div>
          {!data ? loading && <LoadingSkeleton height={200} /> : alerts.length === 0 ? (
            <EmptyState title="Không có cảnh báo" description={filter === 'ALL' ? 'Chưa ghi nhận bất thường thanh toán nào.' : 'Không có cảnh báo ở trạng thái này.'} />
          ) : (
            <ul className="og-cx-alerts">{alerts.map((item) => <PaymentAlert key={item.caseId} item={item} onResolve={() => openResolve(item)} />)}</ul>
          )}
        </section>

        <section className="og-cx-panel" aria-label="Thông báo quản trị" aria-busy={loading}>
          <div className="og-cx-panel__head">
            <div>
              <h2>Thông báo quản trị</h2>
              <p>{unread} chưa đọc</p>
            </div>
            <Button variant="outline" size="sm" disabled={marking || unread === 0} onClick={() => void markRead()}>Đọc tất cả</Button>
          </div>
          {!data ? loading && <LoadingSkeleton height={200} /> : notices.length === 0 ? (
            <EmptyState title="Chưa có thông báo" description="Hồ sơ chuyển cấp và thay đổi hệ thống sẽ xuất hiện tại đây." />
          ) : (
            <ul className="og-cx-notices">{notices.map((item) => <AdminNotice key={item.id} item={item} busy={marking} onRead={() => void markRead(item.id)} />)}</ul>
          )}
        </section>
      </div>

      {selected && (
        <Modal
          title={`Ghi nhận xử lý cảnh báo #${selected.caseId}`}
          busy={resolving}
          onClose={() => setSelected(null)}
          footer={
            <>
              <Button variant="ghost" size="sm" disabled={resolving} onClick={() => setSelected(null)}>Quay lại</Button>
              <Button size="sm" isLoading={resolving} disabled={note.trim().length < MIN_NOTE} onClick={() => void resolve()}>Xác nhận hoàn tất</Button>
            </>
          }
        >
          <div className="og-cx-stack">
            <p>{paymentCaseLabel(selected.caseType)}{selected.orderId !== null && ` · Đơn ORD-${selected.orderId}`}</p>
            {noteError && <Alert type="danger">{noteError}</Alert>}
            <ReasonField id="alert-resolution-note" label="Biên bản khắc phục" required maxLength={1000} value={note} onChange={setNote} disabled={resolving} placeholder="Đã kiểm tra gì với VNPay, kết quả và cách khắc phục…" hint={`Ít nhất ${MIN_NOTE} ký tự. Bước này chỉ đóng cảnh báo, không tự hoàn tiền.`} />
          </div>
        </Modal>
      )}
    </section>
  );
}
