import { useCallback, useEffect, useRef, useState } from 'react';
import { formatNumber } from '../../shared/utils/currency';
import {
  Alert, Badge, Button, DataTable, EmptyState, InfoList, Input, LoadingSkeleton, Modal, PageHeader, Pagination, ReasonField, Select,
} from '../../shared/components';
import {
  adminBroadcastApi, type BroadcastAudience, type BroadcastItem, type BroadcastPageResponse, type BroadcastPriority,
} from '../../features/management/adminBroadcastApi';
import { AUDIENCE_LABELS, audienceLabel, formatDateTime, PRIORITY, priorityMeta } from '../../features/management/adminOpsLabels';

const PAGE_SIZE = 20;
const MAX_TITLE = 200;
const MAX_CONTENT = 4000;
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const createCommandKey = () => `ADMIN-BROADCAST:${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;

function PriorityBadge({ code }: { code: string }) {
  const meta = priorityMeta(code);
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

function Compose({ onSent }: { onSent: (message: string) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [audience, setAudience] = useState<BroadcastAudience>('ALL_USERS');
  const [priority, setPriority] = useState<BroadcastPriority>('HIGH');
  const [recipients, setRecipients] = useState<number | null>(null);
  const [countError, setCountError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Một khóa cho mỗi bản soạn: gửi lại sau lỗi mạng không phát trùng.
  const [commandKey, setCommandKey] = useState(createCommandKey);
  const sequence = useRef(0);

  const count = useCallback(async () => {
    const current = ++sequence.current;
    setRecipients(null);
    setCountError('');
    try {
      const res = await adminBroadcastApi.preview(audience);
      if (current === sequence.current) setRecipients(res.recipientCount);
    } catch (err) {
      if (current === sequence.current) setCountError(errorText(err, 'Không tính được số người nhận.'));
    }
  }, [audience]);

  useEffect(() => {
    void count();
  }, [count]);

  async function send() {
    setSending(true);
    setError('');
    try {
      const res = await adminBroadcastApi.send({ title: title.trim(), content: content.trim(), targetAudience: audience, priority, commandKey });
      setPreviewing(false);
      setTitle('');
      setContent('');
      setCommandKey(createCommandKey());
      await onSent(res.idempotentReplay ? `Thông báo "${res.title}" đã được phát trước đó nên không phát lại.` : res.message);
    } catch (err) {
      setError(errorText(err, 'Chưa phát được thông báo.'));
    } finally {
      setSending(false);
    }
  }

  const ready = Boolean(title.trim() && content.trim() && recipients);

  return (
    <section className="og-cx-panel" aria-label="Soạn thông báo">
      <div className="og-cx-panel__head"><div><h2>Soạn thông báo mới</h2><p>Bạn xem lại một lần trước khi phát</p></div></div>
      <form
        className="og-cx-detail__body"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) { setError(''); setPreviewing(true); }
        }}
      >
        <Input id="broadcast-title" label="Tiêu đề thông báo" required maxLength={MAX_TITLE} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Lịch nghỉ Tết của đơn vị vận chuyển" />
        <Select label="Đối tượng nhận" value={audience} onChange={(value) => setAudience(value as BroadcastAudience)} options={Object.entries(AUDIENCE_LABELS).map(([value, label]) => ({ value, label }))} />
        <Select label="Mức ưu tiên" value={priority} onChange={(value) => setPriority(value as BroadcastPriority)} options={Object.entries(PRIORITY).map(([value, meta]) => ({ value, label: meta.label }))} />
        {countError ? (
          <Alert type="danger">{countError} <Button variant="outline" size="sm" onClick={() => void count()}>Thử lại</Button></Alert>
        ) : (
          <Alert type={recipients === 0 ? 'warning' : 'info'} role="status">
            {recipients === null ? 'Đang tính số người nhận…' : recipients === 0 ? 'Nhóm này chưa có tài khoản đang hoạt động.' : `${formatNumber(recipients)} tài khoản đang hoạt động sẽ nhận.`}
          </Alert>
        )}
        <ReasonField id="broadcast-content" label="Nội dung thông báo" required maxLength={MAX_CONTENT} value={content} onChange={setContent} placeholder="Nội dung người nhận sẽ đọc…" />
        <Button type="submit" disabled={!ready}>Xem trước</Button>
      </form>
      {previewing && (
        <Modal
          title="Xem trước và phát thông báo"
          busy={sending}
          onClose={() => setPreviewing(false)}
          footer={
            <>
              <Button variant="ghost" size="sm" disabled={sending} onClick={() => setPreviewing(false)}>Quay lại sửa</Button>
              <Button size="sm" isLoading={sending} onClick={() => void send()}>Phát thông báo</Button>
            </>
          }
        >
          <div className="og-cx-stack">
            {error && <Alert type="danger">{error}</Alert>}
            <InfoList
              items={[
                { label: 'Đối tượng', value: audienceLabel(audience) },
                { label: 'Số người nhận', value: recipients === null ? '—' : formatNumber(recipients) },
                { label: 'Mức ưu tiên', value: <PriorityBadge code={priority} /> },
              ]}
            />
            <div className="og-cx-alert"><h3>{title.trim()}</h3><p className="og-cx-text">{content.trim()}</p></div>
            <p className="og-cx-text">Không thu hồi được sau khi phát.</p>
          </div>
        </Modal>
      )}
    </section>
  );
}

export function AdminBroadcastsPage() {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<BroadcastPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [reading, setReading] = useState<BroadcastItem | null>(null);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const res = await adminBroadcastApi.list(page, PAGE_SIZE);
      if (current === sequence.current) setData(res);
    } catch (err) {
      if (current === sequence.current) setError(errorText(err, 'Không thể tải lịch sử phát thông báo.'));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="og-cx-page" aria-label="Thông báo diện rộng">
      <PageHeader
        title="Thông báo diện rộng"
        description="Soạn, xem trước số người nhận và phát thông báo tới hộp thư của người mua, người bán hoặc đội ngũ KTV."
        actions={<Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>}
      />
      {success && <Alert type="success" role="status">{success}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}
      <div className="og-cx-wide">
        <section className="og-cx-panel" aria-label="Lịch sử phát thông báo" aria-busy={loading}>
          <div className="og-cx-panel__head"><div><h2>Lịch sử phát</h2><p>{data ? `${data.totalElements} đợt đã phát` : 'Đang tải…'}</p></div></div>
          {!data ? loading && <LoadingSkeleton height={220} /> : data.items.length === 0 ? (
            <EmptyState title="Chưa phát thông báo nào" description="Đợt phát đầu tiên sẽ xuất hiện tại đây." />
          ) : (
            <DataTable
              caption="Lịch sử phát thông báo"
              rows={data.items}
              rowKey={(item) => item.dispatchId}
              columns={[
                { key: 'title', header: 'Thông báo', render: (item) => <><strong>{item.title}</strong><small>{formatDateTime(item.createdAt)} · {item.senderName}</small></> },
                { key: 'audience', header: 'Đối tượng', render: (item) => audienceLabel(item.targetAudience) },
                { key: 'priority', header: 'Ưu tiên', render: (item) => <PriorityBadge code={item.priority} /> },
                { key: 'read', header: 'Đã đọc', align: 'end', render: (item) => <>{formatNumber(item.readCount)}/{formatNumber(item.recipientCount)}</> },
                { key: 'open', header: <span className="og-sr-only">Thao tác</span>, align: 'end', render: (item) => <Button variant="outline" size="sm" aria-label={`Xem nội dung ${item.title}`} onClick={() => setReading(item)}>Xem</Button> },
              ]}
            />
          )}
          {data && data.totalPages > 1 && <div className="og-cx-panel__foot"><Pagination total={data.totalElements} page={page} totalPages={data.totalPages} disabled={loading} onPage={setPage} /></div>}
        </section>
        <Compose
          onSent={async (message) => {
            setSuccess(message);
            if (page === 0) await load();
            else setPage(0);
          }}
        />
      </div>
      {reading && (
        <Modal title={reading.title} onClose={() => setReading(null)} footer={<Button variant="outline" size="sm" onClick={() => setReading(null)}>Đóng</Button>}>
          <div className="og-cx-stack">
            <p className="og-cx-text">{reading.content}</p>
            <InfoList items={[{ label: 'Đối tượng', value: audienceLabel(reading.targetAudience) }, { label: 'Đã đọc', value: `${reading.readCount}/${reading.recipientCount}` }, { label: 'Phát lúc', value: `${formatDateTime(reading.createdAt)}, ${reading.senderName}` }]} />
          </div>
        </Modal>
      )}
    </section>
  );
}
