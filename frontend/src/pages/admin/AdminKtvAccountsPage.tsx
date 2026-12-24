import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert, Badge, Button, DataTable, EmptyState, Input, LoadingSkeleton, Modal, PageHeader, Pagination, ReasonField, StatCard, StatRow,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { TableActionDropdown } from '../../shared/layout/ConsoleTableActions';
import { adminKtvApi, type KtvAccountItem, type KtvAccountPageResponse, type KtvStatusFilter } from '../../features/management/adminKtvApi';
import { formatNumber } from '../../shared/utils/currency';
import { formatDateTime } from '../../features/management/adminOpsLabels';

const PAGE_SIZE = 20;
const MIN_PASSWORD = 8;
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

type Dialog = { kind: 'create' } | { kind: 'edit' | 'status' | 'password'; ktv: KtvAccountItem };

/** Hộp thoại có form: gửi, khóa nút và báo lỗi ngay trong hộp thoại. */
function FormDialog({ title, note, submitLabel, danger, onSubmit, onDone, onClose, children }: { title: string; note: string; submitLabel: string; danger?: boolean; onSubmit: () => Promise<string>; onDone: (message: string) => void; onClose: () => void; children: (busy: boolean) => ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      onDone(await onSubmit());
    } catch (err) {
      setError(errorText(err, 'Chưa lưu được thay đổi.'));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>Hủy</Button>
          <Button type="submit" form="ktv-dialog-form" size="sm" variant={danger ? 'danger' : 'primary'} isLoading={busy}>{submitLabel}</Button>
        </>
      }
    >
      <form id="ktv-dialog-form" className="og-cx-stack" onSubmit={(event) => void submit(event)}>
        <p className="og-cx-text">{note}</p>
        {error && <Alert type="danger">{error}</Alert>}
        {children(busy)}
      </form>
    </Modal>
  );
}

function ProfileDialog({ ktv, onDone, onClose }: { ktv?: KtvAccountItem; onDone: (message: string) => void; onClose: () => void }) {
  const [fullName, setFullName] = useState(ktv?.fullName ?? '');
  const [email, setEmail] = useState(ktv?.email ?? '');
  const [phone, setPhone] = useState(ktv?.phoneNumber ?? '');
  const [password, setPassword] = useState('');

  async function save() {
    const profile = { fullName: fullName.trim(), phoneNumber: phone.trim() || undefined };
    if (!profile.fullName) throw new Error('Vui lòng nhập họ và tên KTV.');
    if (ktv) {
      const updated = await adminKtvApi.update(ktv.userId, profile);
      return `Đã cập nhật tài khoản ${updated.fullName}.`;
    }
    const created = await adminKtvApi.create({ ...profile, email: email.trim(), password });
    return `Đã tạo tài khoản KTV ${created.fullName} (${created.email}).`;
  }

  return (
    <FormDialog
      title={ktv ? `Chỉnh sửa ${ktv.fullName}` : 'Tạo tài khoản KTV'}
      note={ktv ? 'Email làm việc không đổi được sau khi tạo.' : 'KTV đăng nhập bằng email làm việc và mật khẩu khởi tạo này.'}
      submitLabel={ktv ? 'Lưu thay đổi' : 'Tạo tài khoản'}
      onSubmit={save}
      onDone={onDone}
      onClose={onClose}
    >
      {(busy) => (
        <>
          <Input id="ktv-full-name" label="Họ và tên KTV" required maxLength={120} disabled={busy} value={fullName} onChange={(event) => setFullName(event.target.value)} />
          <Input id="ktv-email" label="Email làm việc" type="email" required maxLength={320} autoComplete="off" disabled={busy || Boolean(ktv)} value={email} onChange={(event) => setEmail(event.target.value)} />
          <Input id="ktv-phone" label="Số điện thoại nội bộ" type="tel" maxLength={20} helperText="Không bắt buộc" disabled={busy} value={phone} onChange={(event) => setPhone(event.target.value)} />
          {!ktv && <Input id="ktv-password" label="Mật khẩu khởi tạo" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" helperText={`Tối thiểu ${MIN_PASSWORD} ký tự`} disabled={busy} value={password} onChange={(event) => setPassword(event.target.value)} />}
        </>
      )}
    </FormDialog>
  );
}

function StatusDialog({ ktv, onDone, onClose }: { ktv: KtvAccountItem; onDone: (message: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const disabling = ktv.status === 'ACTIVE';

  async function save() {
    if (disabling && !reason.trim()) throw new Error('Vui lòng nhập lý do vô hiệu hóa.');
    const res = await adminKtvApi.changeStatus(ktv.userId, { status: disabling ? 'DEACTIVATED' : 'ACTIVE', reason: reason.trim() || undefined });
    return res.message;
  }

  return (
    <FormDialog
      title={`${disabling ? 'Vô hiệu hóa' : 'Kích hoạt lại'} ${ktv.fullName}`}
      note={disabling ? 'KTV bị đăng xuất ngay. Lịch sử công việc được giữ nguyên và có thể kích hoạt lại sau.' : 'KTV đăng nhập và nhận việc lại với cùng tài khoản.'}
      submitLabel={disabling ? 'Vô hiệu hóa' : 'Kích hoạt lại'}
      danger={disabling}
      onSubmit={save}
      onDone={onDone}
      onClose={onClose}
    >
      {(busy) => <ReasonField id="ktv-status-reason" label="Lý do" required={disabling} maxLength={500} hint="Ghi vào nhật ký hoạt động." disabled={busy} value={reason} onChange={setReason} />}
    </FormDialog>
  );
}

function PasswordDialog({ ktv, onDone, onClose }: { ktv: KtvAccountItem; onDone: (message: string) => void; onClose: () => void }) {
  const [password, setPassword] = useState('');
  return (
    <FormDialog
      title={`Đặt lại mật khẩu cho ${ktv.fullName}`}
      note="Mọi phiên đăng nhập hiện tại của KTV sẽ bị đăng xuất."
      submitLabel="Đặt lại mật khẩu"
      onSubmit={async () => (await adminKtvApi.resetPassword(ktv.userId, password)).message}
      onDone={onDone}
      onClose={onClose}
    >
      {(busy) => <Input id="ktv-reset-password" label="Mật khẩu mới" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" helperText={`Tối thiểu ${MIN_PASSWORD} ký tự`} disabled={busy} value={password} onChange={(event) => setPassword(event.target.value)} />}
    </FormDialog>
  );
}

export function AdminKtvAccountsPage() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<KtvStatusFilter>('ALL');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<KtvAccountPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    if (search === query) return;
    const timer = window.setTimeout(() => {
      setQuery(search);
      setPage(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const res = await adminKtvApi.list(status, query, page, PAGE_SIZE);
      if (current === sequence.current) setData(res);
    } catch (err) {
      if (current === sequence.current) setError(errorText(err, 'Không thể tải danh sách tài khoản KTV.'));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [status, query, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (next: Dialog) => {
    setSuccess('');
    setDialog(next);
  };
  const dialogProps = {
    onClose: () => setDialog(null),
    onDone: (message: string) => {
      setDialog(null);
      setSuccess(message);
      void load();
    },
  };
  const active = data?.activeCount ?? 0;
  const inactive = data?.inactiveCount ?? 0;
  const count = (value: number) => (data ? formatNumber(value) : '—');
  const tabs: [KtvStatusFilter, string, number][] = [['ALL', 'Tất cả', active + inactive], ['ACTIVE', 'Đang hoạt động', active], ['INACTIVE', 'Đã vô hiệu hóa', inactive]];

  return (
    <section className="og-cx-page" aria-label="Tài khoản KTV">
      <PageHeader
        title="Tài khoản kỹ thuật viên"
        description="Tạo, cập nhật, đặt lại mật khẩu hoặc vô hiệu hóa tài khoản KTV. Lịch sử duyệt và quyết định luôn được giữ."
        actions={
          <>
            <Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>
            <Button onClick={() => open({ kind: 'create' })}>Tạo tài khoản KTV</Button>
          </>
        }
      />
      {success && <Alert type="success" role="status">{success}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}
      <StatRow>
        <StatCard label="Tổng nhân sự KTV" value={count(active + inactive)} icon={<ConsoleIcons.UserCog size={18} />} />
        <StatCard label="Đang hoạt động" value={count(active)} tone="success" icon={<ConsoleIcons.CheckCircle size={18} />} />
        <StatCard label="Đã vô hiệu hóa" value={count(inactive)} tone="neutral" icon={<ConsoleIcons.Lock size={18} />} />
      </StatRow>
      <div className="og-cx-tabs" role="group" aria-label="Trạng thái tài khoản">
        {tabs.map(([value, label, total]) => (
          <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setPage(0); }}>{label}{data && ` (${total})`}</button>
        ))}
      </div>
      <div className="og-cx-filters">
        <input type="search" className="og-input" aria-label="Tìm tài khoản KTV" placeholder="Tên KTV, email, số điện thoại…" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {!data ? loading && <LoadingSkeleton height={240} /> : data.items.length === 0 ? (
        <EmptyState title="Không có tài khoản KTV phù hợp" description="Thử đổi từ khóa hoặc trạng thái." />
      ) : (
        <section className="og-cx-panel" aria-label="Danh sách KTV" aria-busy={loading}>
          <DataTable
            caption="Tài khoản kỹ thuật viên"
            rows={data.items}
            rowKey={(ktv) => ktv.userId}
            columns={[
              { key: 'name', header: 'KTV', render: (ktv) => <><strong>{ktv.fullName}</strong> · #{ktv.userId}<small>{ktv.email}</small></> },
              { key: 'phone', header: 'Điện thoại', render: (ktv) => ktv.phoneNumber || 'Chưa cập nhật' },
              { key: 'cases', header: 'Hồ sơ đã xử lý', render: (ktv) => formatNumber(ktv.casesResolvedCount) },
              { key: 'created', header: 'Ngày tạo', render: (ktv) => formatDateTime(ktv.createdAt) },
              { key: 'status', header: 'Trạng thái', render: (ktv) => <Badge variant={ktv.status === 'ACTIVE' ? 'success' : 'neutral'}>{ktv.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã vô hiệu hóa'}</Badge> },
              {
                key: 'actions',
                header: <span className="og-sr-only">Thao tác</span>,
                align: 'end',
                render: (ktv) => (
                  <TableActionDropdown
                    ariaLabel={`Thao tác cho ${ktv.fullName}`}
                    items={[
                      { label: 'Chỉnh sửa thông tin', onClick: () => open({ kind: 'edit', ktv }) },
                      { label: 'Đặt lại mật khẩu', onClick: () => open({ kind: 'password', ktv }) },
                      ktv.status === 'ACTIVE'
                        ? { label: 'Vô hiệu hóa tài khoản', variant: 'danger', onClick: () => open({ kind: 'status', ktv }) }
                        : { label: 'Kích hoạt lại tài khoản', onClick: () => open({ kind: 'status', ktv }) },
                    ]}
                  />
                ),
              },
            ]}
          />
          {data.totalPages > 1 && <div className="og-cx-panel__foot"><Pagination total={data.totalElements} page={page} totalPages={data.totalPages} disabled={loading} onPage={setPage} /></div>}
        </section>
      )}
      {dialog?.kind === 'create' && <ProfileDialog {...dialogProps} />}
      {dialog?.kind === 'edit' && <ProfileDialog ktv={dialog.ktv} {...dialogProps} />}
      {dialog?.kind === 'status' && <StatusDialog ktv={dialog.ktv} {...dialogProps} />}
      {dialog?.kind === 'password' && <PasswordDialog ktv={dialog.ktv} {...dialogProps} />}
    </section>
  );
}
