import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Button, DataTable, DecisionBar, DetailPanel, EmptyState, InfoList, LoadingSkeleton, PageHeader, Pagination, Select,
} from '../../shared/components';
import { adminAuditApi, type AuditLogItem, type AuditLogPageResponse, type AuditRoleFilter } from '../../features/management/adminAuditApi';
import { formatDateTime } from '../../features/management/adminOpsLabels';
import {
  AUDIT_ENTITIES, AUDIT_ROLES, auditActionLabel, auditChanges, auditRoleLabel, auditTargetLabel,
} from '../../features/management/auditLabels';

const PAGE_SIZE = 25;
const FILTER_ENTITIES = [
  'KTV_ACCOUNT', 'ACCOUNT_GOVERNANCE', 'LISTING_FEE_POLICY', 'SYSTEM_FEE_POLICY', 'NOTIFICATION_DISPATCH', 'PAYMENT_RECONCILIATION_CASE', 'VOUCHER', 'PRODUCT',
];
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function LogDetail({ log, focus }: { log: AuditLogItem; focus: boolean }) {
  const [copyState, setCopyState] = useState('');
  const panel = useRef<HTMLElement>(null);
  const { before, after } = auditChanges(log);

  useEffect(() => {
    if (focus) panel.current?.focus();
  }, [focus]);

  async function copy() {
    const summary = [
      `Nhật ký #${log.logId}: ${auditActionLabel(log.action)}`,
      `Đối tượng: ${auditTargetLabel(log)}`,
      `Người tác động: ${log.actorName} (${auditRoleLabel(log.actorRole)}), ${formatDateTime(log.createdAt)}`,
      ...after.map((row) => `${row.label}: ${row.value}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(summary);
      setCopyState('Đã sao chép.');
    } catch {
      setCopyState('Trình duyệt không cho phép sao chép.');
    }
  }

  return (
    <DetailPanel
      label={`Chi tiết nhật ký #${log.logId}`}
      title={auditActionLabel(log.action)}
      meta={`#${log.logId} · ${log.actorName} · ${formatDateTime(log.createdAt)}`}
      panelRef={panel}
    >
      <div className="og-cx-detail__body">
        <InfoList
          items={[
            { label: 'Đối tượng', value: auditTargetLabel(log) },
            { label: 'Vai trò', value: auditRoleLabel(log.actorRole) },
            ...(log.requestId ? [{ label: 'Mã yêu cầu', value: log.requestId }] : []),
          ]}
        />
        <section className="og-cx-section">
          <h3>Trước khi thay đổi</h3>
          <div className={before.length ? 'og-cx-box og-cx-box--before' : 'og-cx-text'}>{before.length ? <InfoList items={before} /> : 'Không ghi nhận giá trị trước đó.'}</div>
        </section>
        <section className="og-cx-section">
          <h3>Sau khi thay đổi</h3>
          <div className={after.length ? 'og-cx-box og-cx-box--after' : 'og-cx-text'}>{after.length ? <InfoList items={after} /> : 'Không ghi nhận giá trị mới.'}</div>
        </section>
      </div>
      <DecisionBar note={<span role="status">{copyState}</span>}>
        <Button variant="outline" onClick={() => void copy()}>Sao chép tóm tắt</Button>
      </DecisionBar>
    </DetailPanel>
  );
}

export function AdminAuditLogsPage() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<AuditRoleFilter>('ALL');
  const [entity, setEntity] = useState('ALL');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<AuditLogPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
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
      const res = await adminAuditApi.list({ actorRole: role, entityType: entity, query, page, size: PAGE_SIZE });
      if (current === sequence.current) setData(res);
    } catch (err) {
      if (current === sequence.current) setError(errorText(err, 'Không thể tải nhật ký hoạt động.'));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [role, entity, query, page]);

  useEffect(() => {
    void load();
  }, [load]);

  async function exportCsv() {
    setExporting(true);
    setError('');
    try {
      const url = URL.createObjectURL(await adminAuditApi.exportCsv({ actorRole: role, entityType: entity, query }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'nhat-ky-hoat-dong.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorText(err, 'Chưa xuất được tệp CSV.'));
    } finally {
      setExporting(false);
    }
  }

  const logs = data?.items ?? [];
  const selected = logs.find((log) => log.logId === selectedId) ?? logs[0];

  return (
    <section className="og-cx-page" aria-label="Nhật ký hoạt động">
      <PageHeader
        title="Nhật ký hoạt động"
        description="Tra cứu thao tác của Admin, KTV, hệ thống và người dùng. Chỉ đọc; thông tin nhạy cảm được ẩn sẵn."
        actions={
          <>
            <Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>
            <Button variant="outline" isLoading={exporting} onClick={() => void exportCsv()}>Xuất CSV (tối đa 500 dòng)</Button>
          </>
        }
      />
      {error && <Alert type="danger">{error}</Alert>}
      <div className="og-cx-filters">
        <input type="search" className="og-input" aria-label="Tìm trong nhật ký" placeholder="Tên người tác động, mã nhật ký hoặc mã đối tượng…" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Select hideLabel label="Vai trò" value={role} onChange={(value) => { setRole(value as AuditRoleFilter); setPage(0); }} options={[{ value: 'ALL', label: 'Tất cả vai trò' }, ...Object.entries(AUDIT_ROLES).map(([value, label]) => ({ value, label }))]} />
        <Select hideLabel label="Loại đối tượng" value={entity} onChange={(value) => { setEntity(value); setPage(0); }} options={[{ value: 'ALL', label: 'Tất cả đối tượng' }, ...FILTER_ENTITIES.map((value) => ({ value, label: AUDIT_ENTITIES[value] }))]} />
      </div>
      {!data ? loading && <LoadingSkeleton height={280} /> : logs.length === 0 ? (
        <EmptyState title="Không có bản ghi phù hợp" description="Thử đổi từ khóa hoặc bộ lọc." />
      ) : (
        <div className="og-cx-wide">
          <section className="og-cx-panel" aria-label="Danh sách nhật ký" aria-busy={loading}>
            <DataTable
              caption="Nhật ký hoạt động"
              rows={logs}
              rowKey={(log) => log.logId}
              isSelected={(log) => log === selected}
              columns={[
                { key: 'time', header: 'Thời gian', render: (log) => <>{formatDateTime(log.createdAt)}<small>#{log.logId}</small></> },
                { key: 'actor', header: 'Người tác động', render: (log) => <>{log.actorName}<small>{auditRoleLabel(log.actorRole)}</small></> },
                { key: 'action', header: 'Hành động', render: (log) => <strong>{auditActionLabel(log.action)}</strong> },
                { key: 'target', header: 'Đối tượng', render: auditTargetLabel },
                { key: 'open', header: <span className="og-sr-only">Chi tiết</span>, align: 'end', render: (log) => <Button variant="outline" size="sm" aria-label={`Xem nhật ký #${log.logId}`} aria-pressed={log === selected} onClick={() => setSelectedId(log.logId)}>Xem</Button> },
              ]}
            />
            {data.totalPages > 1 && <div className="og-cx-panel__foot"><Pagination total={data.totalElements} page={page} totalPages={data.totalPages} disabled={loading} onPage={setPage} /></div>}
          </section>
          {selected && <LogDetail key={selected.logId} log={selected} focus={selected.logId === selectedId} />}
        </div>
      )}
    </section>
  );
}
