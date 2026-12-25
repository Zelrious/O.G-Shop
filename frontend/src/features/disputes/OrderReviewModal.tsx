import React, { useEffect, useState } from 'react';
import { Button } from '../../shared/components/Button/Button';
import { Modal } from '../../shared/components/Dialog/Modal';
import { Icon } from '../../shared/components/Icon/Icon';
import { reviewApi } from './reviewApi';
import type { OrderReview } from './types';

const LABELS = ['', 'Rất thất vọng', 'Chưa hài lòng', 'Hài lòng', 'Rất tốt', 'Xuất sắc'];

interface OrderReviewModalProps {
  isOpen: boolean;
  orderId: number;
  partnerName: string;
  isBuyer: boolean;
  existingReview?: OrderReview | null;
  onClose: () => void;
  onSuccess: () => void;
}

export const OrderReviewModal: React.FC<OrderReviewModalProps> = ({
  isOpen,
  orderId,
  partnerName,
  isBuyer,
  existingReview,
  onClose,
  onSuccess,
}) => {
  const isEditing = Boolean(existingReview);
  const [rating, setRating] = useState<number>(existingReview?.rating ?? 5);
  const [comment, setComment] = useState(existingReview?.comment ?? '');
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rewardClaimed, setRewardClaimed] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRating(existingReview?.rating ?? 5);
      setComment(existingReview?.comment ?? '');
      setError(null);
      setRewardClaimed(false);
      setSubmitting(false);
    }
  }, [isOpen, existingReview]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (isEditing && typeof reviewApi.updateReview === 'function') {
        await reviewApi.updateReview(orderId, rating, comment.trim());
      } else {
        await reviewApi.createReview(orderId, rating, comment.trim());
      }
      setRewardClaimed(true);
      setTimeout(() => {
        onSuccess();
        onClose();
      }, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu đánh giá.');
      setSubmitting(false);
    }
  };

  const partnerRole = isBuyer ? 'Người bán' : 'Người mua';
  const shown = hoverRating || rating;

  return (
    <Modal
      title={`${isEditing ? 'Sửa đánh giá' : 'Đánh giá'} ${partnerRole}`}
      busy={submitting}
      onClose={onClose}
      footer={rewardClaimed ? undefined : <>
        <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>Để sau</Button>
        <Button type="submit" form="order-review" isLoading={submitting}>{isEditing ? 'Cập nhật đánh giá' : 'Gửi đánh giá, nhận 500 xu'}</Button>
      </>}
    >
      {rewardClaimed ? (
        <div className="og-notice og-notice--success" role="status">
          <Icon name="check" size={18} />
          <p>{isEditing ? 'Cập nhật đánh giá thành công!' : 'Gửi đánh giá thành công! Bạn nhận được 500 xu.'}</p>
        </div>
      ) : (
        <form id="order-review" className="og-form" onSubmit={handleSubmit}>
          {error && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{error}</p></div>}
          <p>Đơn #{orderId}, {partnerName}</p>
          <div className="og-field">
            <span>{LABELS[shown]}</span>
            <div className="og-stars">
              {[1, 2, 3, 4, 5].map((star) => (
                <button key={star} type="button" className={shown >= star ? 'is-on' : ''} aria-label={`${star} sao`} aria-pressed={rating === star} onMouseEnter={() => setHoverRating(star)} onMouseLeave={() => setHoverRating(0)} onClick={() => setRating(star)}>
                  <Icon name="star" size={28} />
                </button>
              ))}
            </div>
          </div>
          <label>Nhận xét<textarea className="og-input" rows={4} placeholder="Hàng có đúng như mô tả không, giao tiếp ra sao?" value={comment} onChange={(e) => setComment(e.target.value)} /></label>
          <p>{isEditing ? 'Đổi số sao sẽ điều chỉnh lại điểm uy tín của đối tác, không cộng thêm xu.' : 'Đừng ghi địa chỉ, số tài khoản hay số điện thoại.'}</p>
        </form>
      )}
    </Modal>
  );
};
