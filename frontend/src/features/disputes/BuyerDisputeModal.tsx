import React, { useState } from 'react';
import { Button } from '../../shared/components/Button/Button';
import { Modal } from '../../shared/components/Dialog/Modal';
import { Icon } from '../../shared/components/Icon/Icon';
import { Select } from '../../shared/components/Select/Select';
import { EvidencePicker } from './EvidencePicker';
import { disputeApi } from './disputeApi';
import { PrivateEvidenceImage } from './PrivateEvidenceMedia';
import { returnCaseApi } from './returnCaseApi';

const REASONS = ['Hàng không đúng mô tả', 'Hàng bị hỏng/vỡ trong quá trình vận chuyển', 'Hàng giả / hàng nhái', 'Thiếu phụ kiện hoặc thiếu sản phẩm', 'Khác'];

interface BuyerDisputeModalProps {
  isOpen: boolean;
  orderId: number;
  productTitle: string;
  onClose: () => void;
  onSuccess: () => void;
}

export const BuyerDisputeModal: React.FC<BuyerDisputeModalProps> = ({
  isOpen,
  orderId,
  productTitle,
  onClose,
  onSuccess,
}) => {
  const [reason, setReason] = useState(REASONS[0]);
  const [description, setDescription] = useState('');
  const [videoUnboxingUrl, setVideoUnboxingUrl] = useState('');
  const [evidenceInput, setEvidenceInput] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleUploadFiles = async (files: File[], target: 'VIDEO' | 'IMAGE') => {
    setError(null);
    setUploadingMedia(true);
    try {
      for (const file of files) {
        const dto = await returnCaseApi.uploadEvidence(file, target);
        const key = dto.objectKey || '';
        if (target === 'VIDEO') {
          setVideoUnboxingUrl(key);
        } else {
          setEvidenceInput((prev) => (prev.trim() ? `${prev.trim()}\n${key}` : key));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải tệp bằng chứng lên.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Vui lòng chọn lý do khiếu nại.');
      return;
    }

    const buyerEvidenceUrls = evidenceInput
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    setError(null);
    setSubmitting(true);
    try {
      await disputeApi.createBuyerDispute(orderId, {
        reason,
        description: description.trim(),
        videoUnboxingUrl: videoUnboxingUrl.trim() || undefined,
        buyerEvidenceUrls: buyerEvidenceUrls.length > 0 ? buyerEvidenceUrls : undefined,
      });
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi yêu cầu khiếu nại.');
    } finally {
      setSubmitting(false);
    }
  };

  const photos = evidenceInput.split('\n').map((s) => s.trim()).filter(Boolean);

  return (
    <Modal
      title="Yêu cầu trả hàng"
      busy={submitting}
      onClose={onClose}
      footer={<><Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>Hủy</Button><Button type="submit" form="buyer-dispute" isLoading={submitting} disabled={uploadingMedia}>Gửi yêu cầu</Button></>}
    >
      <form id="buyer-dispute" className="og-form" onSubmit={handleSubmit}>
        <p>Đơn #{orderId}, {productTitle}</p>
        {error && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{error}</p></div>}
        <Select label="Lý do" value={reason} options={REASONS.map((value) => ({ value, label: value }))} onChange={setReason} />
        <label>Kể rõ tình trạng món đồ<textarea className="og-input" rows={4} required placeholder="Lỗi gì, khác mô tả ở đâu?" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <div className="og-field">
          <span>Video mở kiện</span>
          <div className="og-evidence">
            <EvidencePicker label={videoUnboxingUrl ? 'Chọn video khác' : 'Chọn video'} accept="video/mp4,video/webm" busy={uploadingMedia} onFiles={(files) => void handleUploadFiles(files, 'VIDEO')} />
            {videoUnboxingUrl && <span>Đã có video</span>}
          </div>
        </div>
        <div className="og-field">
          <span>Ảnh bằng chứng</span>
          <div className="og-evidence">
            {photos.map((url, idx) => <PrivateEvidenceImage key={`${url}-${idx}`} objectKey={url} alt={`Bằng chứng ${idx + 1}`} />)}
            <EvidencePicker label="Chọn ảnh" multiple accept="image/jpeg,image/png,image/webp" busy={uploadingMedia} onFiles={(files) => void handleUploadFiles(files, 'IMAGE')} />
          </div>
        </div>
      </form>
    </Modal>
  );
};
