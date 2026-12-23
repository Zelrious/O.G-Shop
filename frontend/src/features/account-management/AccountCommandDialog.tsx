import { useRef, useState } from 'react';
import { Alert, Button, Modal, OptionCards, ReasonField, Select } from '../../shared/components';
import { accountApi, actionLabels, scopeLabels, type AccountAction, type AccountCommand, type AccountDetail, type AccountScope } from './accountApi';

const ACTION_NOTES: Record<AccountAction, string> = {
  RESTRICT: 'Chỉ chặn một phạm vi (đăng tin, mua hàng, nhắn tin…). Các phần khác vẫn dùng bình thường.',
  LOCK: 'Chặn mọi hoạt động mới. Vẫn đăng nhập để hoàn tất đơn hàng và khiếu nại cũ.',
  DEACTIVATE: 'Ngừng toàn bộ hoạt động mới, giữ nguyên dữ liệu và lịch sử giao dịch.',
  ACTIVATE: 'Khôi phục hoạt động bình thường. Hạn chế riêng vẫn giữ đến khi được gỡ hoặc hết hạn.',
  LIFT: 'Bỏ một hạn chế riêng đang áp dụng.',
  COMPENSATE: 'Bù hạn phản hồi hồ sơ đúng bằng thời gian hệ thống gián đoạn. Không đổi thời hạn hạn chế.',
};
interface Props { detail: AccountDetail; initialAction: AccountAction; onClose: () => void; onDone: (message: string) => void }
export function AccountCommandDialog({ detail, initialAction, onClose, onDone }: Props) {
  const [action, setAction] = useState(initialAction);
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState<AccountScope>(detail.allowedScopes[0]);
  const [weeks, setWeeks] = useState(detail.allowedWeeks.includes(2) ? 2 : detail.allowedWeeks[0]);
  const activeRestrictions = detail.restrictions.filter(r => !r.closedAt && (!r.expiresAt || Date.parse(r.expiresAt) > Date.parse(detail.serverTime)));
  const [restrictionId, setRestrictionId] = useState(activeRestrictions[0]?.id ?? '');
  const [temporary, setTemporary] = useState(true);
  const [caseId, setCaseId] = useState(detail.cases.find(c => c.canCompensate)?.caseId ?? 0);
  const [outageIndex, setOutageIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const command = useRef<{ signature: string; key: string } | null>(null);
  const submit = async () => {
    if (inFlight.current || !reason.trim()) return;
    const data: Omit<AccountCommand, 'commandKey'> = { action, reason: reason.trim(), expectedVersion: detail.user.version };
    if (action === 'RESTRICT') { data.scope = scope; data.durationWeeks = weeks; }
    if (action === 'LIFT') data.restrictionId = restrictionId;
    // The expiry chosen for a lock remains stable across an uncertain retry and is based on serverTime.
    const signature = JSON.stringify({ ...data, expiresAt: action === 'LOCK' ? { temporary, weeks } : undefined });
    if (action === 'LOCK' && temporary) {
      const stored = retryPayload.current;
      if (stored?.signature === signature && stored.data.expiresAt) {
        data.expiresAt = stored.data.expiresAt;
      } else {
        const baseTime = Date.parse(detail.serverTime) || Date.now();
        data.expiresAt = new Date(baseTime + weeks * 7 * 86400000).toISOString();
      }
    }
    if (action === 'COMPENSATE') {
      const outage = detail.outages[outageIndex];
      if (!outage) return;
      data.targetCaseId = caseId; data.systemCaseId = outage.systemCaseId; data.affectedFrom = outage.affectedFrom; data.affectedUntil = outage.affectedUntil;
    }
    if (command.current?.signature !== signature) command.current = { signature, key: crypto.randomUUID() };
    const stored = retryPayload.current;
    if (stored?.signature === signature) Object.assign(data, stored.data);
    else retryPayload.current = { signature, data };
    inFlight.current = true; setBusy(true); setError(null);
    try { const result = await accountApi.command(detail.user.userId, { ...data, commandKey: command.current.key }); onDone(result.message); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : 'Chưa ghi nhận được quyết định. Thử lại với cùng mã.'); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const retryPayload = useRef<{ signature: string; data: Omit<AccountCommand, 'commandKey'> } | null>(null);

  const options = detail.allowedActions.map((value) => ({ value, title: actionLabels[value], description: ACTION_NOTES[value] }));

  return (
    <Modal
      title={`Biện pháp cho ${detail.user.fullName} #${detail.user.userId}`}
      closeLabel="Đóng quyết định"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" form="account-command" disabled={busy || !reason.trim()}>{busy ? 'Đang ghi nhận...' : 'Xác nhận quyết định'}</Button>
        </>
      }
    >
      <form id="account-command" className="og-cx-stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <OptionCards legend="Biện pháp" options={options} value={action} onChange={setAction} disabled={busy} />
        {action === 'RESTRICT' && <Select label="Phạm vi hạn chế" value={scope} onChange={(value) => setScope(value as AccountScope)} options={detail.allowedScopes.map((value) => ({ value, label: scopeLabels[value] }))} disabled={busy} />}
        {action === 'LIFT' && <Select label="Hạn chế cần gỡ" value={restrictionId} onChange={setRestrictionId} options={activeRestrictions.map((item) => ({ value: item.id, label: scopeLabels[item.scope] || item.scope, description: item.reason }))} disabled={busy} />}
        {action === 'LOCK' && <label className="og-cx-check"><input type="checkbox" checked={temporary} onChange={(event) => setTemporary(event.target.checked)} disabled={busy} />Khóa tạm thời</label>}
        {(action === 'RESTRICT' || (action === 'LOCK' && temporary)) && <Select label="Thời hạn" value={String(weeks)} onChange={(value) => setWeeks(Number(value))} options={detail.allowedWeeks.map((value) => ({ value: String(value), label: `${value} tuần` }))} disabled={busy} />}
        {action === 'COMPENSATE' && (
          <>
            <Select label="Hồ sơ đơn cũ cần bù hạn" value={String(caseId)} onChange={(value) => setCaseId(Number(value))} options={detail.cases.filter((item) => item.canCompensate).map((item) => ({ value: String(item.caseId), label: `Hồ sơ #${item.caseId} · Đơn #${item.orderId}` }))} disabled={busy} />
            <Select label="Khoảng gián đoạn đã được xác nhận" value={String(outageIndex)} onChange={(value) => setOutageIndex(Number(value))} options={detail.outages.map((item, index) => ({ value: String(index), label: `Lỗi #${item.systemCaseId} · ${new Date(item.affectedFrom).toLocaleString('vi-VN')} → ${new Date(item.affectedUntil).toLocaleString('vi-VN')}` }))} disabled={busy} />
          </>
        )}
        <ReasonField id="account-command-reason" label="Lý do quyết định" maxLength={500} value={reason} onChange={setReason} disabled={busy} placeholder="Nêu căn cứ, phần đã kiểm tra và lý do áp dụng..." hint="Bắt buộc. Người dùng thấy lý do này." />
        <Alert type="info" role="note">Biện pháp không tự hủy đơn, hoàn tiền hoặc trừ điểm uy tín. Tài khoản bị hạn chế hoặc khóa vẫn đăng nhập và xử lý nghĩa vụ cũ được.</Alert>
        {error && <Alert type="danger"><strong>{error}</strong><br />Chưa xác nhận hoàn tất. Nếu dữ liệu đã thay đổi, đóng hộp này và làm mới hồ sơ.</Alert>}
      </form>
    </Modal>
  );
}
