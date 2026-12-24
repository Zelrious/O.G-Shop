import { useCallback, useRef, useState } from 'react';
import {
  Alert, Badge, Button, ConfirmDialog, DataTable, DecisionBar, DetailSection, EmptyState, InfoList, PageHeader, Pagination,
  ReasonField, Select,
} from '../../shared/components';
import { voucherApi, benefit, dateTime, money, type Bulk, type Batch, type Result } from './voucherApi';
import { useVoucherData, useVoucherClock } from './useVoucherData';

const MAX_SELECTED = 100;

/** Máy chủ trả "Tên · email" trong một chuỗi. */
function CustomerName({ row }: { row: Result }) {
  const [name, ...contact] = (row.userName || `Khách hàng #${row.userId}`).split(' · ');
  return <><strong>{name}</strong>{contact.length > 0 && <small>{contact.join(' · ')}</small>}</>;
}

export function KtvVoucherWorkbench() {
  const campaigns = useVoucherData(useCallback(() => voucherApi.campaigns('ktv'), []));
  const [selectedCampaignId, setId] = useState<number | null>(null);
  const id = selectedCampaignId ?? campaigns.data?.[0]?.id ?? 0;
  const [action, setAction] = useState<Bulk['action']>('GRANT');
  const [query, setQuery] = useState(''), [role, setRole] = useState('ALL'), [status, setStatus] = useState('ACTIVE'), [eligibleOnly, setEligibleOnly] = useState(true), [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set()), [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ body: Bulk; batch: Batch } | null>(null), [result, setResult] = useState<Batch | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; text: string } | null>(null), [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const targets = useVoucherData(useCallback(() => id ? voucherApi.targets(id, { action, query, role, status, eligibleOnly: String(eligibleOnly), page: String(page) }) : Promise.resolve(null), [id, action, query, role, status, eligibleOnly, page]));
  function reset() { setSelected(new Set()); setPage(0); setPreview(null); setResult(null); setFeedback(null); }
  async function prepare() {
    if (!targets.data || pending.current) return;
    pending.current = true; setBusy(true); setFeedback(null); setResult(null);
    const body: Bulk = { commandId: crypto.randomUUID(), version: targets.data.campaign.version, action, ids: [...selected], reason: reason.trim() };
    try { const batch = await voucherApi.preview(id, body); setPreview({ body, batch }); }
    catch (e) { setFeedback({ type: 'danger', text: e instanceof Error ? e.message : 'Chưa xem trước được danh sách.' }); }
    finally { setBusy(false); pending.current = false; }
  }
  async function execute() {
    if (!preview || pending.current) return;
    pending.current = true; setBusy(true); setFeedback(null);
    try { const batch = await voucherApi.execute(id, preview.body); setResult(batch); setPreview(null); setSelected(new Set()); targets.reload(); campaigns.reload(); setReason(''); setFeedback({ type: 'success', text: `Đã xử lý: ${batch.successful} thành công, ${batch.skipped} bỏ qua.` }); }
    catch (e) { setFeedback({ type: 'danger', text: `${e instanceof Error ? e.message : 'Chưa xử lý được.'} Có thể xác nhận lại để thử lại cùng thao tác, hoặc đóng để xem trước lại.` }); targets.reload(); }
    finally { setBusy(false); pending.current = false; }
  }
  const now = useVoucherClock();
  const rows = targets.data?.items ?? [];
  const granting = action === 'GRANT';
  const verb = granting ? 'cấp' : 'thu hồi';
  const campaign = targets.data?.campaign;
  const changeAction = (next: Bulk['action']) => { setAction(next); reset(); };
  const toggle = (rowId: string, checked: boolean) => setSelected(prev => { const next = new Set(prev); if (checked) next.add(rowId); else next.delete(rowId); return next; });

  return <section className="og-cx-page" aria-label="Tặng và thu hồi voucher">
    <PageHeader title="Tặng và thu hồi voucher" description={`Chọn chương trình do Admin tạo, chọn tối đa ${MAX_SELECTED} khách hàng và xem trước rồi mới xác nhận.`} />
    {campaigns.loading && <p className="og-cx-text" role="status">Đang tải chương trình…</p>}
    {campaigns.error && <Alert type="danger">{campaigns.error} <Button variant="outline" size="sm" onClick={campaigns.reload}>Thử lại</Button></Alert>}
    {!campaigns.loading && campaigns.data?.length === 0 && <EmptyState title="Chưa có chương trình voucher" description="Admin cần tạo chương trình trước khi KTV cấp voucher." />}
    {feedback && <Alert type={feedback.type} role="status">{feedback.text}</Alert>}
    {id > 0 && <div className="og-cx-split">
      <div className="og-cx-stack">
        <div className="og-cx-panel"><div className="og-cx-detail__body">
          <Select label="Chương trình voucher" searchable disabled={busy || !campaigns.data?.length} value={String(id)} onChange={value => { setId(Number(value)); reset(); }} options={(campaigns.data ?? []).map(c => {
            const expired = new Date(c.endTime).getTime() <= now, future = new Date(c.startTime).getTime() > now;
            return { value: String(c.id), label: c.code, description: c.title, badge: <Badge variant={!c.active || expired ? 'neutral' : future ? 'warning' : 'success'}>{!c.active ? 'Dừng phát' : expired ? 'Hết hạn' : future ? 'Sắp diễn ra' : 'Hoạt động'}</Badge> };
          })} />
          {campaign && <InfoList items={[
            { label: 'Ưu đãi', value: benefit(campaign) },
            { label: 'Đơn tối thiểu', value: campaign.minOrderAmount > 0 ? money(campaign.minOrderAmount) : 'Không yêu cầu' },
            { label: 'Đã cấp', value: `${campaign.issued}/${campaign.quantity}` },
            { label: 'Thời gian', value: `${dateTime(campaign.startTime)} đến ${dateTime(campaign.endTime)}` },
          ]} />}
        </div></div>
        {result && <div className="og-cx-panel"><DetailSection title="Kết quả lần gần nhất">
          <ul className="og-cx-links">{result.items.map(row => <li key={row.id}><div><CustomerName row={row} />{row.status !== 'SUCCESS' && <small>{row.reason}</small>}</div><Badge variant={row.status === 'SUCCESS' ? 'success' : 'neutral'}>{row.status === 'SUCCESS' ? 'Thành công' : 'Bỏ qua'}</Badge></li>)}</ul>
        </DetailSection></div>}
      </div>

      <div className="og-cx-panel">
        <div className="og-cx-detail__body">
          <div className="og-cx-badges">
            <div className="og-cx-segment" role="group" aria-label="Thao tác voucher">
              <Button size="sm" variant={granting ? 'primary' : 'ghost'} disabled={busy} aria-pressed={granting} onClick={() => changeAction('GRANT')}>Cấp voucher</Button>
              <Button size="sm" variant={granting ? 'ghost' : 'primary'} disabled={busy} aria-pressed={!granting} onClick={() => changeAction('REVOKE')}>Thu hồi voucher</Button>
            </div>
            {!granting && <span className="og-cx-text">Chỉ thu hồi voucher chưa dùng và chưa hết hạn.</span>}
          </div>
          <fieldset className="og-cx-filters og-cx-fieldset" disabled={busy} aria-label="Lọc khách hàng">
            <input className="og-input" type="text" aria-label="Tên hoặc email" value={query} onChange={e => { setQuery(e.target.value); reset(); }} placeholder="Tìm theo tên hoặc email…" />
            <Select hideLabel label="Vai trò" disabled={busy} value={role} onChange={value => { setRole(value); reset(); }} options={[{ value: 'ALL', label: 'Mọi khách hàng' }, { value: 'BUYER', label: 'Người mua' }, { value: 'SELLER', label: 'Người bán' }]} />
            <Select hideLabel label="Tình trạng" disabled={busy || (granting && eligibleOnly)} value={status} onChange={value => { setStatus(value); reset(); }} options={[{ value: 'ACTIVE', label: 'Hoạt động' }, { value: 'ALL', label: 'Tất cả tình trạng' }, { value: 'LOCKED', label: 'Bị khóa' }, { value: 'SUSPENDED', label: 'Tạm ngừng' }, { value: 'DEACTIVATED', label: 'Ngừng hoạt động' }]} />
            {granting && <label className="og-cx-check"><input type="checkbox" checked={eligibleOnly} onChange={e => { setEligibleOnly(e.target.checked); if (e.target.checked) setStatus('ACTIVE'); reset(); }} />Chỉ người đủ điều kiện</label>}
          </fieldset>
          {targets.error && <Alert type="danger">{targets.error} <Button variant="outline" size="sm" onClick={targets.reload}>Thử lại</Button></Alert>}
          {targets.loading && !targets.data && <p className="og-cx-text" role="status">Đang lọc danh sách…</p>}
          {targets.data && <div className="og-cx-badges">
            <span className="og-cx-text">{targets.data.total} khách hàng phù hợp</span>
            <Button variant="outline" size="sm" disabled={busy || !rows.some(r => r.eligible)} onClick={() => setSelected(prev => new Set([...prev, ...rows.filter(r => r.eligible).map(r => r.id)].slice(0, MAX_SELECTED)))}>Chọn người đủ điều kiện trên trang</Button>
            <Button variant="ghost" size="sm" disabled={busy || !selected.size} onClick={() => setSelected(new Set())}>Bỏ chọn</Button>
          </div>}
        </div>
        {targets.data && (rows.length === 0 ? <EmptyState title="Không có khách hàng phù hợp" description="Thử thay đổi từ khóa hoặc bộ lọc." /> : <DataTable
          caption="Khách hàng"
          rows={rows}
          rowKey={row => row.id}
          columns={[
            { key: 'pick', header: <span className="og-sr-only">Chọn</span>, width: '44px', render: row => <input type="checkbox" className="og-cx-tick" aria-label={`Chọn ${row.userName}`} checked={selected.has(row.id)} disabled={busy || !row.eligible || (!selected.has(row.id) && selected.size >= MAX_SELECTED)} onChange={e => toggle(row.id, e.target.checked)} /> },
            { key: 'name', header: 'Khách hàng', render: row => <CustomerName row={row} /> },
            { key: 'eligible', header: 'Điều kiện', render: row => <><Badge variant={row.eligible ? 'success' : 'neutral'}>{row.eligible ? 'Đủ điều kiện' : 'Không đủ điều kiện'}</Badge>{row.reason && <small>{row.reason}</small>}{!granting && <small>Voucher {row.id.slice(0, 8)}</small>}</> },
          ]}
        />)}
        {targets.data && targets.data.total > targets.data.size && <div className="og-cx-panel__foot"><Pagination total={targets.data.total} page={page} totalPages={Math.ceil(targets.data.total / targets.data.size)} disabled={busy} onPage={setPage} /></div>}
        <div className="og-cx-detail__body">
          <ReasonField id="voucher-reason" label={`Lý do ${verb}`} maxLength={1000} disabled={busy} value={reason} onChange={setReason} placeholder={`Vì sao ${verb} voucher cho các khách hàng này…`} hint="Bắt buộc. Lưu trong lịch sử và gửi cho khách hàng." />
        </div>
        <DecisionBar note={<strong>Đã chọn {selected.size}/{MAX_SELECTED}</strong>}>
          <Button disabled={busy || !selected.size || !reason.trim() || !targets.data} onClick={() => void prepare()}>{busy ? 'Đang kiểm tra…' : `Xem trước ${verb}`}</Button>
        </DecisionBar>
      </div>
    </div>}
    <ConfirmDialog
      isOpen={preview !== null}
      title={`Xác nhận ${verb} voucher`}
      confirmText="Xác nhận thao tác"
      variant={granting ? 'primary' : 'danger'}
      isLoading={busy}
      confirmDisabled={preview?.batch.successful === 0}
      onCancel={() => setPreview(null)}
      onConfirm={() => void execute()}
      message={preview && <div className="og-cx-stack">
        <p>{preview.batch.successful} khách hàng đủ điều kiện, {preview.batch.skipped} sẽ bỏ qua. Hệ thống kiểm tra lại từng người khi xử lý.</p>
        <p className="og-cx-text">Lý do: {preview.body.reason}</p>
        {feedback?.type === 'danger' && <Alert type="danger">{feedback.text}</Alert>}
        <ul className="og-cx-bulk">{preview.batch.items.map(row => <li key={row.id}><div><CustomerName row={row} /></div><Badge variant={row.eligible ? 'success' : 'neutral'}>{row.eligible ? 'Đủ điều kiện' : row.reason || 'Bỏ qua'}</Badge></li>)}</ul>
      </div>}
    />
  </section>;
}
