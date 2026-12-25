import { createContext } from 'react';
import type { ChatDetail, ConversationPage } from './chatApi';
import type { OutboxItem } from './chatOutbox';

export interface ChatRequest { conversationId?: number; productId?: number; orderId?: number; offer?: boolean; /** Giá điền sẵn khi mở hộp đề nghị. */ offerPrice?: number }
export function chatQuery(request: ChatRequest) {
  const params = new URLSearchParams();
  if (request.conversationId) params.set('conversationId', String(request.conversationId));
  else if (request.productId) params.set('productId', String(request.productId));
  if (request.orderId) params.set('orderId', String(request.orderId));
  if (request.offer) {
    params.set('offer', '1');
    if (request.offerPrice) params.set('offerPrice', String(request.offerPrice));
  }
  return params.toString();
}
export function createChatMemory(owner: number) {
  return {
    owner,
    drafts: { current: new Map<number, string>() },
    files: { current: new Map<number, File>() },
    outbox: new Map<number, OutboxItem[]>(),
    sending: new Set<number>(),
    /** Cảnh báo người dùng đã mở/thu gọn, theo hội thoại và nội dung cảnh báo. */
    notices: new Map<string, boolean>(),
    /** Đã đổi tài khoản: ngừng gửi các tin còn chờ. */
    closed: false,
  };
}
export interface QuickChatState { request: ChatRequest; key: string; mode: 'open' | 'minimized'; name: string }
export interface ChatContextValue {
  enabled: boolean;
  memory: ReturnType<typeof createChatMemory>;
  quick: QuickChatState | null;
  inbox: ConversationPage | null;
  inboxLoading: boolean;
  inboxError: string | null;
  open: (request: ChatRequest) => void;
  close: () => void;
  minimize: () => void;
  restore: () => void;
  remember: (key: string, detail: ChatDetail) => void;
  refreshInbox: () => void;
}
export const ChatContext = createContext<ChatContextValue | null>(null);
