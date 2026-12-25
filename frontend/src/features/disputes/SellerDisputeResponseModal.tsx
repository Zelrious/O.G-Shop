import React, { useState } from 'react';
import { Button } from '../../shared/components/Button/Button';
import { Modal } from '../../shared/components/Dialog/Modal';
import { Icon } from '../../shared/components/Icon/Icon';
import { EvidencePicker } from './EvidencePicker';
import { disputeApi } from './disputeApi';
import { PrivateEvidenceImage } from './PrivateEvidenceMedia';
import { returnCaseApi } from './returnCaseApi';

interface SellerDisputeResponseModalProps {
  isOpen: boolean;
  orderId: number;
  productTitle: string;
  onClose: () => void;
  onSuccess: () => void;
}

export const SellerDisputeResponseModal: React.FC<SellerDisputeResponseModalProps> = ({
  isOpen,
  orderId,
  productTitle,
  onClose,
  onSuccess,
}) => {
  const [sellerResponse, setSellerResponse] = useState('');
  const [evidenceInput, setEvidenceInput] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleUploadFiles = async (files: File[]) => {
    setError(null);
    setUploadingMedia(true);
    try {
      for (const file of files) {
        const dto = await returnCaseApi.uploadEvidence(file, 'IMAGE');
        const key = dto.objectKey || '';
        setEvidenceInput((prev) => (prev.trim() ? `${prev.trim()}\n${key}` : key));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải ảnh bằng chứng lên.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sellerResponse.trim()) {
      setError('Vui lòng nhập nội dung giải trình.');
      return;
    }

    const sellerEvidenceUrls = evidenceInput
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    setError(null);
    setSubmitting(true);
    try {
      await disputeApi.submitSellerResponse(orderId, {
        sellerResponse: sellerResponse.trim(),
        sellerEvidenceUrls: sellerEvidenceUrls.length > 0 ? sellerEvidenceUrls : undefined,
      });
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi giải trình.');
    } finally {
      setSubmitting(false);
    }
  };

  const photos = evidenceInput.split('\n').map((s) => s.trim()).filter(Boolean);

  return (
    <Modal
      title="Trả lời yêu cầu trả hàng"
      busy={submitting}
      onClose={onClose}
      footer={<><Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>Hủy</Button><Button type="submit" form="seller-dispute" isLoading={submitting} disabled={uploadingMedia}>Gửi trả lời</Button></>}
    >
      <form id="seller-dispute" className="og-form" onSubmit={handleSubmit}>
        <p>Đơn #{orderId}, {productTitle}</p>
        {error && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{error}</p></div>}
        <label>Giải thích của bạn<textarea className="og-input" rows={4} required placeholder="Món đồ lúc gửi ra sao, đóng gói thế nào?" value={sellerResponse} onChange={(e) => setSellerResponse(e.target.value)} /></label>
        <div className="og-field">
          <span>Ảnh lúc đóng gói</span>
          <div className="og-evidence">
            {photos.map((url, idx) => <PrivateEvidenceImage key={`${url}-${idx}`} objectKey={url} alt={`Bằng chứng ${idx + 1}`} />)}
            <EvidencePicker label="Chọn ảnh" multiple accept="image/jpeg,image/png,image/webp" busy={uploadingMedia} onFiles={(files) => void handleUploadFiles(files)} />
          </div>
        </div>
      </form>
    </Modal>
  );
};
