import { Icon } from '../../../shared/components/Icon/Icon';
import React, { useState, useRef } from 'react';
import { Button, NumberInput, PriceTag, Select } from '../../../shared/components';
import '../../marketplace/components/ProductCard.css';
import '../../../pages/storefront.css';
import './seller-listings.css';
import { Category, CONDITION_LABELS, ProductMedia } from '../../marketplace/types';
import { CreateOrUpdateProductPayload, SellerProductDetail } from '../types';
import { formatVnd } from '../../../shared/utils/currency';

interface ListingFormProps {
  categories: Category[];
  initialData?: SellerProductDetail;
  onSubmit: (payload: CreateOrUpdateProductPayload) => Promise<void>;
  isSubmitting: boolean;
  submitButtonLabel?: string;
  errorMessage?: string | null;
  // Media & Review props
  mediaList?: ProductMedia[];
  onUploadMedia?: (file: File, mediaType: 'IMAGE' | 'VIDEO') => Promise<void>;
  onDeleteMedia?: (mediaId: number) => Promise<void>;
  onSubmitForReview?: () => Promise<void>;
  isMediaActionLoading?: boolean;
}

export const ListingForm: React.FC<ListingFormProps> = ({
  categories,
  initialData,
  onSubmit,
  isSubmitting,
  submitButtonLabel = 'Lưu tin đăng',
  errorMessage,
  mediaList = initialData?.media || [],
  onUploadMedia,
  onDeleteMedia,
  onSubmitForReview,
  isMediaActionLoading = false,
}) => {
  const [title, setTitle] = useState(initialData?.title || '');
  const [categoryIds, setCategoryIds] = useState<number[]>(() =>
    initialData
      ? (initialData.categories?.length ? initialData.categories : [initialData.category]).map((category) => category.categoryId)
      : []
  );
  const [condition, setCondition] = useState(initialData?.condition || 'GOOD');
  const [listedPrice, setListedPrice] = useState<string>(initialData?.listedPrice ? String(initialData.listedPrice) : '');
  const [quantity, setQuantity] = useState<string>(String(initialData?.quantityTotal ?? 1));
  // Tin cũ chỉ bán 1 món; tin mới (hoặc chưa lưu) bán được nhiều món.
  const quantityEditable = !initialData || initialData.multiQuantity === true;
  const quantityFloor = initialData
    ? Math.max(1, (initialData.quantityTotal ?? 1) - (initialData.quantityAvailable ?? initialData.quantityTotal ?? 1))
    : 1;
  const [description, setDescription] = useState(initialData?.description || '');
  const [usageDuration, setUsageDuration] = useState(initialData?.usageDuration || '');
  const [defects, setDefects] = useState(initialData?.defects || '');
  const [repairHistory, setRepairHistory] = useState(initialData?.repairHistory || '');
  const [includedAccessories, setIncludedAccessories] = useState(initialData?.includedAccessories || '');
  const [location, setLocation] = useState(initialData?.location || '');
  const [requiresBuyerEkyc, setRequiresBuyerEkyc] = useState(Boolean(initialData?.requiresBuyerEkyc));

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const images = mediaList.filter((m) => m.mediaType === 'IMAGE');
  const videos = mediaList.filter((m) => m.mediaType === 'VIDEO');

  const hasMinMedia = images.length >= 1 && videos.length >= 1;
  const canSubmitForReview = Boolean(initialData?.productId) && ['DRAFT', 'HIDDEN', 'REJECTED'].includes(initialData?.status || '') && hasMinMedia;

  const validate = (): boolean => {
    const errors: Record<string, string> = {};

    if (!title.trim()) {
      errors.title = 'Vui lòng nhập tiêu đề tin đăng.';
    } else if (title.trim().length > 200) {
      errors.title = 'Tiêu đề không được vượt quá 200 ký tự.';
    }

    if (categoryIds.length === 0) {
      errors.categoryIds = 'Vui lòng chọn ít nhất một danh mục sản phẩm.';
    }

    if (!condition) {
      errors.condition = 'Vui lòng chọn tình trạng sản phẩm.';
    }

    const priceNum = Number(listedPrice);
    if (!listedPrice || isNaN(priceNum) || priceNum <= 0) {
      errors.listedPrice = 'Giá niêm yết phải lớn hơn 0.';
    }

    const quantityNum = Number(quantity);
    if (quantityEditable) {
      if (!Number.isInteger(quantityNum) || quantityNum < 1 || quantityNum > 999) {
        errors.quantity = 'Số lượng phải là số nguyên từ 1 đến 999.';
      } else if (quantityNum < quantityFloor) {
        errors.quantity = `Đã bán hoặc đang giữ ${quantityFloor} món, không thể giảm xuống dưới số này.`;
      }
    }

    if (!description.trim()) {
      errors.description = 'Vui lòng nhập mô tả chi tiết sản phẩm.';
    } else if (description.trim().length > 5000) {
      errors.description = 'Mô tả không được vượt quá 5000 ký tự.';
    }

    if (usageDuration.length > 100) {
      errors.usageDuration = 'Thời gian sử dụng không được vượt quá 100 ký tự.';
    }
    if (defects.length > 2000) {
      errors.defects = 'Khuyết điểm/lỗi không được vượt quá 2000 ký tự.';
    }
    if (repairHistory.length > 2000) {
      errors.repairHistory = 'Lịch sử sửa chữa không được vượt quá 2000 ký tự.';
    }
    if (includedAccessories.length > 2000) {
      errors.includedAccessories = 'Phụ kiện kèm theo không được vượt quá 2000 ký tự.';
    }
    if (location.length > 255) {
      errors.location = 'Khu vực không được vượt quá 255 ký tự.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate() || isSubmitting) {
      return;
    }
    // Ô số còn chữ không hợp lệ (ví dụ dán "1.5") thì giữ form lại, không gửi giá trị cũ.
    if (!(e.currentTarget as HTMLFormElement).checkValidity()) {
      return;
    }

    await onSubmit({
      title: title.trim(),
      categoryIds,
      condition,
      listedPrice: Number(listedPrice),
      ...(quantityEditable ? { quantity: Number(quantity) } : {}),
      description: description.trim(),
      usageDuration: usageDuration.trim() || undefined,
      defects: defects.trim() || undefined,
      repairHistory: repairHistory.trim() || undefined,
      includedAccessories: includedAccessories.trim() || undefined,
      location: location.trim() || undefined,
      requiresBuyerEkyc,
      version: initialData?.version,
    });
  };

  const processUploadedFile = async (file: File) => {
    if (!onUploadMedia) return;
    setMediaError(null);

    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name);
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);

    if (isImage) {
      if (images.length >= 5) {
        setMediaError('Đã đạt giới hạn tối đa 5 hình ảnh.');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setMediaError('Kích thước ảnh tối đa là 5 MB.');
        return;
      }
      try {
        await onUploadMedia(file, 'IMAGE');
      } catch (err: unknown) {
        setMediaError(err instanceof Error ? err.message : 'Tải ảnh thất bại.');
      }
    } else if (isVideo) {
      if (videos.length >= 1) {
        setMediaError('Đã có 1 video. Vui lòng xóa video hiện tại trước khi tải lên video mới.');
        return;
      }
      if (file.size > 50 * 1024 * 1024) {
        setMediaError('Kích thước video tối đa là 50 MB (thời lượng khuyến nghị ≤ 60s).');
        return;
      }
      try {
        await onUploadMedia(file, 'VIDEO');
      } catch (err: unknown) {
        setMediaError(err instanceof Error ? err.message : 'Tải video thất bại.');
      }
    } else {
      setMediaError('Định dạng tệp không được hỗ trợ. Vui lòng tải ảnh (JPG, PNG, WEBP) hoặc video (MP4, WEBM).');
    }
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processUploadedFile(file);
    }
    e.target.value = '';
  };

  const handleVideoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processUploadedFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (!initialData?.productId || !onUploadMedia) return;

    const files = Array.from(e.dataTransfer.files);
    for (const file of files) {
      await processUploadedFile(file);
    }
  };

  const field = (name: string) => ({
    className: `og-input${fieldErrors[name] ? ' og-input--error' : ''}`,
    'aria-invalid': Boolean(fieldErrors[name]),
    'aria-describedby': fieldErrors[name] ? `listing-${name}-error` : undefined,
    disabled: isSubmitting,
  });
  const problem = (name: string) => fieldErrors[name] && <span id={`listing-${name}-error`} className="og-field-error">{fieldErrors[name]}</span>;

  const price = Number(listedPrice);
  const pieces = Number(quantity);
  const total = quantityEditable && price > 0 && Number.isInteger(pieces) && pieces > 1 ? price * pieces : null;
  const busy = isSubmitting || isMediaActionLoading;

  const mediaPanel = (
    <section className="og-panel og-form" aria-labelledby="listing-media-heading">
      <div>
        <h2 id="listing-media-heading" className="og-title-s">Ảnh và video</h2>
        <p className="og-muted">{initialData?.productId ? 'Cần ít nhất 1 ảnh và 1 video quay cận cảnh. Ảnh tối đa 5 MB, video tối đa 50 MB.' : 'Tạo bản nháp xong là thêm được ảnh và video.'}</p>
      </div>
      {mediaError && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{mediaError}</p></div>}
      {initialData?.productId && (
        <div
          className={`og-media${isDragOver ? ' is-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
        >
          {images.map((img, index) => (
            <div key={img.mediaId} className="og-media__item">
              <img src={img.mediaUrl} alt={`Ảnh ${index + 1}`} />
              {onDeleteMedia && <button type="button" className="og-icon-button" onClick={() => onDeleteMedia(img.mediaId)} disabled={isMediaActionLoading} aria-label={`Xóa ảnh ${index + 1}`}><Icon name="close" size={16} /></button>}
            </div>
          ))}
          {videos.map((vid) => (
            <div key={vid.mediaId} className="og-media__item og-media__item--video">
              <video src={vid.mediaUrl} controls />
              {onDeleteMedia && <button type="button" className="og-icon-button" onClick={() => onDeleteMedia(vid.mediaId)} disabled={isMediaActionLoading} aria-label="Xóa video"><Icon name="close" size={16} /></button>}
            </div>
          ))}
          {images.length < 5 && onUploadMedia && <button type="button" className="og-media__add" onClick={() => imageInputRef.current?.click()} disabled={isMediaActionLoading}><Icon name="image" size={24} />Thêm ảnh<small>{images.length}/5</small></button>}
          {videos.length < 1 && onUploadMedia && <button type="button" className="og-media__add" onClick={() => videoInputRef.current?.click()} disabled={isMediaActionLoading}><Icon name="video" size={24} />Thêm video<small>{videos.length}/1</small></button>}
          <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={handleImageFileChange} disabled={isMediaActionLoading} />
          <input ref={videoInputRef} type="file" accept="video/mp4,video/webm" hidden onChange={handleVideoFileChange} disabled={isMediaActionLoading} />
        </div>
      )}
      {isMediaActionLoading && <p role="status">Đang xử lý tệp…</p>}
    </section>
  );

  return (
    <form className="og-compose" onSubmit={handleSubmit} noValidate>
      <div className="og-compose__main">
        {errorMessage && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{errorMessage}</p></div>}
        {initialData?.productId && mediaPanel}

        <section className="og-panel og-form">
          <h2 className="og-title-s">Món đồ</h2>
          <label>Tên món
            <input id="listing-title" type="text" placeholder="iPhone 13 Pro Max 128GB xanh Sierra" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} required {...field('title')} />
            {problem('title')}
          </label>
          <fieldset disabled={isSubmitting} aria-describedby="listing-categories-error" aria-invalid={Boolean(fieldErrors.categoryIds)}>
            <legend>Danh mục, chọn được nhiều</legend>
            <div className="og-compose__cats">
              {categories.map((c) => (
                <label key={c.categoryId} className="og-cat">
                  <input
                    type="checkbox"
                    checked={categoryIds.includes(c.categoryId)}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      setCategoryIds((selected) =>
                        event.target.checked
                          ? [...selected, c.categoryId]
                          : selected.filter((id) => id !== c.categoryId)
                      )
                    }
                  />
                  {c.categoryName}
                </label>
              ))}
            </div>
            {categories.length === 0 && <p className="og-muted">Đang tải danh mục…</p>}
            {fieldErrors.categoryIds && <span id="listing-categories-error" className="og-field-error" role="alert">{fieldErrors.categoryIds}</span>}
          </fieldset>
          <Select label="Tình trạng" value={condition} disabled={isSubmitting} error={fieldErrors.condition} options={(Object.entries(CONDITION_LABELS) as [string, string][]).map(([value, label]) => ({ value, label }))} onChange={setCondition} />
        </section>

        <section className="og-panel og-form">
          <h2 className="og-title-s">Kể thật về món này</h2>
          <label>Mô tả
            <textarea id="listing-description" rows={6} placeholder="Mua khi nào, dùng ra sao, vì sao bán" value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} required {...field('description')} />
            {problem('description')}
            <span className="og-compose__count">{description.length} / 5000</span>
          </label>
          <label>Vết xước, lỗi nếu có
            <textarea id="listing-defects" rows={3} placeholder="Viền góc dưới có vết xước nhỏ" value={defects} maxLength={2000} onChange={(e) => setDefects(e.target.value)} {...field('defects')} />
            {problem('defects')}
          </label>
          <div className="og-form__row">
            <label>Đã dùng bao lâu
              <input id="listing-usage" type="text" placeholder="8 tháng" value={usageDuration} maxLength={100} onChange={(e) => setUsageDuration(e.target.value)} {...field('usageDuration')} />
              {problem('usageDuration')}
            </label>
            <label>Đã sửa hoặc thay gì
              <input id="listing-repairs" type="text" placeholder="Đã thay pin chính hãng" value={repairHistory} maxLength={2000} onChange={(e) => setRepairHistory(e.target.value)} {...field('repairHistory')} />
              {problem('repairHistory')}
            </label>
            <label>Phụ kiện đi kèm
              <input id="listing-accessories" type="text" placeholder="Hộp, cáp sạc" value={includedAccessories} maxLength={2000} onChange={(e) => setIncludedAccessories(e.target.value)} {...field('includedAccessories')} />
              {problem('includedAccessories')}
            </label>
          </div>
        </section>

        <section className="og-panel og-form">
          <h2 className="og-title-s">Giá và cách bán</h2>
          <div className="og-form__row">
            <NumberInput id="listing-price" label="Giá mỗi món (VNĐ)" placeholder="12,500,000" value={listedPrice} onChange={setListedPrice} disabled={isSubmitting} error={fieldErrors.listedPrice} required />
            <NumberInput id="listing-quantity" label="Số lượng" value={quantity} onChange={setQuantity} disabled={isSubmitting || !quantityEditable} error={fieldErrors.quantity} required />
          </div>
          {!quantityEditable && <p className="og-muted">Tin đăng này chỉ bán 1 món. Hãy đăng tin mới để bán nhiều món.</p>}
          {total !== null && <p className="og-muted">Phí đăng tin tính trên tổng giá trị {formatVnd(total)}. Đổi số lượng sau khi đăng sẽ cần duyệt lại.</p>}
          <label>Nơi bán
            <input id="listing-location" type="text" placeholder="Quận 1, TP. Hồ Chí Minh" value={location} maxLength={255} onChange={(e) => setLocation(e.target.value)} {...field('location')} />
            {problem('location')}
          </label>
          <label className="og-check">
            <input id="listing-requires-ekyc" type="checkbox" checked={requiresBuyerEkyc} onChange={(e) => setRequiresBuyerEkyc(e.target.checked)} disabled={isSubmitting} />
            Chỉ bán cho người mua đã xác minh danh tính
          </label>
        </section>

        {!initialData?.productId && mediaPanel}
      </div>

      <aside className="og-compose__side">
        <section className="og-panel" aria-label="Xem trước tin">
          <h2 className="og-title-s">Người mua sẽ thấy</h2>
          <div className="og-item">
            <div className="og-item__media">
              <div className="og-item__photo">{images[0] ? <img src={images[0].mediaUrl} alt="" /> : <span><Icon name="image" size={28} />Chưa có ảnh</span>}</div>
              <PriceTag>{price > 0 ? formatVnd(price) : 'Giá của bạn'}</PriceTag>
            </div>
            <div className="og-item__info">
              <h3>{title.trim() || 'Tên món đồ'}</h3>
              <p><span className="og-item__chip">{CONDITION_LABELS[condition as keyof typeof CONDITION_LABELS] ?? condition}</span>{location.trim() && <span className="og-item__place"><Icon name="pin" size={16} /><span>{location}</span></span>}</p>
            </div>
          </div>
        </section>
        <section className="og-panel og-return">
          {canSubmitForReview && onSubmitForReview && <Button type="button" variant="gold" onClick={onSubmitForReview} disabled={busy}>Gửi duyệt</Button>}
          <Button type="submit" variant={canSubmitForReview ? 'outline' : 'primary'} disabled={busy}>{isSubmitting ? 'Đang lưu…' : submitButtonLabel}</Button>
          <p className="og-muted">{canSubmitForReview ? 'Lưu thay đổi trước khi gửi duyệt.' : initialData ? 'Đổi nội dung có thể khiến tin cần duyệt lại.' : 'Bản nháp chỉ mình bạn thấy.'}</p>
        </section>
      </aside>
    </form>
  );
};
