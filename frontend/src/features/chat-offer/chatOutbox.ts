import { chatApi, ChatApiError, type ChatQuota } from './chatApi';
import type { createChatMemory } from './chatContext';

/** Tin đang chờ gửi hoặc gửi lỗi, hiện ngay trong khung chat; `id` là clientId nên gửi lại không tạo tin trùng. */
export interface OutboxItem { id: string; text: string; file?: File; status: 'sending' | 'failed' | 'sent'; error?: string; retryable?: boolean; messageId?: number; createdAt: number }
type ChatMemory = ReturnType<typeof createChatMemory>;

export const OUTBOX_EVENT = 'og-chat-outbox';
const changed = () => window.dispatchEvent(new Event(OUTBOX_EVENT));
export const outboxItems = (memory: ChatMemory, conversation: number) => memory.outbox.get(conversation) ?? [];
function update(memory: ChatMemory, conversation: number, change: (items: OutboxItem[]) => OutboxItem[]) {
  const next = change(outboxItems(memory, conversation));
  if (next.length) memory.outbox.set(conversation, next); else memory.outbox.delete(conversation);
  changed();
}
const patch = (memory: ChatMemory, conversation: number, id: string, value: Partial<OutboxItem>) =>
  update(memory, conversation, items => items.map(item => item.id === id ? { ...item, ...value } : item));

/** Dùng trong effect: hủy hàng chờ khi chủ của bộ nhớ chat bị gỡ. */
export function keepOutboxOpen(memory: ChatMemory) { memory.closed = false; return () => { memory.closed = true; }; }

/** Gửi lần lượt để giữ đúng thứ tự tin. Dừng khi bộ nhớ chat bị hủy (đổi tài khoản) để tin không đi dưới tên người khác. */
async function run(memory: ChatMemory, conversation: number) {
  if (memory.sending.has(conversation)) return;
  memory.sending.add(conversation);
  try {
    for (;;) {
      const item = memory.closed ? undefined : outboxItems(memory, conversation).find(i => i.status === 'sending');
      if (!item) return;
      try {
        const saved = item.file ? await chatApi.media(conversation, item.id, item.file, item.text) : await chatApi.send(conversation, item.id, item.text);
        if (memory.closed) return;
        // Giữ bong bóng tới khi lần tải kế tiếp có tin thật, tránh nháy mất tin.
        if (saved?.id) patch(memory, conversation, item.id, { status: 'sent', messageId: saved.id });
        else removeFromOutbox(memory, conversation, item.id);
        window.dispatchEvent(new Event('og-chat-updated'));
      } catch (error) {
        if (memory.closed) return;
        patch(memory, conversation, item.id, {
          status: 'failed',
          error: error instanceof Error ? error.message : 'Chưa gửi được.',
          retryable: !(error instanceof ChatApiError && error.code?.startsWith('MESSAGE_BLOCKED')),
        });
      }
    }
  } finally { memory.sending.delete(conversation); }
}
export function queueMessage(memory: ChatMemory, conversation: number, text: string, file?: File) {
  update(memory, conversation, items => [...items, { id: crypto.randomUUID(), text, file, status: 'sending', createdAt: Date.now() }]);
  void run(memory, conversation);
}
export function retryMessage(memory: ChatMemory, conversation: number, id: string) {
  patch(memory, conversation, id, { status: 'sending', error: undefined });
  void run(memory, conversation);
}
export function removeFromOutbox(memory: ChatMemory, conversation: number, id: string) {
  update(memory, conversation, items => items.filter(item => item.id !== id));
}

const MB = 1024 * 1024;
/** Kiểm tra tệp ngay khi chọn; trả về lý do không gửi được, hoặc null. Máy chủ vẫn kiểm tra lại. */
export function attachmentProblem(file: File, quota: ChatQuota, waiting: OutboxItem[]): string | null {
  const video = file.type === 'video/mp4';
  if (!video && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return 'Chỉ gửi được ảnh JPG, PNG, WebP hoặc video MP4.';
  if (file.size > (video ? 20 : 5) * MB) return `Tệp nặng ${(file.size / MB).toFixed(1)} MB. ${video ? 'Video tối đa 20 MB' : 'Ảnh tối đa 5 MB'}.`;
  const queued = waiting.filter(item => item.file && item.status === 'sending');
  const sameKind = queued.filter(item => (item.file!.type === 'video/mp4') === video).length;
  if (video && quota.videos + sameKind >= quota.maxVideos) return `Bạn đã hết lượt gửi video hôm nay (${quota.maxVideos} video/ngày).`;
  if (!video && quota.images + sameKind >= quota.maxImages) return `Bạn đã hết lượt gửi ảnh hôm nay (${quota.maxImages} ảnh/ngày).`;
  if (quota.bytes + queued.reduce((sum, item) => sum + item.file!.size, 0) + file.size > quota.maxBytes) return 'Bạn đã hết dung lượng gửi tệp hôm nay.';
  return null;
}
