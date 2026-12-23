import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Badge, Button, ConfirmDialog, DecisionBar, DetailPanel, DetailSection, EmptyState, InfoList, OptionCards,
  PageHeader, QueueItem, QueueLayout, QueuePanel, ReasonField, StatCard, StatRow, Timeline,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatWaiting } from '../../shared/utils/elapsed';
import { fulfillmentAdminApi, type IncidentResolutionAction, type ShipmentIncident } from '../../features/fulfillment/fulfillmentAdminApi';
import {
  formatDateTime, ghnStatusLabel, inIncidentGroup, INCIDENT_ACTIONS, isActionBlocked, parseIncidentNotes, shipmentStatusLabel, type IncidentGroup,
} from '../../features/management/adminOpsLabels';

const GROUPS: { value: IncidentGroup; label: string }[] = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'DAMAGE_LOST', label: 'Hư hỏng, mất hàng' },
  { value: 'EXCEPTION', label: 'Giao hoặc hoàn lỗi' },
  { value: 'RETRIED', label: 'Đối soát lặp lại' },
];

function matches(incident: ShipmentIncident, query: string): boolean {
  if (!query) return true;
  return [`ord-${incident.orderId}`, incident.trackingNumber, incident.clientOrderCode, ghnStatusLabel(incident), incident.incidentNotes]
    .some((value) => value?.toLowerCase().includes(query));
}

function IncidentReview({ incident, onResolved }: { incident: ShipmentIncident; onResolved: (message: string) => Promise<void> }) {
  const [action, setAction] = useState<IncidentResolutionAction>('DISMISS_AND_RESUME');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const meta = INCIDENT_ACTIONS.find((item) => item.value === action)!;
  const notes = parseIncidentNotes(incident.incidentNotes);

  async function resolve() {
    setBusy(true);
    setError('');
    try {
      await fulfillmentAdminApi.resolveIncident(incident.orderId, { action, notes: note.trim() });
      await onResolved(`Đã xử lý sự cố đơn ORD-${incident.orderId}: ${meta.title}.`);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Không thể xử lý sự cố.');
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <DetailPanel
      label={`Sự cố đơn ORD-${incident.orderId}`}
      title={`Đơn ORD-${incident.orderId}`}
      badges={<Badge variant={inIncidentGroup(incident, 'DAMAGE_LOST') ? 'danger' : 'warning'}>{ghnStatusLabel(incident)}</Badge>}
      meta={incident.trackingNumber ? `Vận đơn ${incident.trackingNumber}` : 'Chưa có mã vận đơn'}
      busy={busy}
    >
      <div className="og-cx-detail__body">
        {error && <Alert type="danger">{error}</Alert>}
        <div className="og-cx-columns">
          <DetailSection title="Thông tin vận đơn">
            <InfoList
              items={[
                { label: 'Trạng thái trên sàn', value: shipmentStatusLabel(incident.status) },
                { label: 'GHN báo', value: ghnStatusLabel(incident) },
                { label: 'Mã gửi GHN', value: incident.clientOrderCode || '—' },
                { label: 'Số lần đối soát', value: incident.reconciliationAttempts },
                { label: 'Cập nhật', value: formatDateTime(incident.updatedAt) },
              ]}
            />
          </DetailSection>
          <DetailSection title="Ghi chú sự cố">
            {notes.length === 0 ? <p className="og-cx-text">Chưa có ghi chú.</p> : (
              <Timeline items={notes.map((item, index) => ({ key: index, title: item.title ?? 'Hệ thống ghi nhận', meta: item.meta, note: item.text }))} />
            )}
          </DetailSection>
        </div>
        <OptionCards
          legend="Cách xử lý"
          options={INCIDENT_ACTIONS.map((item) => ({ ...item, disabled: isActionBlocked(item.value, incident.status) }))}
          value={action}
          onChange={setAction}
          disabled={busy}
        />
        <ReasonField id={`incident-note-${incident.orderId}`} label="Ghi chú xử lý" maxLength={1000} value={note} onChange={setNote} disabled={busy} placeholder="Căn cứ xử lý, mã biên bản GHN…" hint="Nên ghi lại kết quả xác minh với GHN." />
      </div>
      <DecisionBar note="Hãy xác minh với GHN trước khi đổi trạng thái đơn.">
        <Button disabled={busy} onClick={() => (meta.confirm ? setConfirming(true) : void resolve())}>Xác nhận xử lý</Button>
      </DecisionBar>
      {confirming && (
        <ConfirmDialog
          isOpen
          title={`${meta.title}: đơn ORD-${incident.orderId}`}
          message={<><p>{meta.confirm}</p>{note.trim() && <p className="og-cx-text">Ghi chú: {note.trim()}</p>}</>}
          confirmText="Xác nhận"
          cancelText="Quay lại"
          variant={meta.danger ? 'danger' : 'primary'}
          isLoading={busy}
          onConfirm={() => void resolve()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </DetailPanel>
  );
}

export function AdminFulfillmentIncidentsPage() {
  const [incidents, setIncidents] = useState<ShipmentIncident[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<IncidentGroup>('ALL');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setIncidents(await fulfillmentAdminApi.getIncidents());
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Không thể tải danh sách sự cố vận đơn.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = incidents ?? [];
  const count = (value: IncidentGroup) => rows.filter((row) => inIncidentGroup(row, value)).length;
  const stat = (value: IncidentGroup) => (incidents ? count(value) : '—');
  const visible = rows.filter((row) => inIncidentGroup(row, group) && matches(row, query.trim().toLowerCase()));
  const selected = visible.find((row) => row.id === selectedId) ?? visible[0];

  return (
    <section className="og-cx-page" aria-label="Sự cố vận đơn GHN">
      <PageHeader
        title="Sự cố vận đơn GHN"
        description="Vận đơn hư hỏng, mất hàng, quá hạn đối soát hoặc lệch trạng thái giao hàng, cần Admin xác minh với GHN."
        actions={<Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>}
      />
      {success && <Alert type="success" role="status">{success}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}
      <StatRow>
        <StatCard label="Sự cố cần xử lý" tone="warning" value={stat('ALL')} icon={<ConsoleIcons.AlertTriangle size={18} />} />
        <StatCard label="Hư hỏng, mất hàng" tone="danger" value={stat('DAMAGE_LOST')} icon={<ConsoleIcons.XCircle size={18} />} />
        <StatCard label="Giao hoặc hoàn lỗi" tone="gold" value={stat('EXCEPTION')} icon={<ConsoleIcons.Refresh size={18} />} />
        <StatCard label="Đối soát lặp lại" value={stat('RETRIED')} tone="info" icon={<ConsoleIcons.History size={18} />} />
      </StatRow>
      <div className="og-cx-tabs" role="group" aria-label="Loại sự cố">
        {GROUPS.map((item) => (
          <button key={item.value} type="button" aria-pressed={group === item.value} onClick={() => setGroup(item.value)}>{item.label} ({stat(item.value)})</button>
        ))}
      </div>
      <div className="og-cx-filters">
        <input type="search" className="og-input" aria-label="Tìm sự cố" placeholder="Mã đơn, mã vận đơn, trạng thái GHN, ghi chú…" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      {!incidents && loading && <p className="og-cx-text" role="status">Đang tải danh sách sự cố…</p>}
      {incidents && (selected ? (
        <QueueLayout
          queue={
            <QueuePanel label="Danh sách sự cố" title={`${visible.length} sự cố`}>
              <ul aria-busy={loading}>
                {visible.map((row) => (
                  <QueueItem
                    key={row.id}
                    title={`Đơn ORD-${row.orderId}`}
                    time={formatWaiting(row.updatedAt ?? row.createdAt) ?? undefined}
                    description={row.trackingNumber || 'Chưa có mã vận đơn'}
                    extra={[ghnStatusLabel(row), row.reconciliationAttempts > 0 && `Đối soát ${row.reconciliationAttempts} lần`].filter(Boolean).join(' · ')}
                    icon={<ConsoleIcons.AlertTriangle size={18} />}
                    selected={row.id === selected.id}
                    onSelect={() => setSelectedId(row.id)}
                  />
                ))}
              </ul>
            </QueuePanel>
          }
          detail={<IncidentReview key={selected.id} incident={selected} onResolved={async (message) => { setSuccess(message); await load(); }} />}
        />
      ) : <EmptyState title={rows.length ? 'Không có sự cố phù hợp' : 'Không có sự cố cần xử lý'} description={rows.length ? 'Thử đổi từ khóa hoặc loại sự cố.' : 'Vận đơn cần Admin xác minh sẽ xuất hiện tại đây.'} />)}
    </section>
  );
}
