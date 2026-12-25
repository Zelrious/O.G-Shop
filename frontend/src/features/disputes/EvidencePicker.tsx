import { Icon } from '../../shared/components/Icon/Icon';

interface EvidencePickerProps {
  label: string;
  accept?: string;
  multiple?: boolean;
  busy?: boolean;
  onFiles: (files: File[]) => void;
}

/** Nút chọn tệp bằng chứng; tệp được tải lên ngay khi chọn. */
export function EvidencePicker({ label, accept = 'image/jpeg,image/png,image/webp,video/mp4,video/webm', multiple, busy, onFiles }: EvidencePickerProps) {
  return (
    <label className="og-button og-button--outline og-button--sm" aria-disabled={busy || undefined}>
      <Icon name="image" size={16} />{busy ? 'Đang tải lên…' : label}
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </label>
  );
}
