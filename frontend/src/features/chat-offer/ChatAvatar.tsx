import { useState } from 'react';

interface ChatAvatarProps {
  name: string;
  url?: string | null;
}

/** Ảnh đại diện của đối tác trong chat; không có ảnh hoặc ảnh lỗi thì hiện chữ cái đầu như trước. */
export function ChatAvatar({ name, url }: ChatAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  const usable = typeof url === 'string' && url.startsWith('https://') && failedUrl !== url;
  return (
    <span className="og-chat-avatar" aria-hidden="true">
      {usable ? (
        <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />
      ) : (
        initial
      )}
    </span>
  );
}
