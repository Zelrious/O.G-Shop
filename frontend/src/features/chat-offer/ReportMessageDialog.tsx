import { useState } from 'react';
import { Alert } from '../../shared/components';
import { ConfirmDialog } from '../../shared/components/Dialog/ConfirmDialog';
import { BlockScopeOptions } from './BlockScopeOptions';
import { blockScopeLabels, chatApi, type BlockScope, type Conversation } from './chatApi';

const reasons = ['Lừa đảo hoặc dụ giao dịch ngoài O.G Shop', 'Quấy rối, xúc phạm hoặc đe dọa', 'Tin rác, quảng cáo', 'Nội dung phản cảm hoặc hàng cấm', 'Lý do khác'];

interface Props { conversation: Conversation; messageId: number; onReported: () => void; onClose: (notice?: string) => void; onBlocked: (notice: string) => void }

/** Bước 1: chọn lý do và mô tả. Bước 2 (sau khi đã gửi báo cáo): hỏi có muốn chặn người gửi không. */
export function ReportMessageDialog({ conversation, messageId, onReported, onClose, onBlocked }: Props) {
  const [reason, setReason] = useState(''), [detail, setDetail] = useState(''), [scope, setScope] = useState<BlockScope>('ALL');
  const [result, setResult] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const partner = conversation.role === 'SELLER' ? conversation.buyerId : conversation.sellerId;
  const attempt = async (action: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await action(); } catch (e: unknown) { setError(e instanceof Error ? e.message : fallback); } finally { setBusy(false); }
  };
  const report = () => attempt(async () => {
    const response = await chatApi.reportMessage(conversation.id, messageId, detail.trim() ? `${reason}: ${detail.trim()}` : reason);
    onReported();
    const message = response.message || 'Đã gửi báo cáo cho bộ phận kiểm duyệt.';
    if (conversation.blockedByMe) onClose(message); else setResult(message);
  }, 'Chưa gửi được báo cáo tin nhắn.');
  const block = () => attempt(async () => {
    await chatApi.block(partner, true, undefined, scope);
    onBlocked(`Đã áp dụng ${blockScopeLabels[scope].toLowerCase()} với ${conversation.partnerName}.`);
  }, 'Chưa cập nhật được quan hệ chặn.');

  if (result !== null) return <ConfirmDialog key="block" isOpen title={`Chặn ${conversation.partnerName}?`} isLoading={busy}
    message={<><p className="og-chat-report-result">{result}</p><p>Bạn có muốn chặn người này không?</p><BlockScopeOptions value={scope} disabled={busy} onChange={setScope} />{error && <Alert type="danger">{error}</Alert>}</>}
    confirmText="Chặn" cancelText="Không chặn" onConfirm={() => void block()} onCancel={() => onClose()} />;
  return <ConfirmDialog key="report" isOpen title="Báo cáo tin nhắn" isLoading={busy} confirmDisabled={!reason}
    message={<>
      <div className="og-block-scope-options" role="radiogroup" aria-label="Lý do báo cáo">
        {reasons.map(item => <label key={item} className={'og-block-scope-option' + (reason === item ? ' og-block-scope-option--active' : '')}>
          <input type="radio" name="report-reason" value={item} checked={reason === item} disabled={busy} onChange={() => setReason(item)} /><span>{item}</span>
        </label>)}
      </div>
      <label className="og-block-reason-label">Mô tả thêm (không bắt buộc)<textarea className="og-input" rows={3} maxLength={400} value={detail} disabled={busy} onChange={e => setDetail(e.target.value)} /></label>
      {error && <Alert type="danger">{error}</Alert>}
    </>}
    confirmText="Gửi báo cáo" cancelText="Hủy" onConfirm={() => void report()} onCancel={() => onClose()} />;
}
