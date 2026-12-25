import React, { useEffect, useState } from 'react';
import { Button } from '../../shared/components/Button/Button';
import { ConfirmDialog } from '../../shared/components/Dialog/ConfirmDialog';
import { Modal } from '../../shared/components/Dialog/Modal';
import { Icon } from '../../shared/components/Icon/Icon';
import { Select } from '../../shared/components/Select/Select';
import { EvidencePicker } from './EvidencePicker';
import { ordersApi } from '../orders/ordersApi';
import { PrivateEvidenceLink } from './PrivateEvidenceMedia';
import { returnCaseApi, type ReturnEvidenceItemInput, ReturnCaseDetail, ReturnReasonCode } from './returnCaseApi';

interface Uc83BuyerOrderPanelProps {
  orderId: number;
  orderStatus: string;
  onUpdated: () => void;
  receivedAt?: string | null;
  inspectionVideoOption?: 'VIDEO_RECORDED' | 'SKIPPED_AFTER_WARNING' | null;
  returnAllowed?: boolean | null;
}

const VIDEO_OPTION_LABELS: Record<'VIDEO_RECORDED' | 'SKIPPED_AFTER_WARNING', string> = {
  VIDEO_RECORDED: 'có quay video mở kiện',
  SKIPPED_AFTER_WARNING: 'không quay video',
};

const CASE_STATE_LABELS: Record<string, string> = {
  OPEN: 'Chờ người bán trả lời',
  REVIEWING: 'Kỹ thuật viên đang xem xét',
  RETURN_APPROVED: 'Được trả hàng, gửi trong 3 ngày',
  RETURNING: 'Đang gửi về người bán',
  POST_RETURN: 'Người bán đang kiểm tra hàng trả',
  CLOSED: 'Đã xong',
  REJECTED: 'Không được chấp nhận',
};

export const Uc83BuyerOrderPanel: React.FC<Uc83BuyerOrderPanelProps> = ({
  orderId,
  orderStatus,
  onUpdated,
  receivedAt,
  inspectionVideoOption,
  returnAllowed,
}) => {
  const [videoOption, setVideoOption] = useState<'VIDEO_RECORDED' | 'SKIPPED_AFTER_WARNING'>(
    inspectionVideoOption || 'VIDEO_RECORDED',
  );
  const [recordedChoice, setRecordedChoice] = useState<'VIDEO_RECORDED' | 'SKIPPED_AFTER_WARNING' | null>(
    inspectionVideoOption || null,
  );
  const [askComplete, setAskComplete] = useState(false);
  const [askWithdraw, setAskWithdraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [returnCase, setReturnCase] = useState<ReturnCaseDetail | null>(null);
  const [method, setMethod] = useState('CARRIER');
  const [carrier, setCarrier] = useState('GHN');
  const [tracking, setTracking] = useState('');
  const [shipmentKey, setShipmentKey] = useState(() => crypto.randomUUID());
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createReasonCode, setCreateReasonCode] = useState<ReturnReasonCode>('NOT_AS_DESCRIBED');
  const [createDetail, setCreateDetail] = useState('');
  const [createEvidence, setCreateEvidence] = useState<ReturnEvidenceItemInput | null>(null);
  const [showSupplementForm, setShowSupplementForm] = useState(false);
  const [supplementNote, setSupplementNote] = useState('');
  const [supplement, setSupplement] = useState<ReturnEvidenceItemInput | null>(null);

  useEffect(() => {
    let active = true;
    if (orderStatus === 'DELIVERED') {
      returnCaseApi
        .getActiveReturnCase(orderId)
        .then((data) => {
          if (active) setReturnCase(data);
        })
        .catch(() => {
          // Silent fallback for LEGACY_V14 orders or mocked unit tests
        });
    } else if (['DISPUTED', 'REFUNDED', 'COMPLETED'].includes(orderStatus) && typeof returnCaseApi.getLatestReturnCase === 'function') {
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

  useEffect(() => {
    if (inspectionVideoOption) {
      setVideoOption(inspectionVideoOption);
      setRecordedChoice(inspectionVideoOption);
    }
  }, [inspectionVideoOption]);

  if (orderStatus !== 'DELIVERED' && !returnCase) {
    return null;
  }

  const handleConfirmReceived = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await ordersApi.confirmReceived(orderId, videoOption);
      setRecordedChoice(videoOption);
      setFeedback({ type: 'success', text: res.message || 'Đã ghi nhận xác nhận nhận hàng (vẫn giữ quyền kiểm tra 3 ngày).' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể xác nhận nhận hàng.' });
    } finally {
      setBusy(false);
    }
  };

  const handleEarlyComplete = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await ordersApi.earlyCompleteOrder(orderId, true);
      setFeedback({ type: 'success', text: res.message || 'Đơn đã hoàn tất, tiền chuyển cho người bán.' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể hoàn tất đơn.' });
    } finally {
      setBusy(false);
      setAskComplete(false);
    }
  };

  const handleUploadEvidenceFile = async (
    file: File | undefined,
    setter: (item: ReturnEvidenceItemInput) => void,
  ) => {
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const isVideo = file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);
      const dto = await returnCaseApi.uploadEvidence(file, isVideo ? 'VIDEO' : 'IMAGE');
      setter(dto);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể tải tệp bằng chứng lên.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateReturnRequest = async () => {
    if (!createEvidence) {
      setFeedback({ type: 'error', text: 'Vui lòng tải lên ảnh/video bằng chứng mở hộp.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const created = await returnCaseApi.createReturnRequest(orderId, {
        reasonCode: createReasonCode,
        detail: createDetail.trim() || undefined,
        evidenceList: [createEvidence],
      });
      setReturnCase(created);
      setShowCreateForm(false);
      setCreateDetail('');
      setCreateEvidence(null);
      setFeedback({ type: 'success', text: `Đã gửi yêu cầu trả hàng, hồ sơ #${created.caseId}.` });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể gửi yêu cầu trả hàng.' });
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await returnCaseApi.withdrawReturnRequest(orderId);
      setReturnCase(updated);
      setFeedback({ type: 'success', text: 'Đã rút yêu cầu trả hàng thành công.' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể rút yêu cầu trả hàng.' });
    } finally {
      setBusy(false);
      setAskWithdraw(false);
    }
  };

  const handleSupplementSubmit = async () => {
    if (!supplement) {
      setFeedback({ type: 'error', text: 'Vui lòng tải lên ảnh/video bằng chứng bổ sung.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await returnCaseApi.supplementBuyerEvidenceRound1(orderId, {
        note: supplementNote.trim() || undefined,
        evidenceList: [supplement],
      });
      setReturnCase(updated);
      setShowSupplementForm(false);
      setSupplementNote('');
      setSupplement(null);
      setFeedback({ type: 'success', text: 'Đã gửi thêm bằng chứng.' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể gửi bằng chứng bổ sung.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDirectHandover = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await returnCaseApi.confirmDirectHandover(orderId);
      setReturnCase(updated);
      setFeedback({ type: 'success', text: 'Đã xác nhận bàn giao hàng trả trực tiếp.' });
      onUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Không thể xác nhận bàn giao.' });
    } finally {
      setBusy(false);
    }
  };

  const delivered = orderStatus === 'DELIVERED';

  return (
    <section data-testid="uc83-buyer-order-panel" className="og-panel og-return">
      <h2 className="og-title-s">{delivered ? 'Kiểm tra hàng' : 'Trả hàng'}</h2>
      {feedback && <div className={`og-notice og-notice--${feedback.type === 'success' ? 'success' : 'danger'}`} role="status"><Icon name={feedback.type === 'success' ? 'check' : 'alert'} size={18} /><p>{feedback.text}</p></div>}

      {delivered && <>
        <ul data-testid="uc28-inspection-guide">
          <li>Quay một video liền mạch, thấy rõ mã vận đơn và kiện còn nguyên trước khi mở.</li>
          <li>Giữ video trên máy của bạn. O.G Shop không tự tải video lên hệ thống.</li>
          <li>Hàng lỗi hoặc khác mô tả thì gửi yêu cầu trả hàng trong 3 ngày.</li>
        </ul>
        {returnAllowed === false && (
          <div className="og-notice og-notice--warning" data-testid="uc28-non-returnable-note"><Icon name="info" size={18} /><p>Món này người bán không nhận trả. Nếu lỗi do hệ thống hoặc thanh toán, gửi khiếu nại hệ thống.</p></div>
        )}
        {(receivedAt || recordedChoice) ? (
          <div className="og-notice og-notice--success" data-testid="uc28-recorded-status"><Icon name="check" size={18} /><p>Đã ghi nhận nhận hàng cho đơn #{orderId}{recordedChoice && `, ${VIDEO_OPTION_LABELS[recordedChoice]}`}.</p></div>
        ) : null}
        <div className="og-return__choices" role="radiogroup" aria-label="Video mở kiện">
          <label className="og-choice">
            <input type="radio" name={`inspection-video-${orderId}`} value="VIDEO_RECORDED" checked={videoOption === 'VIDEO_RECORDED'} onChange={() => setVideoOption('VIDEO_RECORDED')} />
            <span><strong>Tôi đã quay video mở kiện</strong>Nên có khi cần trả hàng</span>
          </label>
          <label className="og-choice">
            <input type="radio" name={`inspection-video-${orderId}`} value="SKIPPED_AFTER_WARNING" checked={videoOption === 'SKIPPED_AFTER_WARNING'} onChange={() => setVideoOption('SKIPPED_AFTER_WARNING')} />
            <span><strong>Tôi không quay video</strong>Khó chứng minh khi có tranh chấp</span>
          </label>
        </div>
        {videoOption === 'SKIPPED_AFTER_WARNING' && (
          <div className="og-notice og-notice--warning" role="note" data-testid="uc28-skip-warning"><Icon name="alert" size={18} /><p>Thiếu video mở kiện, yêu cầu trả hàng vì thiếu món hoặc hư hỏng có thể bị từ chối.</p></div>
        )}
        <div className="og-flow__actions">
          <Button type="button" disabled={busy} onClick={() => setAskComplete(true)}>Đã nhận và ưng ý</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={handleConfirmReceived}>Đã nhận, còn kiểm tra</Button>
          {!returnCase && returnAllowed !== false && <Button type="button" variant="outline" disabled={busy} onClick={() => setShowCreateForm(true)}>Yêu cầu trả hàng</Button>}
        </div>
      </>}

      {returnCase && (
        <div data-testid="uc83-buyer-active-case" className="og-return">
          <div className="og-notice"><Icon name="refresh" size={18} /><p><strong>Hồ sơ trả hàng #{returnCase.caseId}:</strong> {CASE_STATE_LABELS[returnCase.state] || 'Đang xử lý'}</p></div>
          {returnCase.pendingEvidenceRequest && <div className="og-notice og-notice--warning"><Icon name="alert" size={18} /><p>Kỹ thuật viên cần thêm bằng chứng: {returnCase.pendingEvidenceRequest.reason}</p></div>}

          {(returnCase.state === 'OPEN' || returnCase.state === 'REVIEWING') && (
            <div className="og-flow__actions">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setShowSupplementForm(true)}>Thêm bằng chứng</Button>
              <Button type="button" variant="danger-outline" disabled={busy} onClick={() => setAskWithdraw(true)}>Rút yêu cầu</Button>
            </div>
          )}

          {returnCase.state === 'RETURN_APPROVED' && (
            <form className="og-form" onChange={() => setShipmentKey(crypto.randomUUID())} onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setFeedback(null);
              try {
                setReturnCase(await returnCaseApi.submitShipment(returnCase.caseId, method,
                  method === 'CARRIER' ? carrier.trim() : null, method === 'CARRIER' ? tracking.trim() : null, shipmentKey));
                setFeedback({ type: 'success', text: 'Đã đăng ký gửi hàng trả.' });
                onUpdated();
              } catch (err) {
                setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Chưa đăng ký được vận đơn.' });
              } finally {
                setBusy(false);
              }
            }}>
              <div className="og-form__row">
                <Select label="Phương thức trả hàng" value={method} onChange={(value) => { setMethod(value); setShipmentKey(crypto.randomUUID()); }} options={[{ value: 'CARRIER', label: 'Qua đơn vị vận chuyển' }, { value: 'SELF_DELIVERY', label: 'Tôi tự mang tới' }, { value: 'SELF_PICKUP', label: 'Người bán tới lấy' }]} />
                {method === 'CARRIER' && <>
                  <label>Đơn vị vận chuyển<input className="og-input" required value={carrier} onChange={(e) => setCarrier(e.target.value)} /></label>
                  <label>Mã vận đơn<input className="og-input" required value={tracking} onChange={(e) => setTracking(e.target.value)} /></label>
                </>}
              </div>
              <div className="og-flow__actions"><Button type="submit" isLoading={busy}>Đăng ký gửi hàng trả</Button></div>
            </form>
          )}

          {returnCase.state === 'RETURNING' && returnCase.returnShipment?.deliveryMethod !== 'CARRIER' && (
            <div className="og-flow__actions"><Button type="button" isLoading={busy} onClick={handleDirectHandover}>Đã giao tận tay người bán</Button></div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={askComplete}
        title="Bạn ưng món này?"
        message="Tiền đang giữ sẽ chuyển cho người bán ngay. Sau đó đơn không trả lại được."
        confirmText="Đã nhận và ưng ý"
        cancelText="Kiểm tra thêm"
        isLoading={busy}
        onConfirm={() => void handleEarlyComplete()}
        onCancel={() => setAskComplete(false)}
      />
      <ConfirmDialog
        isOpen={askWithdraw}
        title="Rút yêu cầu trả hàng?"
        message="Hồ sơ trả hàng đóng lại và đơn tiếp tục như bình thường."
        confirmText="Rút yêu cầu"
        cancelText="Giữ lại"
        variant="danger"
        isLoading={busy}
        onConfirm={() => void handleWithdraw()}
        onCancel={() => setAskWithdraw(false)}
      />

      {showCreateForm && (
        <Modal title="Yêu cầu trả hàng" busy={busy} onClose={() => setShowCreateForm(false)} footer={<><Button type="button" variant="ghost" disabled={busy} onClick={() => setShowCreateForm(false)}>Hủy</Button><Button type="button" isLoading={busy} disabled={!createEvidence} onClick={handleCreateReturnRequest}>Gửi yêu cầu trả hàng</Button></>}>
          <div className="og-form">
            {feedback && <div className={`og-notice og-notice--${feedback.type === 'success' ? 'success' : 'danger'}`} role="status"><Icon name={feedback.type === 'success' ? 'check' : 'alert'} size={18} /><p>{feedback.text}</p></div>}
            <Select label="Lý do" value={createReasonCode} onChange={(value) => setCreateReasonCode(value as ReturnReasonCode)} options={[{ value: 'NOT_AS_DESCRIBED', label: 'Hàng không đúng mô tả' }, { value: 'DAMAGED_OR_DEFECTIVE', label: 'Hàng bị lỗi, hư hỏng' }, { value: 'CHANGE_MIND', label: 'Đổi ý, hàng còn nguyên' }]} />
            <label>Kể rõ tình trạng món đồ<textarea className="og-input" rows={4} placeholder="Lỗi gì, khác mô tả ở đâu?" value={createDetail} onChange={(e) => setCreateDetail(e.target.value)} /></label>
            <div className="og-field">
              <span>Ảnh hoặc video mở kiện</span>
              <div className="og-evidence">
                <EvidencePicker label="Chọn tệp" busy={busy} onFiles={(files) => void handleUploadEvidenceFile(files[0], setCreateEvidence)} />
                {createEvidence?.objectKey && <PrivateEvidenceLink objectKey={createEvidence.objectKey} label="Xem trước bằng chứng" />}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {showSupplementForm && (
        <Modal title="Thêm bằng chứng" busy={busy} onClose={() => setShowSupplementForm(false)} footer={<><Button type="button" variant="ghost" disabled={busy} onClick={() => setShowSupplementForm(false)}>Hủy</Button><Button type="button" isLoading={busy} disabled={!supplement} onClick={handleSupplementSubmit}>Gửi bằng chứng</Button></>}>
          <div className="og-form">
            {feedback && <div className={`og-notice og-notice--${feedback.type === 'success' ? 'success' : 'danger'}`} role="status"><Icon name={feedback.type === 'success' ? 'check' : 'alert'} size={18} /><p>{feedback.text}</p></div>}
            <div className="og-evidence">
              <EvidencePicker label="Chọn tệp" busy={busy} onFiles={(files) => void handleUploadEvidenceFile(files[0], setSupplement)} />
              {supplement?.objectKey && <PrivateEvidenceLink objectKey={supplement.objectKey} label="Xem trước bằng chứng" />}
            </div>
            <label>Ghi chú<input className="og-input" type="text" value={supplementNote} onChange={(e) => setSupplementNote(e.target.value)} /></label>
          </div>
        </Modal>
      )}
    </section>
  );
};
