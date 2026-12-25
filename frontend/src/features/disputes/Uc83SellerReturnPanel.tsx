import React, { useEffect, useState } from 'react';
import { Button } from '../../shared/components/Button/Button';
import { ConfirmDialog } from '../../shared/components/Dialog/ConfirmDialog';
import { Modal } from '../../shared/components/Dialog/Modal';
import { Icon } from '../../shared/components/Icon/Icon';
import { EvidencePicker } from './EvidencePicker';
import { PrivateEvidenceLink } from './PrivateEvidenceMedia';
import { returnCaseApi, type ReturnEvidenceItemInput, ReturnCaseDetail } from './returnCaseApi';

const CASE_STATE_LABELS: Record<string, string> = {
  OPEN: 'Người mua muốn trả hàng, bạn trả lời trước nhé',
  REVIEWING: 'Kỹ thuật viên đang xem xét',
  RETURN_APPROVED: 'Chờ người mua gửi hàng trả',
  RETURNING: 'Hàng trả đang về với bạn',
  POST_RETURN: 'Kiểm tra hàng trả trong 2 ngày',
  CLOSED: 'Đã xong',
  REJECTED: 'Yêu cầu không được chấp nhận',
};

interface Uc83SellerReturnPanelProps {
  orderId: number;
  orderStatus: string;
  onUpdated: () => void;
}

export const Uc83SellerReturnPanel: React.FC<Uc83SellerReturnPanelProps> = ({
  orderId,
  orderStatus,
  onUpdated,
}) => {
  const [returnCase, setReturnCase] = useState<ReturnCaseDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [ask, setAsk] = useState<'approve' | 'decline' | 'refund' | null>(null);
  const [showExemptForm, setShowExemptForm] = useState(false);
  const [exemptReason, setExemptReason] = useState('');
  const [exemptEvidence, setExemptEvidence] = useState<ReturnEvidenceItemInput | null>(null);

  useEffect(() => {
    let active = true;
    if (['DELIVERED', 'DISPUTED'].includes(orderStatus)) {
      returnCaseApi
        .getActiveReturnCase(orderId)
        .then((data) => {
          if (active) setReturnCase(data);
        })
        .catch(() => {
          // Silent fallback when order has no UC83 return case
        });
    } else if (['REFUNDED', 'COMPLETED'].includes(orderStatus) && typeof returnCaseApi.getLatestReturnCase === 'function') {
      returnCaseApi
        .getLatestReturnCase(orderId)
        .then((data) => {
          if (active) setReturnCase(data);
        })
        .catch(() => {
          if (active) setReturnCase(null);
        });
    } else {
      setReturnCase(null);
    }
    return () => {
      active = false;
    };
  }, [orderId, orderStatus]);

  if (!returnCase) {
    return null;
  }

  const handleRound1 = async (outcome: 'APPROVE_RETURN' | 'SELLER_DECLINED') => {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await returnCaseApi.sellerRespondRound1(orderId, outcome);
      setReturnCase(updated);
      setFeedback({
        type: 'success',
        text: outcome === 'APPROVE_RETURN'
          ? 'Bạn đã đồng ý cho trả hàng.'
          : 'Đã chuyển cho kỹ thuật viên xem xét.',
      });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể gửi câu trả lời.' });
    } finally {
      setBusy(false);
      setAsk(null);
    }
  };

  const handleAgreeRefund = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await returnCaseApi.sellerAgreeRefundRound2(orderId);
      setReturnCase(updated);
      setFeedback({ type: 'success', text: 'Bạn đã đồng ý hoàn tiền cho người mua.' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể xác nhận hoàn tiền.' });
    } finally {
      setBusy(false);
      setAsk(null);
    }
  };

  const handleUploadExemptionFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const isVideo = file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);
      const dto = await returnCaseApi.uploadEvidence(file, isVideo ? 'VIDEO' : 'IMAGE');
      setExemptEvidence(dto);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể tải tệp bằng chứng lên.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitExemption = async () => {
    if (exemptReason.trim().length < 10 || !exemptEvidence) {
      setFeedback({ type: 'error', text: 'Cần nhập lý do tối thiểu 10 ký tự và ít nhất 1 ảnh/video bằng chứng.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await returnCaseApi.sellerSubmitDamageExemption(orderId, exemptReason.trim(), [exemptEvidence], returnCase.pendingEvidenceRequest?.requestId);
      setReturnCase(updated);
      setShowExemptForm(false);
      setExemptReason('');
      setExemptEvidence(null);
      setFeedback({ type: 'success', text: 'Đã gửi bằng chứng cho kỹ thuật viên.' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể gửi đề nghị miễn hoàn.' });
    } finally {
      setBusy(false);
    }
  };

  const sentDamage = Boolean(returnCase.currentRound?.validDamageRequestAt);
  const needsEvidence = Boolean(returnCase.pendingEvidenceRequest);

  return (
    <section data-testid="uc83-seller-return-panel" className="og-panel og-return">
      <div className="og-panel__head"><h2 className="og-title-s">Trả hàng</h2><span>Hồ sơ #{returnCase.caseId}</span></div>
      <div className="og-notice"><Icon name="refresh" size={18} /><p>{CASE_STATE_LABELS[returnCase.state] || 'Đang xử lý'}</p></div>
      {returnCase.pendingEvidenceRequest && <div className="og-notice og-notice--warning"><Icon name="alert" size={18} /><p>Kỹ thuật viên cần thêm bằng chứng: {returnCase.pendingEvidenceRequest.reason}</p></div>}
      {feedback && <div className={`og-notice og-notice--${feedback.type === 'success' ? 'success' : 'danger'}`} role="status"><Icon name={feedback.type === 'success' ? 'check' : 'alert'} size={18} /><p>{feedback.text}</p></div>}

      {returnCase.state === 'OPEN' && (
        <div className="og-flow__actions">
          <Button type="button" disabled={busy} onClick={() => setAsk('approve')}>Đồng ý cho trả hàng</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setAsk('decline')}>Không đồng ý</Button>
        </div>
      )}

      {returnCase.state === 'POST_RETURN' && (
        <div className="og-flow__actions">
          <Button type="button" disabled={busy || sentDamage} onClick={() => setAsk('refund')}>Hàng đúng, đồng ý hoàn tiền</Button>
          <Button type="button" variant="outline" disabled={busy || (sentDamage && !needsEvidence)} onClick={() => setShowExemptForm(true)}>{needsEvidence ? 'Gửi thêm bằng chứng' : 'Hàng hỏng hoặc bị tráo'}</Button>
        </div>
      )}

      <ConfirmDialog
        isOpen={ask !== null}
        title={ask === 'refund' ? 'Hoàn tiền cho người mua?' : ask === 'approve' ? 'Đồng ý cho trả hàng?' : 'Không đồng ý trả hàng?'}
        message={ask === 'refund' ? 'Bạn đã kiểm tra hàng trả và nhận lại món. Tiền đang giữ được hoàn cho người mua, không hoàn tác được.' : ask === 'approve' ? 'Người mua có 3 ngày để gửi hàng về. Bạn kiểm tra rồi mới hoàn tiền.' : 'Kỹ thuật viên sẽ xem bằng chứng của hai bên và quyết định.'}
        confirmText={ask === 'refund' ? 'Đồng ý hoàn tiền' : ask === 'approve' ? 'Đồng ý' : 'Chuyển kỹ thuật viên'}
        cancelText="Quay lại"
        isLoading={busy}
        onConfirm={() => void (ask === 'refund' ? handleAgreeRefund() : handleRound1(ask === 'approve' ? 'APPROVE_RETURN' : 'SELLER_DECLINED'))}
        onCancel={() => setAsk(null)}
      />

      {showExemptForm && (
        <Modal title={needsEvidence ? 'Gửi thêm bằng chứng' : 'Hàng trả có vấn đề'} busy={busy} onClose={() => setShowExemptForm(false)} footer={<><Button type="button" variant="ghost" disabled={busy} onClick={() => setShowExemptForm(false)}>Hủy</Button><Button type="button" isLoading={busy} onClick={handleSubmitExemption}>Gửi kỹ thuật viên</Button></>}>
          <div className="og-form">
            {feedback && <div className={`og-notice og-notice--${feedback.type === 'success' ? 'success' : 'danger'}`} role="status"><Icon name={feedback.type === 'success' ? 'check' : 'alert'} size={18} /><p>{feedback.text}</p></div>}
            <label>Món đồ hỏng hoặc khác ở đâu?<textarea className="og-input" rows={4} placeholder="Ít nhất 10 ký tự" value={exemptReason} onChange={(e) => setExemptReason(e.target.value)} /></label>
            <div className="og-field">
              <span>Ảnh hoặc video</span>
              <div className="og-evidence">
                <EvidencePicker label="Chọn tệp" busy={busy} onFiles={(files) => void handleUploadExemptionFile(files[0])} />
                {exemptEvidence?.objectKey && <PrivateEvidenceLink objectKey={exemptEvidence.objectKey} label="Xem trước bằng chứng" />}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
};
