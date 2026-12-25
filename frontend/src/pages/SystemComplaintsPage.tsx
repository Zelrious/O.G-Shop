import { useEffect, useState } from 'react';
import { returnCaseApi, type ReturnCaseDetail } from '../features/disputes/returnCaseApi';
import { parseCaseEventAction } from '../features/disputes/caseEventMeta';
import { Alert, Badge, Button, Modal, Select, type BadgeVariant } from '../shared/components';

const STATES: Record<string, { label: string; variant: BadgeVariant }> = {
  OPEN: { label: 'Đã gửi', variant: 'info' },
  REVIEWING: { label: 'Đang xem xét', variant: 'warning' },
  CLOSED: { label: 'Đã chấp nhận', variant: 'success' },
  REJECTED: { label: 'Đã từ chối', variant: 'danger' },
};

const SOURCES = [
  { value: 'account', label: 'Tài khoản' },
  { value: 'orderId', label: 'Đơn hàng' },
  { value: 'productId', label: 'Tin đăng' },
  { value: 'listingChargeId', label: 'Khoản phí đăng tin' },
  { value: 'paymentIntentId', label: 'Giao dịch thanh toán' },
];

function Complaint({ issue, onChange }: { issue: ReturnCaseDetail; onChange: (row: ReturnCaseDetail) => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const progress = issue.events?.filter(e => e.eventType === 'SUPPLEMENTED').at(-1);
  const requested = parseCaseEventAction(progress?.metadata) === 'INFORMATION_REQUEST';
  const state = STATES[issue.state] ?? { label: 'Đang xử lý', variant: 'neutral' as const };
  return <article className="og-panel og-return" aria-label={'Hồ sơ #' + issue.caseId}>
    <div className="og-panel__head"><h2 className="og-title-s">Hồ sơ #{issue.caseId}</h2><Badge variant={state.variant}>{state.label}</Badge></div>
    <p>{issue.fullDescription}</p>
    {issue.evidence?.map(e => <p className="og-muted" key={e.evidenceId}>{e.textContent}</p>)}
    {issue.events?.filter(e => e.eventType === 'SUPPLEMENTED').map(e => <p className="og-muted" key={e.eventId}>{e.reason}</p>)}
    {issue.decisions?.map((d, i) => <Alert key={i} type={issue.state === 'REJECTED' ? 'warning' : 'success'} role="status"><strong>Kết quả:</strong> {d.reason}</Alert>)}
    {requested && issue.state === 'REVIEWING' && <form className="og-form" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError('');
      try {
        onChange(await returnCaseApi.issueProgress('/trustsafety/system-issues/' + issue.caseId + '/supplements', note.trim(), progress?.eventId));
        setNote('');
      } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      <label>Nội dung bổ sung<textarea className="og-input" rows={3} required maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="og-flow__actions"><Button type="submit" disabled={busy}>Gửi bổ sung</Button></div>
    </form>}
    {error && <Alert type="danger">{error}</Alert>}
  </article>;
}

export function SystemComplaintsPage() {
  const [rows, setRows] = useState<ReturnCaseDetail[]>([]);
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [source, setSource] = useState('account');
  const [reference, setReference] = useState('');
  const numeric = source === 'orderId' || source === 'productId';
  const [evidence, setEvidence] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const [sendError, setSendError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setLoading(true); setError('');
    try { setRows(await returnCaseApi.mySystemIssues()); }
    catch (err) { setError((err as Error).message); } finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);
  function update(row: ReturnCaseDetail) { setRows(old => [row, ...old.filter(c => c.caseId !== row.caseId)]); }
  return <>
    <div className="og-page-head">
      <h1 className="og-title-l">Khiếu nại hệ thống</h1>
      <div className="og-page-head__actions"><Button type="button" onClick={() => { setSendError(''); setOpen(true); }}>Gửi khiếu nại</Button></div>
    </div>
    <p className="og-muted">Dùng khi bị thu trùng phí, đã trả phí mà tin chưa mở, hoặc tiền tới sau khi đơn đã hủy.</p>
    {error && <Alert type="danger">{error} <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>Thử lại</Button></Alert>}
    {loading && !rows.length ? <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải hồ sơ…</p></div>
      : rows.length ? rows.map(issue => <Complaint key={issue.caseId} issue={issue} onChange={update} />)
        : !error && <div className="og-empty"><h2 className="og-title-s">Chưa có khiếu nại nào</h2></div>}

    {open && <Modal title="Gửi khiếu nại" busy={busy} onClose={() => setOpen(false)} footer={<><Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Hủy</Button><Button type="submit" form="system-complaint" isLoading={busy}>Gửi</Button></>}>
      <form id="system-complaint" className="og-form" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => {
        e.preventDefault(); setBusy(true); setSendError('');
        try {
          update(await returnCaseApi.createSystemIssue(description.trim(), source === 'account' ? {} : { [source]: numeric ? Number(reference) : reference.trim() }, evidence.trim(), key));
          setDescription(''); setReference(''); setSource('account'); setEvidence(''); setKey(crypto.randomUUID()); setOpen(false);
        } catch (err) { setSendError((err as Error).message); } finally { setBusy(false); }
      }}>
        {sendError && <Alert type="danger">{sendError}</Alert>}
        <Select label="Liên quan đến" value={source} options={SOURCES} onChange={value => { setSource(value); setReference(''); setKey(crypto.randomUUID()); }} />
        {source !== 'account' && <label>{source === 'orderId' ? 'Mã đơn' : source === 'productId' ? 'Mã tin' : 'Mã giao dịch'}<input className="og-input" required type={numeric ? 'number' : 'text'} min={1}
          pattern={numeric ? undefined : '[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}'}
          value={reference} onChange={e => setReference(e.target.value)} /></label>}
        <label>Chuyện gì đã xảy ra?<textarea className="og-input" rows={4} required minLength={10} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <label>Bằng chứng (nếu có)<textarea className="og-input" rows={3} placeholder="Mã giao dịch, thời gian, số tiền…" maxLength={2000} value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
        <p className="og-muted">Đừng gửi mật khẩu hay mã OTP.</p>
      </form>
    </Modal>}
  </>;
}
