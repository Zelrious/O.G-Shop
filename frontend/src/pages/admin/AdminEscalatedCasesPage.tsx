import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Badge, Button, ConfirmDialog, DecisionBar, DetailPanel, DetailSection, EmptyState, InfoList, OptionCards,
  PageHeader, Pagination, QueueItem, QueueLayout, QueuePanel, ReasonField, Select, Timeline, type OptionCard,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatVnd } from '../../shared/utils/currency';
import { formatWaiting } from '../../shared/utils/elapsed';
import {
  returnCaseApi, type AdminAssigneeOption, type AdminEscalatedCasePage, type AdminEscalatedCaseSummary, type ReturnCaseDetail,
} from '../../features/disputes/returnCaseApi';
import { isClosedSystemIssue, SYSTEM_ISSUE_STATE_LABELS } from '../../features/disputes/systemIssueState';
import { Uc83SettlementConfirmPanel } from '../../features/disputes/Uc83SettlementConfirmPanel';
import { formatDateTime } from '../../features/management/adminOpsLabels';
import { benefit, voucherApi, type Campaign } from '../../features/vouchers/voucherApi';

const PAGE_SIZE = 20;
const SLA_MS = 48 * 60 * 60 * 1000;
const MIN_DECISION = 10;
const MIN_REASON = 5;

type Outcome = 'FULL_GOODS_REFUND' | 'EXEMPT_GOODS_REFUND';
type Resolution = 'CONFIRM_ISSUE' | 'REJECT_ISSUE';
const OUTCOMES: OptionCard<Outcome>[] = [
  { value: 'FULL_GOODS_REFUND', title: 'Hoàn 100% tiền hàng cho người mua', description: 'Người bán không nhận tiền hàng của đơn này.' },
  { value: 'EXEMPT_GOODS_REFUND', title: 'Miễn hoàn tiền hàng', description: 'Tiền hàng được giải ngân cho người bán.' },
];
const RESOLUTIONS: OptionCard<Resolution>[] = [
  { value: 'CONFIRM_ISSUE', title: 'Chấp nhận lỗi hệ thống', description: 'Hồ sơ đóng lại và bạn có thể cấp voucher bồi thường.' },
  { value: 'REJECT_ISSUE', title: 'Từ chối khiếu nại', description: 'Hồ sơ đóng lại, không được bồi thường.' },
];
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const titleOf = <T extends string>(options: OptionCard<T>[], value: T | null) => options.find((item) => item.value === value)?.title;

interface CaseActionProps { onDone: (message: string) => Promise<void> }

function Handover({ caseId, admins, adminsError, onDone }: CaseActionProps & { caseId: number; admins: AdminAssigneeOption[]; adminsError: string }) {
  const [adminId, setAdminId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await returnCaseApi.adminHandoverCase(caseId, Number(adminId), reason.trim());
      const receiver = admins.find((item) => String(item.userId) === adminId);
      await onDone(`Đã bàn giao hồ sơ #${caseId} cho ${receiver?.fullName ?? `Admin #${adminId}`}.`);
    } catch (err) {
      setError(errorText(err, 'Không thể bàn giao hồ sơ.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DetailSection title="Bàn giao Admin khác" note="Người nhận thấy toàn bộ lịch sử hồ sơ và ra quyết định thay bạn.">
      <div className="og-cx-stack">
        {error && <Alert type="danger">{error}</Alert>}
        <Select label="Admin nhận bàn giao" placeholder="Chọn Admin" value={adminId} disabled={busy || !admins.length} error={adminsError || undefined} onChange={setAdminId} options={admins.map((item) => ({ value: String(item.userId), label: `${item.fullName} (#${item.userId})` }))} />
        <ReasonField id={`handover-${caseId}`} label="Lý do bàn giao" maxLength={2000} value={reason} onChange={setReason} disabled={busy} hint={`Ít nhất ${MIN_REASON} ký tự.`} />
        <div><Button variant="outline" isLoading={busy} disabled={!adminId || reason.trim().length < MIN_REASON} onClick={() => void submit()}>Bàn giao</Button></div>
      </div>
    </DetailSection>
  );
}

function ReturnReview({ item, admins, adminsError, onDone }: CaseActionProps & { item: AdminEscalatedCaseSummary; admins: AdminAssigneeOption[]; adminsError: string }) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitted = item.completeSubmissionAt ? Date.parse(item.completeSubmissionAt) : NaN;

  async function decide() {
    if (!outcome) return;
    setBusy(true);
    setError('');
    try {
      await returnCaseApi.adminDecideRound2(item.caseId, { outcome, reason: reason.trim() });
      await onDone(`Đã ban hành quyết định cho hồ sơ #${item.caseId}: ${titleOf(OUTCOMES, outcome)}.`);
    } catch (err) {
      setError(errorText(err, 'Không thể gửi quyết định.'));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <DetailPanel
      label={`Hồ sơ #${item.caseId}`}
      title={`Hồ sơ trả hàng #${item.caseId}`}
      badges={<Badge variant="danger">{item.slaOverdueHours ? `Quá hạn ${item.slaOverdueHours.toLocaleString('vi-VN')} giờ` : 'Đã chuyển Admin'}</Badge>}
      meta="Vòng 2, sau khi người bán nhận lại hàng"
      busy={busy}
    >
      <div className="og-cx-detail__body">
        {error && <Alert type="danger">{error}</Alert>}
        <div className="og-cx-columns">
          <DetailSection title="Thông tin hồ sơ">
            <InfoList
              items={[
                { label: 'Đơn hàng', value: item.orderCode ?? (item.orderId ? `ORD-${item.orderId}` : '—') },
                { label: 'Người mua', value: item.buyerId ? `#${item.buyerId}` : '—' },
                { label: 'Người bán', value: item.sellerId ? `#${item.sellerId}` : '—' },
                { label: 'KTV phụ trách', value: item.assignedKtvId ? `#${item.assignedKtvId}` : 'Chưa có' },
              ]}
            />
          </DetailSection>
          <DetailSection title="Diễn biến">
            <Timeline
              items={[
                { key: 'submitted', title: 'Hồ sơ đủ bằng chứng', meta: formatDateTime(item.completeSubmissionAt) },
                ...(Number.isNaN(submitted) ? [] : [{ key: 'due', title: 'Hạn 48 giờ của KTV', meta: formatDateTime(new Date(submitted + SLA_MS).toISOString()) }]),
                { key: 'escalated', title: 'Chuyển lên Admin', meta: formatDateTime(item.escalatedAt), note: item.escalationReason === 'KTV_SLA_EXPIRED_48H' ? 'KTV quá 48 giờ chưa ra quyết định.' : item.escalationReason },
              ]}
            />
          </DetailSection>
        </div>
        <OptionCards legend="Quyết định cuối cùng" options={OUTCOMES} value={outcome} onChange={setOutcome} disabled={busy} />
        <ReasonField id={`decision-${item.caseId}`} label="Căn cứ quyết định" required maxLength={2000} value={reason} onChange={setReason} disabled={busy} placeholder="Bằng chứng đã xem và lý do chọn phương án này…" hint={`Ít nhất ${MIN_DECISION} ký tự.`} />
      </div>
      <DecisionBar note="Quyết định cuối, không hoàn tác được.">
        <Button disabled={busy || !outcome || reason.trim().length < MIN_DECISION} onClick={() => setConfirming(true)}>Ban hành quyết định</Button>
      </DecisionBar>
      <div className="og-cx-detail__body">
        {item.orderId && <Uc83SettlementConfirmPanel orderId={item.orderId} />}
        <Handover caseId={item.caseId} admins={admins} adminsError={adminsError} onDone={onDone} />
      </div>
      {confirming && outcome && (
        <ConfirmDialog
          isOpen
          title="Ban hành quyết định cuối cùng"
          message={<><p>{titleOf(OUTCOMES, outcome)}, hồ sơ #{item.caseId}. Không hoàn tác được sau khi xác nhận.</p><p className="og-cx-text">Căn cứ: {reason.trim()}</p></>}
          confirmText="Xác nhận ban hành"
          cancelText="Quay lại"
          variant="danger"
          isLoading={busy}
          onConfirm={() => void decide()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </DetailPanel>
  );
}

function isCompensated(issue: ReturnCaseDetail): boolean {
  return (issue.events ?? []).some((event) => event.eventType === 'COMPENSATION' && /"compensationType"\s*:\s*"(VOUCHER|DEADLINE_EXTENSION)"/.test(event.metadata ?? ''));
}

function Compensation({ issue, onDone }: CaseActionProps & { issue: ReturnCaseDetail }) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [voucherId, setVoucherId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    voucherApi.campaigns('admin')
      .then((rows) => active && setCampaigns(rows.filter((row) => row.active && Date.parse(row.endTime) > Date.now())))
      .catch((err) => active && setError(errorText(err, 'Không tải được danh sách voucher.')));
    return () => { active = false; };
  }, []);

  async function grant() {
    if (!issue.createdBy) return;
    setBusy(true);
    setError('');
    try {
      const res = await returnCaseApi.grantAdminCompensation(issue.caseId, { compensationType: 'VOUCHER', recipientId: issue.createdBy, voucherId: Number(voucherId), reason: reason.trim() });
      await onDone(res.message);
    } catch (err) {
      setError(errorText(err, 'Không thể cấp voucher bồi thường.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DetailSection title="Bồi thường bằng voucher" note={`Voucher vào ví của người gửi khiếu nại (#${issue.createdBy ?? '—'}). Mỗi sự việc chỉ được bồi thường một lần.`}>
      <div className="og-cx-stack">
        {error && <Alert type="danger">{error}</Alert>}
        <Select label="Voucher" placeholder={campaigns?.length === 0 ? 'Không có voucher đang phát hành' : 'Chọn voucher'} searchable value={voucherId} disabled={busy || !campaigns?.length} onChange={setVoucherId} options={(campaigns ?? []).map((row) => ({ value: String(row.id), label: `${row.code} · ${benefit(row, formatVnd)}` }))} />
        <ReasonField id={`compensation-${issue.caseId}`} label="Lý do bồi thường" required maxLength={2000} value={reason} onChange={setReason} disabled={busy} hint={`Ít nhất ${MIN_REASON} ký tự. Người nhận thấy nội dung này.`} />
        <div><Button isLoading={busy} disabled={!voucherId || !issue.createdBy || reason.trim().length < MIN_REASON} onClick={() => void grant()}>Cấp voucher</Button></div>
      </div>
    </DetailSection>
  );
}

function IssueReview({ issue, admins, adminsError, onDone }: CaseActionProps & { issue: ReturnCaseDetail; admins: AdminAssigneeOption[]; adminsError: string }) {
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const closed = isClosedSystemIssue(issue.state);
  const escalation = issue.events?.filter((event) => event.eventType === 'ESCALATED').at(-1);

  async function decide() {
    if (!resolution) return;
    setBusy(true);
    setError('');
    try {
      await returnCaseApi.adminDecideSystemIssue(issue.caseId, resolution, reason.trim());
      await onDone(`Đã xử lý khiếu nại #${issue.caseId}: ${titleOf(RESOLUTIONS, resolution)}.`);
    } catch (err) {
      setError(errorText(err, 'Không thể gửi quyết định.'));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <DetailPanel
      label={`Khiếu nại #${issue.caseId}`}
      title={`Khiếu nại hệ thống #${issue.caseId}`}
      badges={<Badge variant={issue.state === 'REJECTED' ? 'danger' : closed ? 'success' : 'warning'}>{SYSTEM_ISSUE_STATE_LABELS[issue.state] ?? issue.state}</Badge>}
      meta={[issue.createdBy && `Người gửi #${issue.createdBy}`, issue.createdAt && `Gửi ${formatDateTime(issue.createdAt)}`].filter(Boolean).join(' · ')}
      busy={busy}
    >
      <div className="og-cx-detail__body">
        {error && <Alert type="danger">{error}</Alert>}
        <DetailSection title="Nội dung khiếu nại"><p className="og-cx-text">{issue.fullDescription || issue.description || 'Người gửi không ghi mô tả.'}</p></DetailSection>
        <DetailSection title="Thông tin hồ sơ">
          <InfoList
            items={[
              { label: 'Đơn hàng', value: issue.orderId ? `ORD-${issue.orderId}` : 'Không gắn đơn hàng' },
              ...(escalation ? [{ label: 'Lý do KTV chuyển', value: <>{escalation.reason}<small className="og-cx-info__sub">{formatDateTime(escalation.occurredAt)}</small></> }] : []),
              ...(issue.decisions ?? []).map((decision) => ({ label: 'Quyết định', value: <>{decision.reason}{issue.closedAt && <small className="og-cx-info__sub">{formatDateTime(issue.closedAt)}</small>}</> })),
            ]}
          />
        </DetailSection>
        {!closed && (
          <>
            <OptionCards legend="Kết luận" options={RESOLUTIONS} value={resolution} onChange={setResolution} disabled={busy} />
            <ReasonField id={`issue-${issue.caseId}`} label="Lý do quyết định" required maxLength={2000} value={reason} onChange={setReason} disabled={busy} hint={`Ít nhất ${MIN_REASON} ký tự. Người gửi thấy nội dung này.`} />
          </>
        )}
        {issue.state === 'CLOSED' && (isCompensated(issue) ? <Alert type="success" role="status">Sự việc này đã được bồi thường.</Alert> : <Compensation issue={issue} onDone={onDone} />)}
        {issue.state === 'REJECTED' && <p className="og-cx-text">Khiếu nại đã bị từ chối nên không được bồi thường.</p>}
      </div>
      {!closed && (
        <>
          <DecisionBar note="Quyết định sẽ đóng hồ sơ."><Button disabled={busy || !resolution || reason.trim().length < MIN_REASON} onClick={() => setConfirming(true)}>Lưu quyết định</Button></DecisionBar>
          <div className="og-cx-detail__body"><Handover caseId={issue.caseId} admins={admins} adminsError={adminsError} onDone={onDone} /></div>
        </>
      )}
      {confirming && resolution && (
        <ConfirmDialog
          isOpen
          title={titleOf(RESOLUTIONS, resolution) ?? ''}
          message={<><p>Khiếu nại #{issue.caseId} sẽ đóng lại và người gửi nhận được lý do.</p><p className="og-cx-text">Lý do: {reason.trim()}</p></>}
          confirmText="Xác nhận"
          cancelText="Quay lại"
          variant={resolution === 'REJECT_ISSUE' ? 'danger' : 'primary'}
          isLoading={busy}
          onConfirm={() => void decide()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </DetailPanel>
  );
}

export function AdminEscalatedCasesPage() {
  const [tab, setTab] = useState<'returns' | 'issues'>('returns');
  const [returns, setReturns] = useState<AdminEscalatedCasePage | null>(null);
  const [issues, setIssues] = useState<ReturnCaseDetail[] | null>(null);
  const [admins, setAdmins] = useState<AdminAssigneeOption[]>([]);
  const [adminsError, setAdminsError] = useState('');
  const [query, setQuery] = useState<{ page: number; ktvId?: number }>({ page: 0 });
  const [ktvInput, setKtvInput] = useState('');
  const [selectedReturn, setSelectedReturn] = useState<number | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [returnsError, setReturnsError] = useState('');
  const [issuesError, setIssuesError] = useState('');
  const [success, setSuccess] = useState('');
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    const [returnsResult, issuesResult] = await Promise.allSettled([
      returnCaseApi.getAdminEscalatedCases({ page: query.page, size: PAGE_SIZE, ktvId: query.ktvId }),
      returnCaseApi.getAdminSystemIssues(),
    ]);
    if (current !== sequence.current) return;
    if (returnsResult.status === 'fulfilled') setReturns(returnsResult.value);
    if (issuesResult.status === 'fulfilled') setIssues(issuesResult.value);
    setReturnsError(returnsResult.status === 'rejected' ? errorText(returnsResult.reason, 'Không thể tải hồ sơ trả hàng.') : '');
    setIssuesError(issuesResult.status === 'rejected' ? errorText(issuesResult.reason, 'Không thể tải khiếu nại hệ thống.') : '');
    setLoading(false);
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    returnCaseApi.getAdminAssignees().then(setAdmins).catch((err) => setAdminsError(errorText(err, 'Không tải được danh sách Admin.')));
  }, []);

  const done = async (message: string) => {
    setSuccess(message);
    await load();
  };

  const rows = returns?.content ?? [];
  const issueRows = issues ?? [];
  const openIssues = issueRows.filter((row) => !isClosedSystemIssue(row.state)).length;
  const currentReturn = rows.find((row) => row.caseId === selectedReturn) ?? rows[0];
  const currentIssue = issueRows.find((row) => row.caseId === selectedIssue) ?? issueRows[0];
  const isReturns = tab === 'returns';
  const error = isReturns ? returnsError : issuesError;
  const ktvText = ktvInput.trim();
  const ktvValid = ktvText === '' || /^[1-9]\d*$/.test(ktvText);

  return (
    <section className="og-cx-page" aria-label="Hồ sơ leo thang SLA">
      <PageHeader
        title="Hồ sơ leo thang SLA"
        description="Hồ sơ trả hàng Vòng 2 quá hạn 48 giờ của KTV và khiếu nại hệ thống cần Admin ra quyết định cuối cùng."
        actions={<Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>}
      />
      {success && <Alert type="success" role="status">{success}</Alert>}
      <div className="og-cx-tabs" role="group" aria-label="Loại hồ sơ">
        <button type="button" aria-pressed={isReturns} onClick={() => setTab('returns')}>Trả hàng quá hạn ({returns?.totalElements ?? '…'})</button>
        <button type="button" aria-pressed={!isReturns} onClick={() => setTab('issues')}>Khiếu nại hệ thống ({issues ? `${openIssues} đang mở` : '…'})</button>
      </div>
      {error && <Alert type="danger">{error}</Alert>}
      {isReturns && (
        <form
          className="og-cx-filters"
          onSubmit={(event) => {
            event.preventDefault();
            if (ktvValid) setQuery({ page: 0, ktvId: ktvText ? Number(ktvText) : undefined });
          }}
        >
          <input className="og-input" inputMode="numeric" aria-label="Mã KTV phụ trách" aria-invalid={!ktvValid} placeholder="Mã KTV phụ trách, ví dụ 38" value={ktvInput} onChange={(event) => setKtvInput(event.target.value)} />
          <Button type="submit" variant="outline" disabled={!ktvValid}>Lọc</Button>
          {query.ktvId && <Button variant="ghost" onClick={() => { setKtvInput(''); setQuery({ page: 0 }); }}>Xóa lọc</Button>}
        </form>
      )}
      {loading && (isReturns ? !returns : !issues) && <p className="og-cx-text" role="status">Đang tải hồ sơ…</p>}

      {isReturns && returns && (currentReturn ? (
        <QueueLayout
          queue={
            <QueuePanel
              label="Hồ sơ trả hàng quá hạn"
              title={`${returns.totalElements} hồ sơ`}
              footer={returns.totalPages > 1 && <Pagination total={returns.totalElements} page={query.page} totalPages={returns.totalPages} disabled={loading} onPage={(page) => setQuery({ ...query, page })} />}
            >
              <ul aria-busy={loading}>
                {rows.map((row) => (
                  <QueueItem
                    key={row.caseId}
                    title={`Hồ sơ #${row.caseId}`}
                    time={formatWaiting(row.escalatedAt) ?? undefined}
                    description={row.orderCode ?? (row.orderId ? `ORD-${row.orderId}` : undefined)}
                    extra={<>{row.assignedKtvId ? `KTV #${row.assignedKtvId}` : 'Chưa có KTV'}{Boolean(row.slaOverdueHours) && <span className="og-cx-overdue"> · Quá {row.slaOverdueHours?.toLocaleString('vi-VN')} giờ</span>}</>}
                    icon={<ConsoleIcons.Scale size={18} />}
                    selected={row.caseId === currentReturn.caseId}
                    onSelect={() => setSelectedReturn(row.caseId)}
                  />
                ))}
              </ul>
            </QueuePanel>
          }
          detail={<ReturnReview key={currentReturn.caseId} item={currentReturn} admins={admins} adminsError={adminsError} onDone={done} />}
        />
      ) : <EmptyState title="Không có hồ sơ quá hạn" description={query.ktvId ? `KTV #${query.ktvId} không có hồ sơ nào bị chuyển lên Admin.` : 'Hồ sơ KTV để quá 48 giờ sẽ tự chuyển đến đây.'} />)}

      {!isReturns && issues && (currentIssue ? (
        <QueueLayout
          queue={
            <QueuePanel label="Khiếu nại hệ thống" title={`${issueRows.length} khiếu nại`}>
              <ul aria-busy={loading}>
                {issueRows.map((row) => (
                  <QueueItem
                    key={row.caseId}
                    title={`Khiếu nại #${row.caseId}`}
                    time={formatWaiting(row.createdAt) ?? undefined}
                    description={(row.fullDescription ?? row.description)?.slice(0, 90)}
                    extra={SYSTEM_ISSUE_STATE_LABELS[row.state] ?? row.state}
                    icon={<ConsoleIcons.AlertTriangle size={18} />}
                    selected={row.caseId === currentIssue.caseId}
                    onSelect={() => setSelectedIssue(row.caseId)}
                  />
                ))}
              </ul>
            </QueuePanel>
          }
          detail={<IssueReview key={`${currentIssue.caseId}-${currentIssue.state}`} issue={currentIssue} admins={admins} adminsError={adminsError} onDone={done} />}
        />
      ) : <EmptyState title="Không có khiếu nại" description="Khiếu nại KTV chuyển cho bạn sẽ xuất hiện tại đây." />)}
    </section>
  );
}
