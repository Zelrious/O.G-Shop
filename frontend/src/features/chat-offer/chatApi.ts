import { formatVnd } from '../../shared/utils/currency';
import { authApi } from '../auth/authApi';
export interface ChatProduct { id: number; sellerId: number; title: string; price: number; thumbnail: string | null; status: string; version: number; revisionId: number | null; available: number; returnAllowed: boolean; requiresEkyc: boolean; deleted: boolean; contentRevision?: number }
export interface Conversation { id: number; buyerId: number; sellerId: number; productId: number; title: string; thumbnail: string | null; partnerName: string; partnerAvatarUrl?: string | null; role: 'BUYER' | 'SELLER'; lastActivity: string; preview: string; unread: number; blocked: boolean; blockedByMe?: boolean; myBlockScope?: BlockScope | null; blockedByPeer?: boolean; /** Ghim riêng của người xem. */ pinned?: boolean }
export interface ConversationPage { items: Conversation[]; page: number; size: number; total: number; unread: number }
export interface ChatMedia { mime: string; bytes: number; duration: number | null; available: boolean }
export type ChatImageScanStatus = 'PENDING' | 'BLOCKED';
export interface ChatMessage { id: number; senderId: number; type: 'TEXT' | 'IMAGE' | 'VIDEO' | 'OFFER' | 'SYSTEM'; content: string; createdAt: string; replyTo: number | null; offerId: number | null; media: ChatMedia | null; moderationStatus?: string; violationType?: string; /** TASK-0150: chỉ có với ảnh của chính mình đang chờ agent quét hoặc bị chặn. */ scanStatus?: ChatImageScanStatus | null }
export type OfferAction = 'ACCEPT' | 'REJECT' | 'COUNTER' | 'WITHDRAW';
export interface ChatOffer { id: number; conversationId: number; proposerId: number; parentId: number | null; price: number; status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'COUNTERED' | 'WITHDRAWN' | 'EXPIRED' | 'SUPERSEDED' | 'VOIDED'; createdAt: string; expiresAt: string | null; respondedAt: string | null; respondedBy: number | null; version: number; productVersion: number; orderId: number | null; buyerFee: number; sellerFee: number; allowedActions: OfferAction[]; canCheckout: boolean; closedAt?: string | null; closedReason?: OfferClosedReason | null }
export interface ChatQuota { images: number; videos: number; bytes: number; maxImages: number; maxVideos: number; maxBytes: number; date: string }
export type OfferClosedReason = 'SUPERSEDED_BY_NEW_OFFER' | 'SUPERSEDED_BY_ACCEPT' | 'SOLD_OUT' | 'LISTING_REMOVED' | 'LISTING_CHANGED';
export interface ChatDetail { conversation: Conversation; product: ChatProduct; messages: { items: ChatMessage[]; nextBefore: number | null; revokedIds?: number[]; /** Ảnh giao muộn trong trang này người xem chưa xác nhận (review PR #54). */ unseenIds?: number[]; /** Client: id nhỏ nhất của lần tải trang mới nhất. */ latestFrom?: number }; offers: ChatOffer[]; peerReadMessageId: number; canSend: boolean; canOffer: boolean; restrictionReason: string | null; quota: ChatQuota; serverTime: string; readMark?: string | null }
export interface ProposalInput { clientId: string; price: number; expiresAt?: string }
export interface DecisionInput { commandKey: string; action: OfferAction; expectedVersion: number; price?: number; expiresAt?: string }
export type BlockScope = 'CHAT' | 'PURCHASE' | 'ALL';
export interface BlockedBuyer { buyerId: number; name: string; blockedAt: string; reason: string | null; blockScope?: BlockScope }
export type BlockedUser = BlockedBuyer;
export const blockScopeLabels: Record<BlockScope, string> = { CHAT: 'Chặn tin nhắn', PURCHASE: 'Chặn mua hàng', ALL: 'Chặn cả tin nhắn & mua hàng' };
export interface ReportMessageResult { messageId: number; conversationId: number; status: string; message: string }
export class ChatApiError extends Error { constructor(message: string, readonly status: number, readonly code?: string) { super(message); this.name = 'ChatApiError'; } }
async function result<T>(response: Response): Promise<T> { if (!response.ok) { const body = await response.json().catch(() => ({})) as { message?: string; code?: string }; throw new ChatApiError(body.message || 'Chưa thực hiện được thao tác. Thử lại sau.', response.status, body.code); } return response.status === 204 ? undefined as T : response.json() as Promise<T>; }
async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(init.body instanceof FormData ? 60000 : 20000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try { return await authApi.authorizedFetch(path, { ...init, signal }); }
  catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ChatApiError(timeout.aborted ? 'Kết nối quá thời gian chờ. Giữ bản soạn và thử lại.' : 'Chưa kết nối được máy chủ. Kiểm tra mạng và thử lại.', 0);
  }
}
async function post<T>(path: string, data: unknown): Promise<T> { return result<T>(await request('/chat' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })); }
export const chatApi = {
  async list(query = '', page = 0, signal?: AbortSignal) { return result<ConversationPage>(await request('/chat/conversations?' + new URLSearchParams({ query, page: String(page), size: '20' }), { signal })); },
  start(productId: number, orderId?: number) { return post<ChatDetail>('/conversations', { productId, orderId }); },
  async detail(id: number, before?: number, signal?: AbortSignal) { return result<ChatDetail>(await request('/chat/conversations/' + id + (before ? '?before=' + before : ''), { signal })); },
  send(id: number, clientId: string, text: string, replyTo?: number) { return post<ChatMessage>('/conversations/' + id + '/messages', { clientId, text, replyTo }); },
  reportMessage(conversationId: number, messageId: number, reason?: string) { return post<ReportMessageResult>('/conversations/' + conversationId + '/messages/' + messageId + '/report', { reason: reason ?? '' }); },
  /** {@code fromMessageId}: id nhỏ nhất của lần tải đã hiển thị; chỉ ảnh giao muộn trong khoảng đó được tính đã xem (review PR #54). */
  read(id: number, messageId: number, readMark?: string | null, fromMessageId?: number) { return post<void>('/conversations/' + id + '/read', readMark ? (fromMessageId ? { messageId, readMark, fromMessageId } : { messageId, readMark }) : { messageId }); },
  pin(id: number, pinned: boolean) { return post<void>('/conversations/' + id + '/pin', { pinned }); },
  /** Xóa ở phía mình; hội thoại hiện lại khi có tin mới, không kèm tin cũ. */
  async clear(id: number) { return result<void>(await request('/chat/conversations/' + id, { method: 'DELETE' })); },
  propose(id: number, input: ProposalInput) { return post<ChatOffer>('/conversations/' + id + '/offers', input); },
  decide(id: number, input: DecisionInput) { return post<ChatOffer>('/offers/' + id + '/decision', input); },
  async media(id: number, clientId: string, file: File, caption = '') { const body = new FormData(); body.append('clientId', clientId); body.append('file', file); body.append('caption', caption); return result<ChatMessage>(await request('/chat/conversations/' + id + '/media', { method: 'POST', body })); },
  async mediaBlob(id: number, signal?: AbortSignal) { const response = await request('/chat/messages/' + id + '/media', { signal }); if (!response.ok) await result<never>(response); return response.blob(); },
  async blocks() { return result<BlockedBuyer[]>(await request('/chat/blocks')); },
  async searchBuyers(query: string) { return result<{ userId: number; name: string }[]>(await request('/chat/blocks/search?' + new URLSearchParams({ query }))); },
  block(buyerId: number, blocked: boolean, reason?: string, blockScope: BlockScope = 'ALL') { return post<BlockedBuyer[]>('/blocks', { buyerId, blocked, reason, blockScope }); },
};
export const offerLabels: Record<ChatOffer['status'], string> = { PENDING: 'Chờ phản hồi', ACCEPTED: 'Đã chấp nhận', REJECTED: 'Đã từ chối', COUNTERED: 'Đã trả giá khác', WITHDRAWN: 'Đã rút', EXPIRED: 'Đã hết hạn', SUPERSEDED: 'Đã được thay', VOIDED: 'Hết hiệu lực' };
/** TASK-0149: lý do đề nghị được thay hoặc hết hiệu lực (UC19 BR-UC19-08/10/11). */
export const offerClosedReasons: Record<OfferClosedReason, string> = {
  SUPERSEDED_BY_NEW_OFFER: 'Đã có đề nghị mới thay cho đề nghị này.',
  SUPERSEDED_BY_ACCEPT: 'Một giá mới hơn đã được chấp nhận thay cho giá này.',
  SOLD_OUT: 'Sản phẩm đã bán hết nên giá này không còn hiệu lực.',
  LISTING_REMOVED: 'Tin đăng đã bị gỡ nên giá này không còn hiệu lực.',
  LISTING_CHANGED: 'Người bán đã thay đổi nội dung tin nên giá này không còn hiệu lực. Bạn có thể gửi đề nghị mới.',
};
export const money = (value: number) => formatVnd(value);
