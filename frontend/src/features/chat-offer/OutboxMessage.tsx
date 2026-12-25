import { useEffect, useState } from 'react';
import type { OutboxItem } from './chatOutbox';

function LocalFile({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith('image/') || !URL.createObjectURL) return;
    const next = URL.createObjectURL(file); setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <div className="og-chat-attachment"><img src={url} alt="Ảnh bạn gửi" /></div> : <p>{file.name}</p>;
}

export function OutboxMessage({ item, onRetry, onEdit, onRemove }: { item: OutboxItem; onRetry: () => void; onEdit: () => void; onRemove: () => void }) {
  const failed = item.status === 'failed';
  return <div className={'og-chat-message og-chat-message--mine og-chat-message--' + item.status}>
    <div className="og-chat-bubble-container"><div className="og-chat-bubble">{item.file && <LocalFile file={item.file} />}{item.text && <p>{item.text}</p>}</div></div>
    {failed ? <div className="og-chat-failed" role="alert">
      <span>{item.error}</span>
      <div>
        {item.retryable && <button type="button" className="og-link-button" onClick={onRetry}>Gửi lại</button>}
        <button type="button" className="og-link-button" onClick={onEdit}>Sửa</button>
        <button type="button" className="og-link-button" onClick={onRemove}>Xóa</button>
      </div>
    </div> : <small role="status">{item.status === 'sent' ? 'Đã gửi' : 'Đang gửi...'}</small>}
  </div>;
}
