import type { ChatMessage } from './chatApi';

export interface MessagePage { items: ChatMessage[]; nextBefore: number | null; revokedIds?: number[] }

/**
 * Ghép một trang tin từ máy chủ vào bộ nhớ đệm của hội thoại (review PR #54).
 *
 * - Tin có trong `revokedIds` (ảnh đối tác đã bị chặn) bị xóa ở mọi trang đã tải, kể cả lịch sử cũ.
 * - Đối soát theo khoảng: một trang phủ kín khoảng id của nó (trang mới nhất: từ id nhỏ nhất trở lên; trang cũ:
 *   từ id nhỏ nhất tới trước `before`; trang cuối cùng không còn `nextBefore` thì phủ tới đầu hội thoại).
 *   Tin trong khoảng đó mà máy chủ không trả nữa là đã bị thu hồi nên bị xóa; tin ngoài khoảng (lịch sử đã tải
 *   qua phân trang) được giữ nguyên.
 *
 * Gỡ tin khỏi danh sách làm `PrivateAttachment` unmount: blob URL được giải phóng và lightbox của ảnh đóng theo.
 *
 * @param before `undefined` với trang mới nhất, hoặc cursor đã dùng để tải trang cũ hơn.
 */
export function mergeMessagePage(old: ChatMessage[], page: MessagePage, before?: number): ChatMessage[] {
  const fresh = new Map(page.items.map(m => [m.id, m]));
  const revoked = new Set(page.revokedIds ?? []);
  const lower = page.nextBefore === null || page.items.length === 0 ? -Infinity : Math.min(...page.items.map(m => m.id));
  const upper = before ?? Infinity;
  const merged = new Map<number, ChatMessage>();
  for (const m of old) {
    if (revoked.has(m.id)) continue;
    if (m.id >= lower && m.id < upper && !fresh.has(m.id)) continue;
    merged.set(m.id, m);
  }
  for (const m of page.items) if (!revoked.has(m.id)) merged.set(m.id, m);
  return Array.from(merged.values()).sort((a, b) => a.id - b.id);
}
