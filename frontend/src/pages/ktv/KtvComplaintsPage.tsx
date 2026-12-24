import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  returnCaseApi,
  type AdminAssigneeOption,
  type ApiErrorWithStatus,
  type ReturnCaseDetail,
} from '../../features/disputes/returnCaseApi';
import { parseCaseEventAction } from '../../features/disputes/caseEventMeta';
import { isClosedSystemIssue, SYSTEM_ISSUE_STATE_LABELS } from '../../features/disputes/systemIssueState';
import {
  Alert, Badge, Button, ConfirmDialog, DecisionBar, DetailPanel, DetailSection, EmptyState, InfoList, PageHeader,
  QueueItem, QueueLayout, QueuePanel, ReasonField, Select, Timeline, type TimelineEntry,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatWaiting } from '../../shared/utils/elapsed';

type FinalAction = 'CONFIRM_ISSUE' | 'REJECT_ISSUE' | 'escalate';
const MIN_REASON = 5;

const FINAL_ACTIONS: Record<FinalAction, { title: string; confirm: string; message: string; danger?: boolean }> = {
  CONFIRM_ISSUE: { title: 'Xác nhận sự cố', confirm: 'Xác nhận sự cố', message: 'Khiếu nại được chấp nhận và hồ sơ đóng lại. Người gửi nhận được nội dung xử lý.' },
  REJECT_ISSUE: { title: 'Từ chối khiếu nại', confirm: 'Từ chối', message: 'Khiếu nại bị từ chối và hồ sơ đóng lại. Người gửi nhận được lý do.', danger: true },
  escalate: { title: 'Chuyển hồ sơ cho Admin', confirm: 'Chuyển Admin', message: 'Admin được chọn sẽ quyết định thay bạn.' },
};

const formatTime = (value?: string | null) => (value ? new Date(value).toLocaleString('vi-VN') : undefined);
const stateLabel = (state: string) => SYSTEM_ISSUE_STATE_LABELS[state] || state;
const stateTone = (state: string) => (state === 'OPEN' ? 'warning' : state === 'REJECTED' ? 'danger' : isClosedSystemIssue(state) ? 'success' : 'info');

function buildTimeline(issue: ReturnCaseDetail): TimelineEntry[] {
  return [
    { key: 'created', title: 'Người dùng gửi khiếu nại', meta: formatTime(issue.createdAt) },
    ...(issue.events ?? [])
      .filter((event) => event.eventType === 'SUPPLEMENTED')
      .map((event) => {
        const action = parseCaseEventAction(event.metadata);
        return {
          key: event.eventId,
          title: action === 'INFORMATION_REQUEST' ? 'KTV yêu cầu bổ sung' : action === 'INFORMATION_RECEIVED' ? 'Người gửi đã bổ sung' : 'Cập nhật hồ sơ',
          meta: formatTime(event.occurredAt),
          note: event.reason,
        };
      }),
    ...(issue.decisions ?? []).map((decision, index) => ({
      key: `decision-${index}`,
      title: issue.state === 'REJECTED' ? 'Đã từ chối' : 'Đã chấp nhận',
      meta: formatTime(issue.closedAt),
      note: decision.reason,
    })),
  ];
}

function CaseReview({ issue, admins, adminsError, reload }: { issue: ReturnCaseDetail; admins: AdminAssigneeOption[]; adminsError: string; reload: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [admin, setAdmin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<FinalAction | null>(null);
  const latest = issue.events?.filter((event) => event.eventType === 'SUPPLEMENTED').at(-1);
  const pending = parseCaseEventAction(latest?.metadata) === 'INFORMATION_REQUEST';
  const note = reason.trim();
  const reviewing = issue.state === 'REVIEWING';
  const answers = (issue.evidence ?? []).filter((item) => item.textContent && item.textContent !== issue.fullDescription);

  async function act(action: 'receive' | 'information' | FinalAction) {
    setBusy(true);
    setError('');
    try {
      if (action === 'receive' || action === 'information') {
        await returnCaseApi.issueProgress(`/ktv/system-issues/${issue.caseId}/${action}`, note);
      } else if (action === 'escalate') {
        await returnCaseApi.ktvEscalateCase(issue.caseId, Number(admin), note);
      } else {
        await returnCaseApi.ktvDecideSystemIssue(issue.caseId, action, note);
      }
      setReason('');
      await reload();
    } catch (ex) {
      setError((ex as Error).message);
    } finally {
      setConfirming(null);
      setBusy(false);
    }
  }

  return (
    <DetailPanel
      label={`Hồ sơ #${issue.caseId}`}
      title={`Hồ sơ #${issue.caseId}`}
      badges={<Badge variant={stateTone(issue.state)}>{stateLabel(issue.state)}</Badge>}
      meta={['Khiếu nại hệ thống', issue.createdAt && `Gửi ${formatTime(issue.createdAt)}`].filter(Boolean).join(' · ')}
      aside={issue.state === 'OPEN' && <Button disabled={busy} onClick={() => void act('receive')}>Tiếp nhận</Button>}
      busy={busy}
    >
      <div className="og-cx-detail__body">
        {error && <Alert type="danger">{error}</Alert>}
        <DetailSection title="Nội dung khiếu nại">
          <p className="og-cx-text">{issue.fullDescription || (issue.state === 'OPEN' ? 'Tiếp nhận để xem nội dung.' : 'Người gửi không ghi mô tả.')}</p>
        </DetailSection>
        <div className="og-cx-columns">
          <DetailSection title="Thông tin hồ sơ">
            <InfoList
              items={[
                { label: 'Đơn hàng', value: issue.orderId ? `ORD-${issue.orderId}` : 'Không gắn đơn hàng' },
                ...(!isClosedSystemIssue(issue.state) && issue.currentRound?.ktvDueAt ? [{ label: 'Hạn xử lý', value: formatTime(issue.currentRound.ktvDueAt) }] : []),
                ...answers.map((item, index) => ({ label: answers.length > 1 ? `Bằng chứng ${index + 1}` : 'Bằng chứng', value: item.textContent })),
              ]}
            />
          </DetailSection>
          <DetailSection title="Tiến trình">
            <Timeline items={buildTimeline(issue)} />
          </DetailSection>
        </div>
        {reviewing && (
          <>
            {pending && <Alert type="info" role="status">Đang chờ người gửi bổ sung. Bạn vẫn có thể chuyển hồ sơ cho Admin.</Alert>}
            <ReasonField id={`issue-reason-${issue.caseId}`} label="Nội dung xử lý" maxLength={2000} value={reason} onChange={setReason} disabled={busy} placeholder="Ghi kết quả kiểm tra hoặc thông tin cần người gửi bổ sung…" hint={`Cần ít nhất ${MIN_REASON} ký tự để ra quyết định hoặc chuyển Admin.`} />
            <div className="og-cx-inline">
              <Select label="Chuyển cho Admin" value={admin} placeholder="Chọn Admin" disabled={busy || !admins.length} error={adminsError || undefined} onChange={setAdmin} options={admins.map((item) => ({ value: String(item.userId), label: item.fullName }))} />
              <Button variant="outline" disabled={busy || !admin || note.length < MIN_REASON} onClick={() => setConfirming('escalate')}>Chuyển Admin</Button>
            </div>
          </>
        )}
      </div>
      {reviewing && (
        <DecisionBar note="Xác nhận hoặc từ chối sẽ đóng hồ sơ.">
          <Button variant="outline" disabled={busy || pending || !note} onClick={() => void act('information')}>Yêu cầu bổ sung</Button>
          <Button variant="danger-outline" disabled={busy || pending || note.length < MIN_REASON} onClick={() => setConfirming('REJECT_ISSUE')}>Từ chối</Button>
          <Button disabled={busy || pending || note.length < MIN_REASON} onClick={() => setConfirming('CONFIRM_ISSUE')}>Xác nhận sự cố</Button>
        </DecisionBar>
      )}
      {confirming && (
        <ConfirmDialog
          isOpen
          title={FINAL_ACTIONS[confirming].title}
          message={<><p>{FINAL_ACTIONS[confirming].message}</p><p className="og-cx-text">Nội dung: {note}</p></>}
          confirmText={FINAL_ACTIONS[confirming].confirm}
          cancelText="Quay lại"
          variant={FINAL_ACTIONS[confirming].danger ? 'danger' : 'primary'}
          isLoading={busy}
          onConfirm={() => void act(confirming)}
          onCancel={() => setConfirming(null)}
        />
      )}
    </DetailPanel>
  );
}

export function KtvComplaintsPage() {
  const params = useParams<{ caseId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const rawCaseId = params.caseId ?? searchParams.get('caseId');
  const hasCaseParam = rawCaseId !== null && rawCaseId !== undefined && rawCaseId.trim() !== '';
  const focusedCaseId = hasCaseParam && /^\d+$/.test(rawCaseId.trim()) ? Number(rawCaseId.trim()) : null;

  const [rows, setRows] = useState<ReturnCaseDetail[]>([]);
  const [showClosed, setShowClosed] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [admins, setAdmins] = useState<AdminAssigneeOption[]>([]);
  const [adminsError, setAdminsError] = useState('');
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError('');
    setErrorStatus(null);
    setLoading(true);
    try {
      if (hasCaseParam && focusedCaseId === null) {
        setRows([]);
        setErrorStatus(404);
        setError(`Mã hồ sơ khiếu nại không hợp lệ (${rawCaseId}).`);
        return;
      }
      setRows(focusedCaseId !== null ? [await returnCaseApi.getKtvSystemIssueById(focusedCaseId)] : await returnCaseApi.getKtvSystemIssues());
    } catch (ex) {
      const err = ex as ApiErrorWithStatus;
      setRows([]);
      setErrorStatus(err.status ?? null);
      if (err.status === 404) {
        setError(`Không tìm thấy khiếu nại hệ thống #${focusedCaseId ?? rawCaseId}.`);
      } else if (err.status === 403) {
        setError(err.message || 'Bạn không có quyền truy cập khiếu nại hệ thống này.');
      } else {
        setError(err.message || 'Không thể tải danh sách khiếu nại hệ thống.');
      }
    } finally {
      setLoading(false);
    }
  }, [hasCaseParam, focusedCaseId, rawCaseId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    returnCaseApi.getKtvAdmins().then(setAdmins).catch((ex) => setAdminsError((ex as Error).message || 'Không tải được danh sách Admin.'));
  }, []);

  const open = rows.filter((row) => !isClosedSystemIssue(row.state));
  const closed = rows.filter((row) => isClosedSystemIssue(row.state));
  const visible = hasCaseParam ? rows : showClosed ? closed : open;
  const selected = visible.find((row) => row.caseId === selectedId) ?? visible[0];
  const review = selected && <CaseReview key={selected.caseId} issue={selected} admins={admins} adminsError={adminsError} reload={load} />;

  return (
    <section className="og-cx-page" aria-label="Khiếu nại hệ thống">
      <PageHeader
        title="Khiếu nại hệ thống"
        description="Tiếp nhận khiếu nại về lỗi hệ thống, yêu cầu bổ sung, kết luận hoặc chuyển Admin."
        actions={
          <>
            {hasCaseParam && <Button variant="outline" onClick={() => navigate('/ktv/complaints')}>Xem tất cả khiếu nại</Button>}
            <Button variant="outline" disabled={loading} onClick={() => void load()}>Cập nhật danh sách</Button>
          </>
        }
      />
      {error && <Alert type="danger" data-status={errorStatus ?? ''}>{error}</Alert>}
      {loading && rows.length === 0 && <p className="og-cx-text" role="status">Đang tải hồ sơ…</p>}
      {!hasCaseParam && rows.length > 0 && (
        <div className="og-cx-tabs" role="group" aria-label="Lọc khiếu nại">
          <button type="button" aria-pressed={!showClosed} onClick={() => setShowClosed(false)}>Đang mở ({open.length})</button>
          <button type="button" aria-pressed={showClosed} onClick={() => setShowClosed(true)}>Đã đóng ({closed.length})</button>
        </div>
      )}
      {hasCaseParam ? review : visible.length > 0 ? (
        <QueueLayout
          queue={
            <QueuePanel label="Danh sách khiếu nại" title={`${visible.length} khiếu nại`}>
              <ul aria-busy={loading}>
                {visible.map((row) => (
                  <QueueItem
                    key={row.caseId}
                    title={`Khiếu nại #${row.caseId}`}
                    time={formatWaiting(row.createdAt) ?? undefined}
                    description={row.fullDescription?.slice(0, 90)}
                    extra={[stateLabel(row.state), row.orderId && `Đơn ORD-${row.orderId}`].filter(Boolean).join(' · ')}
                    icon={<ConsoleIcons.AlertTriangle size={18} />}
                    selected={row.caseId === selected?.caseId}
                    onSelect={() => setSelectedId(row.caseId)}
                  />
                ))}
              </ul>
            </QueuePanel>
          }
          detail={review}
        />
      ) : !loading && !error && (
        <EmptyState title={showClosed ? 'Chưa có khiếu nại đã đóng' : 'Chưa có hồ sơ cần xử lý.'} description="Khiếu nại mới sẽ xuất hiện khi bạn cập nhật danh sách." />
      )}
    </section>
  );
}
