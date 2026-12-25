import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createSearchParams, Link, useSearchParams, type NavigateOptions, type URLSearchParamsInit } from 'react-router-dom';
import { useAuth } from '../auth';
import { Alert } from '../../shared/components';
import { Icon } from '../../shared/components/Icon/Icon';
import { blockScopeLabels, chatApi, money, type BlockScope, type ChatDetail, type ChatOffer, type Conversation, type ConversationPage } from './chatApi';
import { ConfirmDialog } from '../../shared/components/Dialog/ConfirmDialog';
import { ChatContext, createChatMemory } from './chatContext';
import { OfferCard } from './OfferCard';
import { OfferDialog } from './OfferDialog';
import { PrivateAttachment } from './PrivateAttachment';
import { ChatAvatar } from './ChatAvatar';
import { BlockScopeOptions } from './BlockScopeOptions';
import { OutboxMessage } from './OutboxMessage';
import { ReportMessageDialog } from './ReportMessageDialog';
import { ThreadMenu, type ThreadAction } from './ThreadMenu';
import { attachmentProblem, keepOutboxOpen, outboxItems, OUTBOX_EVENT, queueMessage, removeFromOutbox, retryMessage, type OutboxItem } from './chatOutbox';
import { mergeMessagePage } from './messageMerge';
import './chat.css';

const statusLabels: Record<string, string> = { ACTIVE: 'Đang mở bán', RESERVED: 'Đang giữ cho đơn hàng', SOLD: 'Đã bán', HIDDEN: 'Đã ẩn', REJECTED: 'Ngừng bán', PENDING: 'Chờ kiểm duyệt', APPROVED_AWAITING_FEE: 'Chưa mở bán' };
// Review cuối PR #54 (thử trên trình duyệt): ảnh lịch sử chỉ tính là "đã xem" khi ảnh đã tải xong, phần nằm trong khung xem
// ít nhất SEEN_RATIO của min(chiều cao ảnh, chiều cao khung), và giữ như vậy ít nhất SEEN_DWELL_MS. Chạm mép khung vài px không tính.
const MAX_TEXT = 2000, TEXT_WARNING = 1800;
const SEEN_RATIO = 0.5, SEEN_DWELL_MS = 500;
function imageSeenEnough(node: Element, view: DOMRect) {
  const img = node.querySelector('img');
  if (!img || !img.complete || img.naturalWidth === 0) return false;
  const r = img.getBoundingClientRect();
  if (r.height <= 0 || view.height <= 0) return false;
  const visible = Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top);
  return visible >= SEEN_RATIO * Math.min(r.height, view.height);
}
export function ConversationWorkspace({ compact = false, initialQuery = '', isActive = true, onReady, returnTo: _returnTo = '/marketplace' }: { compact?: boolean; initialQuery?: string; isActive?: boolean; onReady?: (detail: ChatDetail) => void; returnTo?: string }) {
  void _returnTo;
  const { user } = useAuth(); const userId = user?.userId ?? 0;
  const isCustomer = Boolean(user && (user.roles.includes('BUYER') || user.roles.includes('SELLER')) && !user.roles.includes('KTV') && !user.roles.includes('ADMIN'));
  const [routeParams, setRouteParams] = useSearchParams();
  const [quickParams, setQuickParams] = useState(() => new URLSearchParams(initialQuery));
  const params = compact ? quickParams : routeParams;
  const setParams = useCallback((next: URLSearchParamsInit, options?: NavigateOptions) => { if (compact) setQuickParams(createSearchParams(next)); else setRouteParams(next, options); }, [compact, setRouteParams]);
  const selectedId = Number(params.get('conversationId')) || null, productId = Number(params.get('productId')) || null, orderId = Number(params.get('orderId')) || undefined;
  const shared = useContext(ChatContext);
  const fallbackMemory = useMemo(() => createChatMemory(userId), [userId]);
  const memory = shared?.memory ?? fallbackMemory;
  const { drafts, files } = memory;
  const [, refreshOutbox] = useReducer((n: number) => n + 1, 0);
  useEffect(() => keepOutboxOpen(fallbackMemory), [fallbackMemory]);
  const [query, setQuery] = useState(''), [filter, setFilter] = useState(''), [page, setPage] = useState(0), [refresh, setRefresh] = useState(0);
  const [listState, setListState] = useState<{ owner: number; data: ConversationPage } | null>(null), [listLoading, setListLoading] = useState(true), [listError, setListError] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<{ owner: number; data: ChatDetail } | null>(null), [detailLoading, setDetailLoading] = useState(false), [detailError, setDetailError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState(false), [online, setOnline] = useState(navigator.onLine), [starting, setStarting] = useState(false), [olderLoading, setOlderLoading] = useState(false);
  const [draft, setDraft] = useState(''), [file, setFile] = useState<File | null>(null), [sendError, setSendError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [reportingId, setReportingId] = useState<number | null>(null), [reportedIds, setReportedIds] = useState<number[]>([]);
  const [blockTarget, setBlockTarget] = useState<Conversation | null>(null), [blockError, setBlockError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null), [deleteBusy, setDeleteBusy] = useState(false), [deleteError, setDeleteError] = useState<string | null>(null);
  const [blockMode, setBlockMode] = useState<'BLOCK' | 'UNBLOCK'>('BLOCK'), [blockScope, setBlockScope] = useState<BlockScope>('ALL'), [blockReason, setBlockReason] = useState(''), [blockBusy, setBlockBusy] = useState(false);
  const [dialog, setDialog] = useState<{ conversation: number; counter?: ChatOffer; price?: number } | null>(null);
  const startKey = useRef('');
  const actor = useRef(userId), selected = useRef(selectedId), log = useRef<HTMLDivElement>(null), editor = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null), atBottom = useRef(true), lastTop = useRef(0), lastRead = useRef(0), lastReadMark = useRef<string | null>(null), historyUnseen = useRef(new Map<number, string>()), seenTimers = useRef(new Map<number, number>()), restoreScroll = useRef<{ conversation: number; height: number; firstId: number } | null>(null);
  const focused = useRef(false);
  useLayoutEffect(() => { actor.current = userId; selected.current = selectedId; }, [userId, selectedId]);
  useEffect(() => () => { actor.current = 0; }, []);
  const list = listState?.owner === userId ? listState.data : null;
  const detail = detailState?.owner === userId && detailState.data.conversation.id === selectedId ? detailState.data : null;
  const validAction = useCallback((id: number, owner: number) => actor.current === owner && selected.current === id, []);
  useEffect(() => { const change = () => setOnline(navigator.onLine); window.addEventListener('online', change); window.addEventListener('offline', change); return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); }; }, []);
  useEffect(() => {
    setBlockTarget(null); setDeleteTarget(null); setDraft(''); setFile(null); setDialog(null); setNotice(null); setSendError(null); startKey.current = '';
  }, [userId]);
  useEffect(() => {
    if (!userId || compact || !isActive) return; let ignore = false, fetching = false; const controller = new AbortController(); setListLoading(true); setListError(null);
    const load = async () => { if (fetching) return; fetching = true; try { const data = await chatApi.list(filter, page, controller.signal); if (!ignore) { setListState({ owner: userId, data }); setListError(null); } } catch (e: unknown) { if (!ignore) setListError(e instanceof Error ? e.message : 'Chưa tải được hộp thư.'); } finally { fetching = false; if (!ignore) setListLoading(false); } };
    void load(); const interval = window.setInterval(() => { if (!document.hidden && navigator.onLine) void load(); }, 5000);
    return () => { ignore = true; controller.abort(); window.clearInterval(interval); };
  }, [userId, filter, page, refresh, online, selectedId, compact, isActive]);
  useEffect(() => {
    if (!userId || !productId) { setStarting(false); return; } const signature = `${userId}:${productId}:${orderId ?? ''}`; if (startKey.current === signature) return;
    startKey.current = signature; let ignore = false; setStarting(true); setDetailError(null);
    chatApi.start(productId, orderId).then(data => { if (ignore || actor.current !== userId) return; setStarting(false); setDetailState({ owner: userId, data }); setFilter(''); setPage(0); const next = new URLSearchParams({ conversationId: String(data.conversation.id) }); if (params.get('offer') === '1') { next.set('offer', '1'); const price = params.get('offerPrice'); if (price) next.set('offerPrice', price); } setParams(next, { replace: true }); }).catch((e: unknown) => { if (!ignore) { startKey.current = ''; setDetailError(e instanceof Error ? e.message : 'Chưa mở được hội thoại.'); } }).finally(() => { if (!ignore) setStarting(false); });
    return () => { ignore = true; if (startKey.current === signature) startKey.current = ''; };
    // The URL product/order pair identifies this creation attempt. Switching to
    // conversationId replaces it after the server acknowledges the thread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, productId, orderId, refresh]);
  useEffect(() => {
    setDialog(null); setFile(selectedId ? files.current.get(selectedId) ?? null : null); setSendError(null); setNotice(null); setReportedIds([]); setReportingId(null); atBottom.current = true; lastTop.current = 0; lastRead.current = 0; lastReadMark.current = null; historyUnseen.current = new Map(); for (const timer of seenTimers.current.values()) window.clearTimeout(timer); seenTimers.current.clear(); restoreScroll.current = null; setDraft(selectedId ? drafts.current.get(selectedId) ?? '' : '');
  }, [selectedId, userId, isActive, drafts, files]);
  useEffect(() => {
    const sync = () => { setDraft(selectedId ? drafts.current.get(selectedId) ?? '' : ''); setFile(selectedId ? files.current.get(selectedId) ?? null : null); };
    sync(); window.addEventListener('og-chat-updated', sync);
    return () => window.removeEventListener('og-chat-updated', sync);
  }, [selectedId, memory, drafts, files]);
  useEffect(() => { window.addEventListener(OUTBOX_EVENT, refreshOutbox); return () => window.removeEventListener(OUTBOX_EVENT, refreshOutbox); }, []);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(null), 4000); return () => window.clearTimeout(timer); }, [notice]);
  useEffect(() => { if (detail) onReady?.(detail); }, [detail, onReady]);
  useEffect(() => { focused.current = false; }, [selectedId, isActive]);
  useEffect(() => { if (compact && isActive && detail && editor.current && !focused.current) { focused.current = true; editor.current.focus({ preventScroll: true }); } }, [compact, isActive, detail]);
  useEffect(() => {
    if (!userId || !selectedId || !isActive) { setDetailLoading(false); return; }
    let ignore = false, fetching = false, initial = true; const controller = new AbortController(); setDetailLoading(true); setDetailError(null);
    const load = async () => { if (fetching) return; fetching = true; try { const data = await chatApi.detail(selectedId, undefined, controller.signal); if (ignore) return; setDetailState(previous => { const same = previous?.owner === userId && previous.data.conversation.id === selectedId; const old = same ? previous.data.messages.items : []; return { owner: userId, data: { ...data, messages: { items: mergeMessagePage(old, data.messages), nextBefore: same ? previous.data.messages.nextBefore : data.messages.nextBefore, unseenIds: data.messages.unseenIds, latestFrom: data.messages.items[0]?.id } } }; }); setDetailError(null); setConnectionError(false); initial = false; } catch (e: unknown) { if (!ignore) { setConnectionError(true); if (initial) setDetailError(e instanceof Error ? e.message : 'Chưa tải được hội thoại.'); } } finally { fetching = false; if (!ignore) setDetailLoading(false); } };
    void load(); const interval = window.setInterval(() => { if (!document.hidden && navigator.onLine) void load(); }, 2500); const visible = () => { if (!document.hidden) void load(); }; document.addEventListener('visibilitychange', visible); window.addEventListener('og-chat-updated', visible);
    return () => { ignore = true; controller.abort(); window.clearInterval(interval); document.removeEventListener('visibilitychange', visible); window.removeEventListener('og-chat-updated', visible); };
  }, [userId, selectedId, refresh, online, isActive]);
  // Xác nhận đọc gắn với mốc đọc (readMark) của đúng lần tải đang hiển thị: gửi khi có tin mới hơn cursor, hoặc server còn báo
  // chưa đọc (ví dụ ảnh bị thu hồi rồi được KTV cho hiện lại mà không có tin mới). Mỗi mốc chỉ gửi một lần nên không lặp POST;
  // ảnh giao sau mốc vẫn chưa đọc tới lần tải kế tiếp (review PR #54).
  // Review cuối PR #54: xác nhận trang mới nhất gửi kèm phạm vi của trang (latestFrom); "còn ảnh cần xác nhận" lấy từ unseenIds của
  // chính trang đó chứ không từ tổng unread, nên ảnh giao lại nằm ngoài trang không bị xóa dấu và không gây POST lặp mỗi lần làm mới.
  const markRead = useCallback(() => { if (!detail || !isActive || document.hidden || !atBottom.current) return; const id = detail.messages.items.at(-1)?.id, mark = detail.readMark ?? null; if (!id) return; const unseen = detail.messages.unseenIds ? detail.messages.unseenIds.length > 0 : detail.conversation.unread > 0; const newer = id > lastRead.current, pending = unseen && mark !== null && mark !== lastReadMark.current; if (!newer && !pending) return; const conversation = detail.conversation.id, from = detail.messages.latestFrom; lastRead.current = Math.max(lastRead.current, id); lastReadMark.current = mark; void (mark ? chatApi.read(conversation, id, mark, from) : chatApi.read(conversation, id)).then(() => window.dispatchEvent(new Event('og-chat-updated'))).catch(() => { if (validAction(conversation, userId)) { lastRead.current = 0; lastReadMark.current = null; } }); }, [detail, userId, validAction, isActive]);
  // Ảnh giao muộn ở trang lịch sử: chỉ xác nhận khi ảnh thực sự nằm trong khung xem (tab hiện, hội thoại đang mở), mỗi ảnh một lần
  // với mốc đọc của chính lần tải trang chứa nó; lỗi mạng thì giữ lại để thử ở lần cuộn sau.
  const ackSeenHistory = useCallback(() => {
    const box = log.current; if (!detail || !isActive || document.hidden || !box || historyUnseen.current.size === 0) return;
    const view = box.getBoundingClientRect(), conversation = detail.conversation.id, owner = userId, pending = historyUnseen.current, timers = seenTimers.current;
    for (const id of [...pending.keys()]) {
      const node = box.querySelector('[data-message-id="' + id + '"]');
      if (!node || !imageSeenEnough(node, view)) { const timer = timers.get(id); if (timer !== undefined) { window.clearTimeout(timer); timers.delete(id); } continue; }
      if (timers.has(id)) continue;
      // Đạt ngưỡng: hẹn kiểm tra lại sau SEEN_DWELL_MS; cuộn lướt qua, ẩn tab hay đổi hội thoại thì không gửi.
      timers.set(id, window.setTimeout(() => {
        timers.delete(id);
        const current = log.current, mark = pending.get(id);
        if (mark === undefined || historyUnseen.current !== pending || !current || document.hidden || !validAction(conversation, owner)) return;
        const again = current.querySelector('[data-message-id="' + id + '"]');
        if (!again || !imageSeenEnough(again, current.getBoundingClientRect())) return;
        pending.delete(id);
        void chatApi.read(conversation, id, mark, id).then(() => window.dispatchEvent(new Event('og-chat-updated'))).catch(() => { if (validAction(conversation, owner) && historyUnseen.current === pending) pending.set(id, mark); });
      }, SEEN_DWELL_MS));
    }
  }, [detail, userId, validAction, isActive]);
  const newestMessageId = detail?.messages.items.at(-1)?.id;
  // Tin gửi xong được giữ tới khi máy chủ trả tin thật, nên không bao giờ hiện hai lần hay nháy mất.
  const outbox = selectedId ? outboxItems(memory, selectedId).filter(item => !item.messageId || item.messageId > (newestMessageId ?? 0)) : [];
  const outboxKey = outbox.map(item => item.id + item.status).join();
  useEffect(() => { if (log.current && atBottom.current) log.current.scrollTop = log.current.scrollHeight; }, [selectedId, newestMessageId, outboxKey]);
  useEffect(() => { if (selectedId && newestMessageId) for (const item of outboxItems(memory, selectedId)) if (item.messageId && item.messageId <= newestMessageId) removeFromOutbox(memory, selectedId, item.id); }, [memory, selectedId, newestMessageId, outboxKey]);
  useEffect(() => { markRead(); }, [markRead]);
  // Khôi phục vị trí cuộn sau "Xem tin cũ hơn" ngay khi DOM có trang cũ, trước khi vẽ và trước mọi useEffect (kể cả ackSeenHistory),
  // nên lần kiểm tra "đã xem" không bao giờ thấy trang cũ tạm nằm ở đầu khung (trước đây dùng requestAnimationFrame, có thể bị trễ).
  useLayoutEffect(() => { const restore = restoreScroll.current, box = log.current; if (!restore || !box || detail?.conversation.id !== restore.conversation || !detail.messages.items.some(m => m.id === restore.firstId)) return; restoreScroll.current = null; box.scrollTop += box.scrollHeight - restore.height; }, [detail]);
  useEffect(() => { ackSeenHistory(); }, [ackSeenHistory]);
  // Ảnh tải xong khi đang nằm yên trong khung cũng phải được xét (sự kiện load không nổi bọt, nghe ở pha capture).
  useEffect(() => { const box = log.current; if (!box) return; const onLoad = () => { if (atBottom.current) box.scrollTop = box.scrollHeight; ackSeenHistory(); }; box.addEventListener('load', onLoad, true); return () => box.removeEventListener('load', onLoad, true); }, [ackSeenHistory]);
  useEffect(() => { const timers = seenTimers.current; return () => { for (const timer of timers.values()) window.clearTimeout(timer); timers.clear(); }; }, []);
  useEffect(() => { if (detail && params.get('offer') === '1' && detail.canOffer) { setDialog({ conversation: detail.conversation.id, price: Number(params.get('offerPrice')) || undefined }); const next = new URLSearchParams(params); next.delete('offer'); next.delete('offerPrice'); setParams(next, { replace: true }); } }, [detail, params, setParams]);
  const loadOlder = async () => { if (!detail?.messages.nextBefore || olderLoading) return; const id = detail.conversation.id, owner = userId, height = log.current?.scrollHeight ?? 0; setOlderLoading(true); try { const data = await chatApi.detail(id, detail.messages.nextBefore); if (!validAction(id, owner)) return; atBottom.current = false; const firstId = data.messages.items[0]?.id; restoreScroll.current = firstId === undefined ? null : { conversation: id, height, firstId }; if (data.readMark) for (const unseen of data.messages.unseenIds ?? []) historyUnseen.current.set(unseen, data.readMark); setDetailState(previous => { if (!previous || previous.owner !== owner || previous.data.conversation.id !== id) return previous; const cursor = previous.data.messages.nextBefore ?? undefined; return { owner, data: { ...previous.data, messages: { ...previous.data.messages, items: mergeMessagePage(previous.data.messages.items, data.messages, cursor), nextBefore: data.messages.nextBefore } } }; }); } catch (e: unknown) { setSendError(e instanceof Error ? e.message : 'Chưa tải được tin cũ.'); } finally { setOlderLoading(false); } };
  const send = () => {
    const text = draft.trim();
    if (!detail || !isActive || !detail.canSend || !online || (!text && !file)) return;
    const id = detail.conversation.id;
    drafts.current.delete(id); files.current.delete(id); setDraft(''); setFile(null); setSendError(null); atBottom.current = true;
    queueMessage(memory, id, text, file ?? undefined);
    editor.current?.focus();
  };
  const editFailed = (item: OutboxItem) => {
    if (!selectedId) return;
    const text = [item.text, draft].filter(part => part.trim()).join('\n');
    drafts.current.set(selectedId, text); setDraft(text);
    if (item.file) { files.current.set(selectedId, item.file); setFile(item.file); }
    removeFromOutbox(memory, selectedId, item.id);
    editor.current?.focus();
  };
  const refreshThread = () => { setRefresh(n => n + 1); window.dispatchEvent(new Event('og-chat-updated')); };
  const blockedByMe = (c: Conversation) => c.blockedByMe ?? (c.role === 'SELLER' && c.blocked);
  const openBlock = (c: Conversation, mode: 'BLOCK' | 'UNBLOCK') => { setBlockMode(mode); setBlockScope(c.myBlockScope ?? 'ALL'); setBlockReason(''); setBlockError(null); setBlockTarget(c); };
  const togglePin = async (c: Conversation) => {
    try { await chatApi.pin(c.id, !c.pinned); refreshThread(); }
    catch (e: unknown) { setNotice(e instanceof Error ? e.message : 'Chưa ghim được hội thoại.'); }
  };
  const deleteConversation = async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true); setDeleteError(null);
    try {
      await chatApi.clear(deleteTarget.id);
      drafts.current.delete(deleteTarget.id); files.current.delete(deleteTarget.id);
      // Tin đã gửi cũng phải bỏ, nếu không nó hiện lại khi mở hội thoại trống; tin đang gửi thì giữ vì sẽ tới sau mốc xóa.
      for (const item of outboxItems(memory, deleteTarget.id)) if (item.status !== 'sending') removeFromOutbox(memory, deleteTarget.id, item.id);
      setDeleteTarget(null);
      if (selected.current === deleteTarget.id) setParams({});
      refreshThread();
    } catch (e: unknown) { setDeleteError(e instanceof Error ? e.message : 'Chưa xóa được hội thoại.'); }
    finally { setDeleteBusy(false); }
  };
  const threadActions = (c: Conversation): ThreadAction[] => [
    { label: c.pinned ? 'Bỏ ghim' : 'Ghim', icon: 'pushpin', onSelect: () => void togglePin(c) },
    { label: blockedByMe(c) ? 'Đổi mức chặn' : 'Chặn', icon: 'ban', onSelect: () => openBlock(c, 'BLOCK') },
    ...(blockedByMe(c) ? [{ label: 'Bỏ chặn', icon: 'check' as const, onSelect: () => openBlock(c, 'UNBLOCK') }] : []),
    { label: 'Xóa hội thoại', icon: 'trash', onSelect: () => { setDeleteError(null); setDeleteTarget(c); } },
  ];
  const handleQuickBlock = async () => {
    if (!blockTarget || blockBusy) return;
    const partnerId = blockTarget.role === 'SELLER' ? blockTarget.buyerId : blockTarget.sellerId;
    setBlockBusy(true);
    setBlockError(null);
    try {
      if (blockMode === 'UNBLOCK') await chatApi.block(partnerId, false);
      else await chatApi.block(partnerId, true, blockReason.trim() || undefined, blockScope);
      setBlockTarget(null);
      setNotice(blockMode === 'UNBLOCK' ? `Đã bỏ chặn ${blockTarget.partnerName}.` : `Đã áp dụng ${blockScopeLabels[blockScope].toLowerCase()} với ${blockTarget.partnerName}.`);
      refreshThread();
    } catch (e: unknown) {
      setBlockError(e instanceof Error ? e.message : 'Chưa cập nhật được quan hệ chặn.');
    } finally {
      setBlockBusy(false);
    }
  };
  const offers = new Map(detail?.offers.map(o => [o.id, o]) ?? []);
  const activeAcceptedOffer = useMemo(() => {
    if (!detail || detail.conversation.role !== 'BUYER') return null;
    return [...detail.offers].reverse().find(o => o.status === 'ACCEPTED' && o.orderId === null) ?? null;
  }, [detail]);
  const hasMaskedMessage = useMemo(() => {
    return detail?.messages.items.some(m => m.moderationStatus === 'MASKED' || m.content.includes('***')) ?? false;
  }, [detail]);
  // Cảnh báo thu gọn thành biểu tượng; chat nhanh và màn hẹp thu gọn sẵn. Cảnh báo có nội dung mới sẽ mở lại.
  const noticeKey = detail && (hasMaskedMessage || detail.restrictionReason) ? `${detail.conversation.id}:${hasMaskedMessage}:${detail.restrictionReason ?? ''}` : null;
  const noticeOpen = noticeKey !== null && (memory.notices.get(noticeKey) ?? !(compact || window.matchMedia?.('(max-width: 800px)').matches));
  const toggleNotices = (open: boolean) => { if (noticeKey) { memory.notices.set(noticeKey, open); refreshOutbox(); } };
  const noticeToggle = noticeKey && !noticeOpen && <button type="button" className="og-chat-notice-toggle" aria-label="Xem cảnh báo" title="Xem cảnh báo" onClick={() => toggleNotices(true)}><Icon name="alert" size={18} /></button>;
  return <section className={"og-chat-page" + (compact ? " og-chat-page--compact" : "")}><h1 className="og-chat-accessible-title">Tin nhắn</h1>
    <div className={'og-chat-workspace' + (selectedId ? ' og-chat-workspace--selected' : '')}><aside className="og-chat-inbox" aria-label="Hộp thư" hidden={compact}><form className="og-chat-search" onSubmit={e => { e.preventDefault(); setFilter(query); setPage(0); }}><div className="og-chat-search-head"><label htmlFor="chat-search">Tìm hội thoại</label>{isCustomer && <Link className="og-chat-blocked-link" to="/blocked">Danh sách chặn</Link>}</div><div className="og-chat-search-row"><input id="chat-search" type="search" maxLength={100} placeholder="Tên món đồ..." value={query} onChange={e => setQuery(e.target.value)} /><button className="og-button og-button--outline">Tìm</button></div></form><div className="og-chat-inbox-meta"><strong>{list?.total ?? 0} hội thoại</strong><span>{!online ? 'Đang ngoại tuyến' : connectionError ? 'Đang kết nối lại...' : `${list?.unread ?? 0} chưa đọc`}</span></div>
      {listLoading && !list ? <p role="status" className="og-chat-empty">Đang tải hộp thư...</p> : listError && !list ? <div className="og-chat-empty"><Alert type="danger">{listError}</Alert><button className="og-button og-button--outline" onClick={refreshThread}>Thử lại</button></div> : !list?.items.length ? <div className="og-chat-empty"><h3>{filter ? 'Không có hội thoại phù hợp' : 'Bắt đầu cuộc trò chuyện'}</h3><p>Mở một món đồ và chọn nhắn tin để hỏi người bán.</p><Link to="/marketplace" className="og-button og-button--outline">Khám phá món đồ</Link></div> : <ul className="og-chat-threads">{list.items.map(c => <li key={c.id} className={selectedId === c.id ? 'og-chat-thread-item og-chat-thread-item--selected' : 'og-chat-thread-item'}><button className={'og-chat-thread' + (selectedId === c.id ? ' og-chat-thread--selected' : '')} aria-current={selectedId === c.id} aria-label={'Mở hội thoại với ' + c.partnerName + ': ' + c.title} onClick={() => setParams({ conversationId: String(c.id) })}><ChatAvatar name={c.partnerName} url={c.partnerAvatarUrl} /><span className="og-chat-thread-body"><strong>{c.pinned && <><Icon name="pushpin" size={14} className="og-chat-pinned" /><span className="og-sr-only">Đã ghim: </span></>}{c.partnerName}</strong><span>{c.title}</span><small>{c.preview || 'Chưa có tin nhắn'}{c.blocked ? ' · Có quan hệ chặn' : ''}</small></span><span className="og-chat-thread-side"><time>{new Date(c.lastActivity).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}</time>{c.unread > 0 && <b aria-label={c.unread + ' tin chưa đọc'}>{c.unread > 99 ? '99+' : c.unread}</b>}</span></button>{isCustomer && <ThreadMenu label={`Tùy chọn hội thoại với ${c.partnerName}: ${c.title}`} actions={threadActions(c)} />}</li>)}</ul>}
      {list && list.total > list.size && <nav className="og-chat-pagination" aria-label="Trang hộp thư"><button className="og-button og-button--ghost" disabled={page === 0 || listLoading} onClick={() => setPage(n => n - 1)}>Trước</button><span>{page + 1}/{Math.ceil(list.total / list.size)}</span><button className="og-button og-button--ghost" disabled={(page + 1) * list.size >= list.total || listLoading} onClick={() => setPage(n => n + 1)}>Sau</button></nav>}
    </aside><div className="og-chat-conversation" aria-label="Hội thoại được chọn" aria-busy={detailLoading || starting}>
      {starting || detailLoading && !detail ? <div role="status" className="og-chat-welcome">Đang mở hội thoại...</div> : detailError && !detail ? <div className="og-chat-welcome"><Alert type="danger">{detailError}</Alert><button className="og-button og-button--outline" onClick={refreshThread}>Thử lại</button><button className="og-button og-button--ghost" onClick={() => setParams({})}>Về hộp thư</button></div> : !detail ? <div className="og-chat-welcome"><Icon name="message" size={42} /><h2>Chọn cuộc trò chuyện</h2><p>Hỏi rõ tình trạng món đồ và thương lượng ngay trong hội thoại.</p><small>Chỉ người tham gia được xem lịch sử riêng.</small></div> : <>
        <header className="og-chat-conversation-header">
          <button type="button" className="og-button og-button--ghost og-chat-back" aria-label="Về danh sách hội thoại" onClick={() => setParams({})}><Icon name="back" size={20} /></button>
          <ChatAvatar name={detail.conversation.partnerName} url={detail.conversation.partnerAvatarUrl} />
          <div><h2>{detail.conversation.partnerName}</h2><span>{detail.conversation.role === 'SELLER' ? 'Người mua' : 'Người bán'}</span></div>
          {!compact && noticeToggle}
        </header>
        <div className="og-chat-product">
          {detail.conversation.thumbnail && <img src={detail.conversation.thumbnail} alt="" />}
          <div className="og-chat-product-info">
            <Link to={'/products/' + detail.conversation.productId}>{detail.conversation.title}</Link>
            {activeAcceptedOffer ? (
              <div className="og-chat-product-pricing">
                <span className="og-chat-agreed-price">{money(activeAcceptedOffer.price)}</span>
                <span className="og-chat-agreed-badge">Giá đã thỏa thuận</span>
                <del className="og-chat-listed-price">{money(detail.product.price)}</del>
              </div>
            ) : (
              <span>{money(detail.product.price)} · {statusLabels[detail.product.status] || 'Không mở bán'}</span>
            )}
            <small>{detail.product.returnAllowed ? 'Có chính sách trả hàng' : 'Đối chiếu chính sách trả hàng trước khi mua'}</small>
          </div>
          <div className="og-chat-product-actions">
            {compact && noticeToggle}
            {activeAcceptedOffer && detail.conversation.role === 'BUYER' && activeAcceptedOffer.canCheckout && (
              <Link
                to={`/checkout?productId=${detail.conversation.productId}&offerId=${activeAcceptedOffer.id}`}
                className="og-button og-button--primary og-chat-checkout-btn"
              >
                Mua ngay
              </Link>
            )}
            {detail.conversation.role === 'BUYER' && (
              <button
                className={`og-button ${activeAcceptedOffer ? 'og-button--outline' : 'og-button--primary'}`}
                disabled={!detail.canOffer}
                onClick={() => setDialog({ conversation: detail.conversation.id })}
              >
                {activeAcceptedOffer ? 'Thương lượng lại' : 'Trả giá'}
              </button>
            )}
          </div>
        </div>
        {noticeOpen && <div className="og-chat-notices" role="note" aria-label="Cảnh báo trong hội thoại">
          <Icon name="shield" size={18} />
          <div>
            {hasMaskedMessage && <p><strong>Cảnh báo an toàn:</strong> Đừng đưa số điện thoại hay chuyển tiền ngoài O.G Shop.</p>}
            {detail.restrictionReason && <p>{detail.restrictionReason} {detail.canSend ? <Link to={'/products/' + detail.conversation.productId}>Xem tình trạng món đồ</Link> : <Link to="/account/status">Xem tình trạng và hồ sơ cũ</Link>}</p>}
          </div>
          <button type="button" className="og-chat-icon-button" aria-label="Thu gọn cảnh báo" title="Thu gọn" onClick={() => toggleNotices(false)}><Icon name="close" size={16} /></button>
        </div>}
        <div className="og-chat-log" role="log" aria-label="Lịch sử tin nhắn" aria-live="polite" ref={log} onScroll={() => { if (log.current) { const { scrollTop, scrollHeight, clientHeight } = log.current; /* Ảnh tải xong làm nội dung dài ra không tính là người dùng cuộn lên. */ atBottom.current = scrollHeight - scrollTop - clientHeight < 90 || (atBottom.current && scrollTop >= lastTop.current); lastTop.current = scrollTop; markRead(); ackSeenHistory(); } }}>
          {detail.messages.nextBefore && <div className="og-chat-load-older"><button className="og-button og-button--outline" disabled={olderLoading} onClick={() => void loadOlder()}>{olderLoading ? 'Đang tải...' : 'Xem tin cũ hơn'}</button></div>}
          {!detail.messages.items.length && !outbox.length && <div className="og-chat-empty"><h3>Chào {detail.conversation.partnerName}</h3><p>Hỏi về tình trạng, phụ kiện hoặc cách nhận món đồ để giao dịch rõ ràng hơn.</p></div>}
          {detail.messages.items.map(m => {
            const mine = m.senderId === userId;
            const offer = m.offerId ? offers.get(m.offerId) : null;
            const isMasked = m.moderationStatus === 'MASKED' || m.content.includes('***');
            return (
              <div key={m.id} data-message-id={m.id} className={'og-chat-message' + (mine ? ' og-chat-message--mine' : '') + (m.type === 'SYSTEM' ? ' og-chat-message--system' : '')}>
                <div className="og-chat-bubble-container">
                  <div className="og-chat-bubble">
                    {offer ? <OfferCard offer={offer} productId={detail.conversation.productId} sellerView={detail.conversation.role === 'SELLER'} onCounter={o => setDialog({ conversation: detail.conversation.id, counter: o })} onChanged={refreshThread} /> : m.type === 'IMAGE' || m.type === 'VIDEO' ? <><PrivateAttachment message={m} userId={userId} />{m.content && <p>{m.content}</p>}</> : <p>{m.content}</p>}
                  </div>
                  {isMasked && <span className="og-chat-masked-badge">Đã ẩn thông tin liên hệ</span>}
                  {mine && m.scanStatus === 'PENDING' && <span className="og-chat-scan-status" role="status">Đang kiểm tra ảnh. Đối tác sẽ thấy ảnh sau khi kiểm tra xong.</span>}
                  {mine && m.scanStatus === 'BLOCKED' && <span className="og-chat-scan-status og-chat-scan-status--blocked">Ảnh không hiển thị cho đối tác do nghi vi phạm chính sách trao đổi. Hồ sơ đã chuyển kiểm duyệt viên xem xét.</span>}
                </div>
                <small>
                  {mine ? 'Bạn' : m.type === 'SYSTEM' ? 'Cập nhật' : detail.conversation.partnerName} · {new Date(m.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{mine && m.id <= detail.peerReadMessageId ? ' · Đã xem' : ''}
                  {!mine && m.type !== 'SYSTEM' && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="og-chat-report-btn og-link-button"
                        disabled={reportedIds.includes(m.id)}
                        onClick={() => setReportingId(m.id)}
                        aria-label={`Báo cáo tin nhắn #${m.id}`}
                      >
                        {reportedIds.includes(m.id) ? 'Đã báo cáo' : 'Báo cáo'}
                      </button>
                    </>
                  )}
                </small>
              </div>
            );
          })}
          {outbox.map(item => <OutboxMessage key={item.id} item={item} onRetry={() => { atBottom.current = true; retryMessage(memory, detail.conversation.id, item.id); }} onEdit={() => editFailed(item)} onRemove={() => removeFromOutbox(memory, detail.conversation.id, item.id)} />)}
        </div>
        <div className="og-chat-composer">{!online && <Alert type="warning">Bạn đang ngoại tuyến. Bản soạn vẫn ở đây để gửi lại khi có kết nối.</Alert>}{sendError && <div className="og-chat-error" role="alert"><span>{sendError}</span><button type="button" className="og-chat-icon-button" aria-label="Đóng thông báo lỗi" onClick={() => setSendError(null)}><Icon name="close" size={16} /></button></div>}
          {file && <div className="og-chat-selected-file"><span>{file.name} · {(file.size / 1048576).toFixed(2)} MB</span><button className="og-button og-button--ghost" onClick={() => { files.current.delete(detail.conversation.id); setFile(null); }} aria-label="Bỏ tệp đính kèm"><Icon name="close" size={16} /></button></div>}
          <form onSubmit={e => { e.preventDefault(); send(); }}><input type="file" ref={picker} hidden accept="image/jpeg,image/png,image/webp,video/mp4" onChange={e => { const chosen = e.target.files?.[0]; if (chosen) { const problem = attachmentProblem(chosen, detail.quota, outbox); setSendError(problem); if (!problem) { files.current.set(detail.conversation.id, chosen); setFile(chosen); } } e.target.value = ''; }} /><button type="button" className="og-button og-button--outline og-chat-attach" disabled={!detail.canSend || !online} onClick={() => picker.current?.click()} aria-label="Đính kèm ảnh hoặc video"><Icon name="image" size={19} /></button><label className="og-chat-editor"><span className="og-sr-only">Soạn tin nhắn</span><textarea ref={editor} rows={2} maxLength={MAX_TEXT} placeholder={detail.canSend ? 'Nhắn về món đồ...' : 'Chỉ xem lịch sử trong tình trạng hiện tại'} value={draft} onChange={e => { setDraft(e.target.value); drafts.current.set(detail.conversation.id, e.target.value); }} disabled={!detail.canSend} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} /></label><button className="og-button og-button--primary" disabled={!detail.canSend || !online || (!draft.trim() && !file)}>Gửi</button></form>
          {draft.length >= TEXT_WARNING && <p className="og-chat-length" role="status">{draft.length >= MAX_TEXT ? `Đã đạt tối đa ${MAX_TEXT} ký tự.` : `Còn ${MAX_TEXT - draft.length} ký tự.`}</p>}
        </div>
      </>}
    </div>{notice && <div role="status" className="og-chat-toast"><span>{notice}</span><button type="button" className="og-chat-icon-button" aria-label="Đóng thông báo" onClick={() => setNotice(null)}><Icon name="close" size={16} /></button></div>}</div>
    {detail && dialog?.conversation === detail.conversation.id && createPortal(<OfferDialog detail={detail} counter={dialog.counter} initialPrice={dialog.price} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshThread(); }} />, document.body)}
    {detail && reportingId !== null && createPortal(<ReportMessageDialog key={reportingId} conversation={detail.conversation} messageId={reportingId} onReported={() => setReportedIds(previous => [...previous, reportingId])} onClose={message => { setReportingId(null); if (message) setNotice(message); }} onBlocked={message => { setReportingId(null); setNotice(message); refreshThread(); }} />, document.body)}
    {deleteTarget && createPortal(<ConfirmDialog isOpen variant="danger" title={`Xóa hội thoại với ${deleteTarget.partnerName}?`} isLoading={deleteBusy} confirmText="Xóa hội thoại" cancelText="Hủy"
      message={<><p>Bạn sẽ không xem lại được các tin hiện có. {deleteTarget.partnerName} vẫn giữ lịch sử của họ. Khi có tin mới, hội thoại sẽ hiện lại.</p>{deleteError && <Alert type="danger">{deleteError}</Alert>}</>}
      onConfirm={() => void deleteConversation()} onCancel={() => { if (!deleteBusy) setDeleteTarget(null); }} />, document.body)}
    {blockTarget && createPortal(
      <ConfirmDialog
        isOpen
        title={blockMode === 'UNBLOCK' ? `Bỏ chặn ${blockTarget.partnerName}` : `Chặn ${blockTarget.partnerName}`}
        message={<>
          {blockMode === 'UNBLOCK' ? (
            <p>Bỏ chặn <strong>{blockTarget.partnerName}</strong> để cho phép tương tác mới trở lại (nếu bên kia không còn chặn bạn)?</p>
          ) : (
            <>
              <BlockScopeOptions value={blockScope} disabled={blockBusy} onChange={setBlockScope} />
              <label className="og-block-reason-label">
                Ghi chú cho riêng bạn
                <textarea className="og-input" maxLength={500} rows={2} value={blockReason} onChange={e => setBlockReason(e.target.value)} disabled={blockBusy} />
              </label>
            </>
          )}
          {blockError && <Alert type="danger">{blockError}</Alert>}
        </>}
        isLoading={blockBusy}
        confirmText={blockMode === 'UNBLOCK' ? 'Xác nhận bỏ chặn' : 'Xác nhận chặn'}
        onConfirm={() => void handleQuickBlock()}
        onCancel={() => { if (!blockBusy) setBlockTarget(null); }}
      />,
      document.body
    )}
  </section>;
}
