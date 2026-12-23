import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../features/auth';
import { Alert, Badge, Button, DataTable, EmptyState, LoadingSkeleton, PageHeader, StatCard, StatRow } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatDuration, formatWaiting } from '../../shared/utils/elapsed';
import { dueState, loadWorkQueues, prioritize, type WorkItem, type WorkQueueKey, type WorkQueues } from './ktvWorkQueue';

const QUEUES: { key: WorkQueueKey; label: string; hint: string; to: string; icon: keyof typeof ConsoleIcons }[] = [
  { key: 'listings', label: 'Tin đăng chờ duyệt', hint: 'Mở Kiểm duyệt tin đăng', to: '/ktv/moderation', icon: 'FileCheck' },
  { key: 'kyc', label: 'Hồ sơ eKYC chờ duyệt', hint: 'Mở Duyệt eKYC', to: '/ktv/kyc', icon: 'IdCard' },
  { key: 'disputes', label: 'Tranh chấp & trả hàng', hint: 'Mở Tranh chấp & trả hàng', to: '/ktv/disputes', icon: 'Scale' },
  { key: 'chat', label: 'Tin nhắn bị báo cáo', hint: 'Mở Kiểm duyệt tin nhắn', to: '/ktv/chat-moderation', icon: 'MessageAlert' },
  { key: 'complaints', label: 'Khiếu nại hệ thống', hint: 'Mở Khiếu nại hệ thống', to: '/ktv/complaints', icon: 'AlertTriangle' },
];
const VISIBLE_ROWS = 15;

function DueCell({ item, now }: { item: WorkItem; now: number }) {
  const state = dueState(item.dueAt, now);
  if (state === 'none') return <span aria-label="Không có hạn">—</span>;
  const gap = formatDuration(Math.abs(Date.parse(item.dueAt!) - now));
  return <span className={state === 'ok' ? undefined : 'og-cx-overdue'}>{state === 'overdue' ? `Quá hạn ${gap}` : `Còn ${gap}`}</span>;
}

export function KtvWorkQueuePage() {
  const { user } = useAuth();
  const isKtvRole = Boolean(user?.roles?.includes('KTV'));
  const [queues, setQueues] = useState<WorkQueues | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    const next = await loadWorkQueues(isKtvRole);
    if (current !== sequence.current) return;
    setQueues(next);
    setLoadedAt(Date.now());
    setLoading(false);
  }, [isKtvRole]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = queues ? prioritize(queues, loadedAt) : [];
  const failed = queues ? QUEUES.filter((queue) => queues[queue.key] === null) : [];
  const total = queues ? QUEUES.reduce((sum, queue) => sum + (queues[queue.key]?.total ?? 0), 0) : 0;
  const shown = items.slice(0, VISIBLE_ROWS);

  return (
    <section className="og-cx-page" aria-label="Việc cần làm">
      <PageHeader
        title="Việc cần làm"
        description={queues ? `${total} việc đang chờ${failed.length ? ', chưa tính hàng đợi tải lỗi' : ''}.` : 'Đang tổng hợp các hàng đợi…'}
        actions={
          <>
            <Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>
            {items[0] && <Link className="og-button og-button--primary" to={items[0].to}>Xử lý việc gấp nhất</Link>}
          </>
        }
      />
      {failed.length > 0 && (
        <Alert type="warning">Chưa tải được: {failed.map((queue) => queue.label.toLocaleLowerCase('vi').replace('ekyc', 'eKYC')).join(', ')}. Bấm Làm mới để thử lại.</Alert>
      )}
      <StatRow>
        {QUEUES.map((queue) => {
          const Icon = ConsoleIcons[queue.icon];
          return (
            <StatCard
              key={queue.key}
              label={queue.label}
              value={queues ? queues[queue.key]?.total ?? '—' : '…'}
              hint={<Link to={queue.to}>{queue.hint}</Link>}
              icon={<Icon size={18} />}
            />
          );
        })}
      </StatRow>
      <div className="og-cx-panel" aria-busy={loading}>
        <header className="og-cx-detail__head">
          <div>
            <div className="og-cx-detail__title"><h2>Hàng đợi ưu tiên</h2></div>
            <p>Việc sắp hoặc đã quá hạn ở trên, sau đó là việc chờ lâu nhất. Bảng gồm các việc đầu mỗi hàng đợi; mở từng hàng đợi để xem đủ.</p>
          </div>
        </header>
        {!queues ? <LoadingSkeleton /> : shown.length === 0 ? (
          failed.length ? null : <EmptyState title="Không còn việc chờ" description="Việc mới sẽ xuất hiện khi bạn làm mới trang." />
        ) : (
          <DataTable
            caption="Hàng đợi ưu tiên"
            rows={shown}
            rowKey={(item) => item.id}
            columns={[
              { key: 'type', header: 'Loại việc', render: (item) => item.type },
              { key: 'title', header: 'Đối tượng', width: '40%', render: (item) => <><span>{item.title}</span>{item.detail && <small>{item.detail}</small>}</> },
              { key: 'since', header: 'Đã chờ', render: (item) => <>{formatWaiting(item.since, loadedAt) ?? '—'}{item.since && <small>{new Date(item.since).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</small>}</> },
              { key: 'due', header: 'Hạn xử lý', render: (item) => <DueCell item={item} now={loadedAt} /> },
              { key: 'status', header: 'Trạng thái', render: (item) => <Badge variant={item.tone}>{item.status}</Badge> },
              { key: 'open', header: <span className="og-sr-only">Thao tác</span>, align: 'end', render: (item) => <Link className="og-button og-button--outline og-button--sm" to={item.to} aria-label={`Mở ${item.type.toLocaleLowerCase('vi').replace('ekyc', 'eKYC')}: ${item.title}`}>Mở</Link> },
            ]}
          />
        )}
      </div>
    </section>
  );
}
