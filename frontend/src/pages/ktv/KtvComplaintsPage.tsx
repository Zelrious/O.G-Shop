import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  returnCaseApi,
  type AdminAssigneeOption,
  type ApiErrorWithStatus,
  type ReturnCaseDetail,
} from '../../features/disputes/returnCaseApi';
import { parseCaseEventAction } from '../../features/disputes/caseEventMeta';
import { Button } from '../../shared/components';

const labels: Record<string, string> = {
  OPEN: 'Đã gửi',
  REVIEWING: 'Đang xem xét',
  CLOSED: 'Đã chấp nhận',
  REJECTED: 'Đã từ chối',
};

function CaseReview({ issue, admins, reload }: { issue: ReturnCaseDetail; admins: AdminAssigneeOption[]; reload: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [admin, setAdmin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = issue.events?.filter(e => e.eventType === 'SUPPLEMENTED').at(-1);
  const pending = parseCaseEventAction(latest?.metadata) === 'INFORMATION_REQUEST';
  async function act(action: string) {
    setBusy(true); setError('');
    try {
      if (action === 'receive' || action === 'information') {
        await returnCaseApi.issueProgress('/ktv/system-issues/' + issue.caseId + '/' + action, reason.trim());
      } else if (action === 'escalate') {
        await returnCaseApi.ktvEscalateCase(issue.caseId, Number(admin), reason.trim());
      } else {
        await returnCaseApi.ktvDecideSystemIssue(issue.caseId, action as 'CONFIRM_ISSUE' | 'REJECT_ISSUE', reason.trim());
      }
      setReason(''); await reload();
    } catch (ex) { setError((ex as Error).message); } finally { setBusy(false); }
  }
  return <article className="og-account-detail" aria-label={'Hồ sơ #' + issue.caseId}>
    <h2>Hồ sơ #{issue.caseId} · {issue.caseType || 'SYSTEM_ISSUE'} · {labels[issue.state] || issue.state}</h2>
    {issue.orderId ? <p>Đơn hàng liên quan: <strong>ORD-{issue.orderId}</strong></p> : null}
    <p>{issue.fullDescription}</p>
    {issue.evidence?.map(e => <p key={e.evidenceId}>{e.textContent}</p>)}
    {issue.events?.filter(e => e.eventType === 'SUPPLEMENTED').map(e => <p key={e.eventId}>{e.reason}</p>)}
    {issue.decisions?.map((d, i) => <p key={i}>{issue.state === 'REJECTED' ? 'Đã từ chối' : 'Đã chấp nhận'} · {d.reason}</p>)}
    {issue.state === 'OPEN' && <Button disabled={busy} onClick={() => void act('receive')}>Tiếp nhận</Button>}
    {issue.state === 'REVIEWING' && <>
      <label>Nội dung xử lý<textarea value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} /></label>
      {pending && <p>Đang chờ người gửi bổ sung</p>}
      <Button disabled={busy || !!pending || !reason.trim()} onClick={() => void act('information')}>Yêu cầu bổ sung</Button>
      <Button disabled={busy || !!pending || reason.trim().length < 5} onClick={() => void act('CONFIRM_ISSUE')}>Xác nhận sự cố</Button>
      <Button disabled={busy || !!pending || reason.trim().length < 5} onClick={() => void act('REJECT_ISSUE')}>Từ chối</Button>
      <label>Admin tiếp nhận<select value={admin} onChange={e => setAdmin(e.target.value)}><option value="">Chọn Admin</option>
        {admins.map(a => <option key={a.userId} value={a.userId}>{a.fullName}</option>)}</select></label>
      <Button disabled={busy || !admin || reason.trim().length < 5} onClick={() => void act('escalate')}>Chuyển Admin</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

export function KtvComplaintsPage() {
  const params = useParams<{ caseId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const rawCaseId = params.caseId ?? searchParams.get('caseId');
  const hasCaseParam = rawCaseId !== null && rawCaseId !== undefined && rawCaseId.trim() !== '';
  const focusedCaseId = hasCaseParam && /^\d+$/.test(rawCaseId.trim()) ? Number(rawCaseId.trim()) : null;

  const [rows, setRows] = useState<ReturnCaseDetail[]>([]);
  const [focusedIssue, setFocusedIssue] = useState<ReturnCaseDetail | null>(null);
  const [admins, setAdmins] = useState<AdminAssigneeOption[]>([]);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError('');
    setErrorStatus(null);
    setLoading(true);
    try {
      if (hasCaseParam) {
        if (focusedCaseId === null) {
          setFocusedIssue(null);
          setErrorStatus(404);
          setError(`Mã hồ sơ khiếu nại không hợp lệ (${rawCaseId}).`);
          return;
        }
        const detail = await returnCaseApi.getKtvSystemIssueById(focusedCaseId);
        setFocusedIssue(detail);
        setRows([detail]);
      } else {
        setFocusedIssue(null);
        setRows(await returnCaseApi.getKtvSystemIssues());
      }
    } catch (ex) {
      const err = ex as ApiErrorWithStatus;
      setFocusedIssue(null);
      setRows([]);
      setErrorStatus(err.status ?? null);
      if (err.status === 404) {
        setError(`Không tìm thấy khiếu nại hệ thống #${focusedCaseId ?? rawCaseId} (404).`);
      } else if (err.status === 403) {
        setError(err.message || 'Bạn không có quyền truy cập khiếu nại hệ thống này (403).');
      } else {
        setError(err.message || 'Không thể tải danh sách khiếu nại hệ thống.');
      }
    } finally {
      setLoading(false);
    }
  }, [hasCaseParam, focusedCaseId, rawCaseId]);

  useEffect(() => {
    void load();
    returnCaseApi.getKtvAdmins().then(setAdmins).catch(ex => setError((ex as Error).message));
  }, [load]);

  return <main><h1>Tiếp nhận &amp; Xử lý khiếu nại</h1>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
      <Button disabled={loading} onClick={() => void load()}>Cập nhật danh sách</Button>
      {hasCaseParam && (
        <Button onClick={() => navigate('/ktv/complaints')}>Xem tất cả khiếu nại</Button>
      )}
    </div>
    {error && <p role="alert" data-status={errorStatus ?? ''}>{error}</p>}
    {loading && <p role="status">Đang tải hồ sơ…</p>}
    {!loading && !error && !hasCaseParam && rows.length === 0 && <p>Chưa có hồ sơ cần xử lý.</p>}
    {!loading && !error && hasCaseParam && focusedIssue && (
      <CaseReview key={focusedIssue.caseId} issue={focusedIssue} admins={admins} reload={load} />
    )}
    {!loading && !error && !hasCaseParam && rows.map(row => <CaseReview key={row.caseId} issue={row} admins={admins} reload={load} />)}
  </main>;
}
