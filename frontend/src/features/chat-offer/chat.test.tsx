import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OfferDialog } from './OfferDialog';
import { OfferCard } from './OfferCard';
import { PrivateAttachment } from './PrivateAttachment';
import { MessagesPage } from '../../pages/MessagesPage';
import { BlockedBuyersPage } from '../../pages/BlockedBuyersPage';
import { ConfirmDialog } from '../../shared/components/Dialog/ConfirmDialog';
import { chatApi, ChatApiError, type ChatDetail, type ChatOffer, type ChatMessage } from './chatApi';
import { notificationTarget } from '../notifications/notificationApi';
const actor = vi.hoisted(() => ({ userId: 1, roles: ['BUYER'] }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: actor }) }));
vi.mock('./chatApi', async original => ({ ...await original<typeof import('./chatApi')>(), chatApi: { list: vi.fn(), detail: vi.fn(), start: vi.fn(), send: vi.fn(), media: vi.fn(), read: vi.fn(), propose: vi.fn(), decide: vi.fn(), mediaBlob: vi.fn(), blocks: vi.fn(), searchBuyers: vi.fn(), block: vi.fn(), reportMessage: vi.fn(), pin: vi.fn(), clear: vi.fn() } }));
const offer: ChatOffer = { id: 9, conversationId: 3, proposerId: 1, parentId: null, price: 80000, status: 'PENDING', createdAt: '2026-10-12T01:00:00Z', expiresAt: null, respondedAt: null, respondedBy: null, version: 2, productVersion: 7, orderId: null, buyerFee: 0, sellerFee: 8000, allowedActions: ['ACCEPT', 'COUNTER', 'REJECT'], canCheckout: false };
const detail: ChatDetail = { conversation: { id: 3, buyerId: 1, sellerId: 2, productId: 10, title: 'Máy ảnh', thumbnail: null, partnerName: 'Lan', role: 'BUYER', lastActivity: '2026-10-12T01:00:00Z', preview: '', unread: 0, blocked: false }, product: { id: 10, sellerId: 2, title: 'Máy ảnh', price: 100000, thumbnail: null, status: 'ACTIVE', version: 7, revisionId: 10, available: 1, returnAllowed: true, requiresEkyc: false, deleted: false }, messages: { items: [], nextBefore: null }, offers: [], peerReadMessageId: 0, canSend: true, canOffer: true, restrictionReason: null, quota: { images: 0, videos: 0, bytes: 0, maxImages: 5, maxVideos: 1, maxBytes: 47185920, date: '2026-10-12' }, serverTime: '2026-10-12T01:00:00Z' };
const image: ChatMessage = { id: 5, senderId: 2, type: 'IMAGE', content: '', createdAt: detail.serverTime, replyTo: null, offerId: null, media: { mime: 'image/png', bytes: 100, duration: null, available: true } };
beforeEach(() => { vi.resetAllMocks(); actor.userId = 1; actor.roles = ['BUYER']; vi.mocked(chatApi.list).mockResolvedValue({ items: [detail.conversation], page: 0, size: 20, total: 1, unread: 0 }); vi.mocked(chatApi.detail).mockResolvedValue(detail); vi.mocked(chatApi.read).mockResolvedValue(); vi.mocked(chatApi.blocks).mockResolvedValue([]); vi.mocked(chatApi.searchBuyers).mockResolvedValue([]); vi.mocked(chatApi.block).mockResolvedValue([]); });
describe('Negotiation and private chat', () => {
  it('opens a product conversation and clears its creation spinner after URL replacement', async () => {
    vi.mocked(chatApi.start).mockResolvedValue(detail);
    render(<MemoryRouter initialEntries={['/messages?productId=10']}><MessagesPage /></MemoryRouter>);
    expect(await screen.findByRole('textbox', { name: 'Soạn tin nhắn' })).toBeEnabled();
    expect(screen.queryByText('Đang mở hội thoại...')).not.toBeInTheDocument();
    expect(chatApi.start).toHaveBeenCalledWith(10, undefined);
  });
  it('blocks an offer above the listed price before calling the server and accepts the listed price itself', async () => {
    vi.mocked(chatApi.propose).mockResolvedValue(offer);
    render(<OfferDialog detail={detail} onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Giá bạn đề nghị (đồng)'), { target: { value: '100001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
    expect((await screen.findAllByText(/không được cao hơn giá niêm yết/)).length).toBeGreaterThan(0);
    expect(chatApi.propose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Giá bạn đề nghị (đồng)'), { target: { value: '100000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
    await waitFor(() => expect(chatApi.propose).toHaveBeenCalledTimes(1));
  });
  it('keeps the same proposal command on retry and changes it for a changed price', async () => {
    vi.mocked(chatApi.propose).mockRejectedValue(new Error('Mất kết nối'));
    render(<OfferDialog detail={detail} onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' })); await screen.findByText('Mất kết nối');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' })); await waitFor(() => expect(chatApi.propose).toHaveBeenCalledTimes(2));
    expect(vi.mocked(chatApi.propose).mock.calls[0][1].clientId).toBe(vi.mocked(chatApi.propose).mock.calls[1][1].clientId);
    fireEvent.change(screen.getByLabelText('Giá bạn đề nghị (đồng)'), { target: { value: '85000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' })); await waitFor(() => expect(chatApi.propose).toHaveBeenCalledTimes(3));
    expect(vi.mocked(chatApi.propose).mock.calls[2][1].clientId).not.toBe(vi.mocked(chatApi.propose).mock.calls[0][1].clientId);
  });
  it('sends the offer version once during double confirmation and keeps retry identity', async () => {
    vi.mocked(chatApi.decide).mockRejectedValue(new Error('Chưa ghi nhận'));
    render(<MemoryRouter><OfferCard offer={offer} productId={10} sellerView onCounter={vi.fn()} onChanged={vi.fn()} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Chấp nhận giá' })); fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' })); fireEvent.click(screen.getByRole('button', { name: 'Đang ghi nhận...' }));
    await screen.findByText('Chưa ghi nhận'); expect(chatApi.decide).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' })); await waitFor(() => expect(chatApi.decide).toHaveBeenCalledTimes(2));
    expect(vi.mocked(chatApi.decide).mock.calls[0][1]).toEqual(vi.mocked(chatApi.decide).mock.calls[1][1]);
    expect(vi.mocked(chatApi.decide).mock.calls[0][1].expectedVersion).toBe(2);
  });
  it('renders only server-authorized actions and accepted checkout source', () => {
    const { rerender } = render(<MemoryRouter><OfferCard offer={{ ...offer, allowedActions: [] }} productId={10} sellerView onCounter={vi.fn()} onChanged={vi.fn()} /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Chấp nhận giá' })).not.toBeInTheDocument();
    rerender(<MemoryRouter><OfferCard offer={{ ...offer, status: 'ACCEPTED', allowedActions: [], canCheckout: true }} productId={10} sellerView={false} onCounter={vi.fn()} onChanged={vi.fn()} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Đặt mua theo giá này' })).toHaveAttribute('href', '/checkout?productId=10&offerId=9');
  });
  // TASK-0149: trạng thái thay thế/hết hiệu lực và thông báo thay đề nghị đang chờ.
  it('shows superseded and voided offers with their reason and no actions', () => {
    const { rerender } = render(<MemoryRouter><OfferCard offer={{ ...offer, status: 'SUPERSEDED', closedReason: 'SUPERSEDED_BY_NEW_OFFER', allowedActions: [] }} productId={10} sellerView={false} onCounter={vi.fn()} onChanged={vi.fn()} /></MemoryRouter>);
    expect(screen.getByText('Đã được thay')).toBeInTheDocument();
    expect(screen.getByText('Đã có đề nghị mới thay cho đề nghị này.')).toBeInTheDocument();
    rerender(<MemoryRouter><OfferCard offer={{ ...offer, status: 'VOIDED', closedReason: 'LISTING_CHANGED', allowedActions: [] }} productId={10} sellerView={false} onCounter={vi.fn()} onChanged={vi.fn()} /></MemoryRouter>);
    expect(screen.getByText('Hết hiệu lực')).toBeInTheDocument();
    expect(screen.getByText(/thay đổi nội dung tin/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đặt mua theo giá này' })).not.toBeInTheDocument();
  });
  it('warns that a new proposal replaces the pending one', () => {
    render(<OfferDialog detail={{ ...detail, offers: [offer] }} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByText(/đang chờ phản hồi sẽ được thay bằng đề nghị mới này/)).toBeInTheDocument();
  });
  it('keeps a failed message in the log and retries it with the same command', async () => {
    vi.mocked(chatApi.send).mockRejectedValue(new Error('Chưa gửi được'));
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    const editor = await screen.findByRole('textbox', { name: 'Soạn tin nhắn' }); fireEvent.change(editor, { target: { value: 'Còn phụ kiện không?' } }); fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    await screen.findByText('Chưa gửi được'); expect(editor).toHaveValue(''); expect(screen.getByText('Còn phụ kiện không?')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Gửi lại' }));
    await waitFor(() => expect(chatApi.send).toHaveBeenCalledTimes(2)); expect(vi.mocked(chatApi.send).mock.calls[0]).toEqual(vi.mocked(chatApi.send).mock.calls[1]);
  });
  it('uses authenticated blobs, retries failed loads, and revokes URLs', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:private-qa'), revokeObjectURL: vi.fn() }));
    vi.mocked(chatApi.mediaBlob).mockRejectedValueOnce(new Error('Chưa tải được')).mockResolvedValue(new Blob(['image']));
    const { unmount } = render(<PrivateAttachment message={image} userId={1} />); await screen.findByText('Chưa tải được'); fireEvent.click(screen.getByRole('button', { name: 'Tải lại tệp' }));
    expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toHaveAttribute('src', 'blob:private-qa'); unmount(); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private-qa');
  });
  it('never fetches expired attachments', () => {
    render(<PrivateAttachment message={{ ...image, media: { ...image.media!, available: false } }} userId={1} />); expect(screen.getByText('Tệp không còn khả dụng')).toBeInTheDocument(); expect(chatApi.mediaBlob).not.toHaveBeenCalled();
  });
  it('routes conversation notifications only to customer participants', () => {
    const notice = { id: 1, type: 'CHAT_MESSAGE', title: 'Tin mới', content: 'Tin mới', read: false, createdAt: detail.serverTime, destination: 'CONVERSATION' as const, productId: null, conversationId: 3 };
    expect(notificationTarget(notice, ['BUYER'])).toBe('/messages?conversationId=3'); expect(notificationTarget(notice, ['KTV'])).toBeNull();
  });
  it('traps confirmation focus and restores it without resetting on rerender', () => {
    const cancel = vi.fn(); render(<button>Trigger</button>); const trigger = screen.getByRole('button', { name: 'Trigger' }); trigger.focus();
    const { rerender, unmount } = render(<ConfirmDialog isOpen title="Chặn" message="QA" onConfirm={vi.fn()} onCancel={cancel} />);
    const first = screen.getByRole('button', { name: 'Hủy bỏ' }), last = screen.getByRole('button', { name: 'Xác nhận' }); expect(first).toHaveFocus(); last.focus(); fireEvent.keyDown(last, { key: 'Tab' }); expect(first).toHaveFocus();
    last.focus(); rerender(<ConfirmDialog isOpen title="Chặn" message="QA updated" onConfirm={vi.fn()} onCancel={cancel} />); expect(last).toHaveFocus(); fireEvent.keyDown(last, { key: 'Escape' }); expect(cancel).toHaveBeenCalledOnce(); unmount(); expect(trigger).toHaveFocus();
  });
  it('displays safety banner and masked badge when a message is flagged with MASKED moderationStatus', async () => {
    const maskedMessage: ChatMessage = { id: 11, senderId: 2, type: 'TEXT', content: 'Alo số em *** nha', createdAt: detail.serverTime, replyTo: null, offerId: null, media: null, moderationStatus: 'MASKED', violationType: 'PHONE_LEAK' };
    const detailWithMasked: ChatDetail = { ...detail, messages: { items: [maskedMessage], nextBefore: null } };
    vi.mocked(chatApi.detail).mockResolvedValue(detailWithMasked);
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    expect(await screen.findByText(/Cảnh báo an toàn:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn cảnh báo' }));
    expect(screen.queryByText(/Cảnh báo an toàn:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem cảnh báo' }));
    expect(screen.getByText(/Cảnh báo an toàn:/)).toBeInTheDocument();
    expect(screen.getByText('Đã ẩn thông tin liên hệ')).toBeInTheDocument();
    expect(screen.getByText('Alo số em *** nha')).toBeInTheDocument();
  });

  it('tells the sender when an image is waiting for the scan agent or was blocked (TASK-0150)', async () => {
    const base: ChatMessage = { id: 21, senderId: 1, type: 'IMAGE', content: 'Đã gửi ảnh.', createdAt: detail.serverTime, replyTo: null, offerId: null, media: { mime: 'image/png', bytes: 68, duration: null, available: false } };
    vi.mocked(chatApi.detail).mockResolvedValue({ ...detail, messages: { items: [{ ...base, scanStatus: 'PENDING' }, { ...base, id: 22, scanStatus: 'BLOCKED' }, { ...base, id: 23, senderId: 2, scanStatus: null }], nextBefore: null } });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    expect(await screen.findByText(/Đang kiểm tra ảnh\. Đối tác sẽ thấy ảnh sau khi kiểm tra xong\./)).toBeInTheDocument();
    expect(screen.getByText(/Ảnh không hiển thị cho đối tác do nghi vi phạm/)).toBeInTheDocument();
    expect(screen.getAllByText(/Đang kiểm tra ảnh|Ảnh không hiển thị cho đối tác/)).toHaveLength(2);
  });

  it('removes a loaded partner image, its blob and open lightbox once the server revokes it (review PR #54)', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:review54-image'), revokeObjectURL: vi.fn() }));
    vi.mocked(chatApi.mediaBlob).mockResolvedValue(new Blob(['image']));
    const partnerImage: ChatMessage = { id: 30, senderId: 2, type: 'IMAGE', content: '', createdAt: detail.serverTime, replyTo: null, offerId: null, media: { mime: 'image/png', bytes: 68, duration: null, available: true } };
    const text: ChatMessage = { ...partnerImage, id: 31, type: 'TEXT', content: 'Ảnh hộp máy đây', media: null };
    vi.mocked(chatApi.detail).mockResolvedValue({ ...detail, messages: { items: [partnerImage, text], nextBefore: null } });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toHaveAttribute('src', 'blob:review54-image');
    fireEvent.click(screen.getByRole('button', { name: 'Mở hình ảnh trong hội thoại' }));
    expect(screen.getByRole('dialog', { name: 'Xem tệp đa phương tiện' })).toBeInTheDocument();

    vi.mocked(chatApi.detail).mockResolvedValue({ ...detail, messages: { items: [text], nextBefore: null, revokedIds: [30] } });
    window.dispatchEvent(new Event('og-chat-updated'));
    await waitFor(() => expect(screen.queryByAltText('Hình ảnh được gửi trong hội thoại')).not.toBeInTheDocument());
    expect(document.querySelector('img[src="blob:review54-image"]')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Xem tệp đa phương tiện' })).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:review54-image');
    expect(screen.getByText('Ảnh hộp máy đây')).toBeInTheDocument();
  });

  it('re-acknowledges with the new read mark when a revoked image is released without a new message (re-review PR #54)', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:rereview54'), revokeObjectURL: vi.fn() }));
    vi.mocked(chatApi.mediaBlob).mockResolvedValue(new Blob(['image']));
    const partnerImage: ChatMessage = { id: 30, senderId: 2, type: 'IMAGE', content: '', createdAt: detail.serverTime, replyTo: null, offerId: null, media: { mime: 'image/png', bytes: 68, duration: null, available: true } };
    const text: ChatMessage = { ...partnerImage, id: 31, type: 'TEXT', content: 'Ảnh hộp máy đây', media: null };
    const page = (items: ChatMessage[], unread: number, readMark: string, revokedIds: number[] = [], unseenIds: number[] = []): ChatDetail => ({ ...detail, conversation: { ...detail.conversation, unread }, messages: { items, nextBefore: null, revokedIds, unseenIds }, readMark });
    vi.mocked(chatApi.detail).mockResolvedValue(page([partnerImage, text], 2, 'mark-1'));
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    await waitFor(() => expect(chatApi.read).toHaveBeenCalledWith(3, 31, 'mark-1', 30));
    vi.mocked(chatApi.detail).mockResolvedValue(page([partnerImage, text], 0, 'mark-2'));
    window.dispatchEvent(new Event('og-chat-updated'));
    await waitFor(() => expect(vi.mocked(chatApi.detail).mock.calls.length).toBeGreaterThan(2));

    // Agent chặn: ảnh bị thu hồi, không còn gì chưa đọc nên không gửi xác nhận.
    vi.mocked(chatApi.detail).mockResolvedValue(page([text], 0, 'mark-3', [30]));
    window.dispatchEvent(new Event('og-chat-updated'));
    await waitFor(() => expect(screen.queryByAltText('Hình ảnh được gửi trong hội thoại')).not.toBeInTheDocument());
    expect(chatApi.read).toHaveBeenCalledTimes(1);

    // KTV cho hiện lại: cùng tin mới nhất, cùng số lượng, nhưng trang báo ảnh chưa xem → gửi xác nhận với mốc + phạm vi của lần tải có ảnh.
    vi.mocked(chatApi.detail).mockResolvedValue(page([partnerImage, text], 1, 'mark-4', [], [30]));
    window.dispatchEvent(new Event('og-chat-updated'));
    expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();
    await waitFor(() => expect(chatApi.read).toHaveBeenLastCalledWith(3, 31, 'mark-4', 30));
    expect(chatApi.read).toHaveBeenCalledTimes(2);

    // Cùng mốc được tải lại (kể cả khi còn báo chưa đọc) không lặp POST.
    window.dispatchEvent(new Event('og-chat-updated'));
    window.dispatchEvent(new Event('og-chat-updated'));
    await waitFor(() => expect(vi.mocked(chatApi.detail).mock.calls.length).toBeGreaterThan(6));
    expect(chatApi.read).toHaveBeenCalledTimes(2);
  });

  it('does not acknowledge a released image while the tab is hidden, then does once it is visible (re-review PR #54)', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:rereview54-hidden'), revokeObjectURL: vi.fn() }));
    vi.mocked(chatApi.mediaBlob).mockResolvedValue(new Blob(['image']));
    const partnerImage: ChatMessage = { id: 30, senderId: 2, type: 'IMAGE', content: '', createdAt: detail.serverTime, replyTo: null, offerId: null, media: { mime: 'image/png', bytes: 68, duration: null, available: true } };
    const text: ChatMessage = { ...partnerImage, id: 31, type: 'TEXT', content: 'Ảnh hộp máy đây', media: null };
    // Lần tải đầu xảy ra khi tab đang ẩn: ảnh hiện trong DOM nhưng người dùng chưa xem nên chưa xác nhận đọc.
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      vi.mocked(chatApi.detail).mockResolvedValue({ ...detail, conversation: { ...detail.conversation, unread: 1 }, messages: { items: [partnerImage, text], nextBefore: null }, readMark: 'mark-2' });
      render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
      expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();
      expect(chatApi.read).not.toHaveBeenCalled();
    } finally { hidden.mockRestore(); }
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(chatApi.read).toHaveBeenCalledWith(3, 31, 'mark-2', 30));
    expect(chatApi.read).toHaveBeenCalledTimes(1);
  });

  it('keeps an image released outside the latest page unread and does not re-post read on every refresh (final review PR #54)', async () => {
    const texts: ChatMessage[] = [41, 42, 43].map(id => ({ id, senderId: 2, type: 'TEXT', content: 'Tin mới ' + id, createdAt: detail.serverTime, replyTo: null, offerId: null, media: null }));
    let mark = 0;
    // Ảnh giao lại nằm ngoài trang mới nhất: tổng chưa đọc = 1 nhưng trang không có ảnh nào chưa xem.
    vi.mocked(chatApi.detail).mockImplementation(async () => ({ ...detail, conversation: { ...detail.conversation, unread: 1 }, messages: { items: texts, nextBefore: 41, unseenIds: [] }, readMark: 'latest-' + (++mark) }));
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    await waitFor(() => expect(chatApi.read).toHaveBeenCalledWith(3, 43, 'latest-1', 41));
    for (let i = 1; i <= 3; i++) { window.dispatchEvent(new Event('og-chat-updated')); await waitFor(() => expect(mark).toBeGreaterThan(i)); }
    expect(chatApi.read).toHaveBeenCalledTimes(1);
  });

  // Bố cục giả cho jsdom: mỗi tin cao 100px xếp dọc trong khung log cao 400px; scrollTop/scrollHeight của log là thật theo DOM.
  const fakeLayout = (log: HTMLElement, state: { loaded: boolean }) => {
    let top = 0;
    Object.defineProperty(log, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = v; } });
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => log.querySelectorAll('[data-message-id]').length * 100 });
    const rect = (t: number, h: number) => ({ top: t, bottom: t + h, left: 0, right: 100, height: h, width: 100, x: 0, y: t, toJSON: () => ({}) } as DOMRect);
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === log) return rect(0, 400);
      const row = this.closest('[data-message-id]');
      if (this.tagName !== 'IMG' || !row) return rect(0, 0);
      const index = [...log.querySelectorAll('[data-message-id]')].indexOf(row);
      return rect(index * 100 - top, 100);
    });
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(() => state.loaded);
    const natural = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(() => state.loaded ? 100 : 0);
    return { scrollTo: (v: number) => { top = v; fireEvent.scroll(log); }, restore: () => { box.mockRestore(); complete.mockRestore(); natural.mockRestore(); } };
  };
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const historyFixture = () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:final54'), revokeObjectURL: vi.fn() }));
    vi.mocked(chatApi.mediaBlob).mockResolvedValue(new Blob(['image']));
    const latest: ChatMessage = { id: 60, senderId: 2, type: 'TEXT', content: 'Tin mới nhất', createdAt: detail.serverTime, replyTo: null, offerId: null, media: null };
    const oldImage: ChatMessage = { ...latest, id: 7, type: 'IMAGE', content: '', media: { mime: 'image/png', bytes: 68, duration: null, available: true } };
    const oldText: ChatMessage = { ...latest, id: 8, content: 'Tin cũ sau ảnh' };
    vi.mocked(chatApi.detail).mockImplementation(async (_id: number, before?: number) => before
      ? { ...detail, messages: { items: [oldImage, oldText], nextBefore: null, unseenIds: [7] }, readMark: 'history-1' }
      : { ...detail, conversation: { ...detail.conversation, unread: 1 }, messages: { items: [latest], nextBefore: 60, unseenIds: [] }, readMark: 'latest-1' });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
  };
  const historyAcks = () => vi.mocked(chatApi.read).mock.calls.filter(c => c[1] === 7);

  it('acknowledges a late image on a history page only once it is really seen: loaded, at least half in view, for 500 ms, with that page mark (final review PR #54)', async () => {
    historyFixture();
    await waitFor(() => expect(chatApi.read).toHaveBeenCalledWith(3, 60, 'latest-1', 60));
    const log = screen.getByRole('log'), state = { loaded: true }, layout = fakeLayout(log, state);
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Xem tin cũ hơn' }));
      expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();
      // Ảnh (cao 100px) chỉ lộ 2px ở mép trên khung: không tính là đã xem.
      layout.scrollTo(98); await pause(700);
      expect(historyAcks()).toHaveLength(0);
      // Lộ 60px (đạt ngưỡng 50%) nhưng cuộn đi sau 200ms, trước 500ms: không gửi.
      layout.scrollTo(40); await pause(200); layout.scrollTo(250); await pause(700);
      expect(historyAcks()).toHaveLength(0);
      // Nằm trọn trong khung nhưng ảnh chưa tải xong: không gửi.
      state.loaded = false; layout.scrollTo(0); await pause(700);
      expect(historyAcks()).toHaveLength(0);
      // Tab ẩn: không gửi dù ảnh đã tải và nằm trong khung.
      state.loaded = true; const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      layout.scrollTo(1); await pause(700); hidden.mockRestore();
      expect(historyAcks()).toHaveLength(0);
      // Ảnh tải xong, đạt ngưỡng và giữ trên 500ms: gửi đúng một lần với mốc của trang lịch sử.
      layout.scrollTo(0); await pause(300);
      expect(historyAcks()).toHaveLength(0);
      await waitFor(() => expect(historyAcks()).toEqual([[3, 7, 'history-1', 7]]));
      layout.scrollTo(10); await pause(700);
      window.dispatchEvent(new Event('og-chat-updated'));
      await waitFor(() => expect(vi.mocked(chatApi.detail).mock.calls.filter(c => c[1] === undefined).length).toBeGreaterThan(1));
      expect(historyAcks()).toHaveLength(1);
    } finally { layout.restore(); }
  });

  it('restores the scroll position after loading older messages before judging what is seen, even if animation frames never run (final review PR #54)', async () => {
    historyFixture();
    await waitFor(() => expect(chatApi.read).toHaveBeenCalledWith(3, 60, 'latest-1', 60));
    const log = screen.getByRole('log'), layout = fakeLayout(log, { loaded: true });
    // Mô phỏng cửa sổ bị thu nhỏ: trình duyệt không chạy requestAnimationFrame.
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    try {
      layout.scrollTo(0);
      fireEvent.click(await screen.findByRole('button', { name: 'Xem tin cũ hơn' }));
      expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();
      // Trang cũ (2 tin, 200px) được chèn phía trên; vị trí cuộn giữ nguyên tin đang xem nên ảnh nằm ngoài khung.
      expect(log.scrollTop).toBe(200);
      await pause(800);
      expect(historyAcks()).toHaveLength(0);
      layout.scrollTo(0);
      await waitFor(() => expect(historyAcks()).toEqual([[3, 7, 'history-1', 7]]));
    } finally { frame.mockRestore(); layout.restore(); }
  });

  it('acknowledges a history unseen image when older history is loaded before latest page read completes (review PR #54)', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    let layout: ReturnType<typeof fakeLayout> | undefined;
    try {
      historyFixture();
      const log = await screen.findByRole('log');
      layout = fakeLayout(log, { loaded: true });
      expect(await screen.findByText('Tin mới nhất')).toBeInTheDocument();
      expect(chatApi.read).not.toHaveBeenCalled();

      fireEvent.click(await screen.findByRole('button', { name: 'Xem tin cũ hơn' }));
      expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();
      expect(historyAcks()).toHaveLength(0);
    } finally { hidden.mockRestore(); }
    try {
      layout!.scrollTo(0);
      await waitFor(() => expect(historyAcks()).toEqual([[3, 7, 'history-1', 7]]));
    } finally { layout?.restore(); }
  });

  it('keeps older history loaded through pagination and revokes only the blocked image there (review PR #54)', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:review54-old'), revokeObjectURL: vi.fn() }));
    vi.mocked(chatApi.mediaBlob).mockResolvedValue(new Blob(['image']));
    const old: ChatMessage = { id: 5, senderId: 2, type: 'TEXT', content: 'Tin lịch sử cũ', createdAt: detail.serverTime, replyTo: null, offerId: null, media: null };
    const oldImage: ChatMessage = { ...old, id: 6, type: 'IMAGE', content: '', media: { mime: 'image/png', bytes: 68, duration: null, available: true } };
    const latest: ChatMessage = { ...old, id: 40, content: 'Tin mới nhất' };
    vi.mocked(chatApi.detail).mockImplementation(async (_id: number, before?: number) => before
      ? { ...detail, messages: { items: [old, oldImage], nextBefore: null } }
      : { ...detail, messages: { items: [latest], nextBefore: 40 } });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem tin cũ hơn' }));
    expect(await screen.findByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();

    // Lần làm mới trang mới nhất không được xóa lịch sử đã tải; ảnh cũ chỉ biến mất khi máy chủ báo thu hồi.
    window.dispatchEvent(new Event('og-chat-updated'));
    await waitFor(() => expect(vi.mocked(chatApi.detail).mock.calls.filter(c => c[1] === undefined).length).toBeGreaterThan(1));
    expect(screen.getByText('Tin lịch sử cũ')).toBeInTheDocument();
    expect(screen.getByAltText('Hình ảnh được gửi trong hội thoại')).toBeInTheDocument();

    vi.mocked(chatApi.detail).mockImplementation(async () => ({ ...detail, messages: { items: [latest], nextBefore: 40, revokedIds: [6] } }));
    window.dispatchEvent(new Event('og-chat-updated'));
    await waitFor(() => expect(screen.queryByAltText('Hình ảnh được gửi trong hội thoại')).not.toBeInTheDocument());
    expect(screen.getByText('Tin lịch sử cũ')).toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:review54-old');
  });

  it('allows a BUYER to access /blocked link, block the seller from the conversation menu, and hides unblock when only blocked by peer', async () => {
    vi.mocked(chatApi.detail).mockResolvedValue({
      ...detail,
      conversation: { ...detail.conversation, blocked: true, blockedByMe: false, myBlockScope: null, blockedByPeer: true },
    });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);

    const blockedLink = await screen.findByRole('link', { name: 'Danh sách chặn' });
    expect(blockedLink).toHaveAttribute('href', '/blocked');

    // Peer blocked me, I have NOT blocked peer -> show "Chặn" and do NOT show "Bỏ chặn"
    fireEvent.click(await screen.findByRole('button', { name: 'Tùy chọn hội thoại với Lan: Máy ảnh' }));
    const blockBtn = await screen.findByRole('button', { name: 'Chặn' });
    expect(screen.queryByRole('button', { name: 'Bỏ chặn' })).not.toBeInTheDocument();

    fireEvent.click(blockBtn);
    const purchaseRadio = await screen.findByRole('radio', { name: /Chặn mua hàng/i });
    fireEvent.click(purchaseRadio);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chặn' }));

    await waitFor(() => {
      // Must target sellerId (2), not buyerId (1)
      expect(chatApi.block).toHaveBeenCalledWith(2, true, undefined, 'PURCHASE');
    });
  });

  it('puts a blocked message back into the editor instead of offering a pointless retry', async () => {
    vi.mocked(chatApi.send).mockRejectedValue(new ChatApiError('Tin nhắn bị chặn', 403, 'MESSAGE_BLOCKED_MODERATION'));
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    const editor = await screen.findByRole('textbox', { name: 'Soạn tin nhắn' });
    fireEvent.change(editor, { target: { value: 'Gọi mình nhé' } }); fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    await screen.findByText('Tin nhắn bị chặn');
    expect(screen.queryByRole('button', { name: 'Gửi lại' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    expect(editor).toHaveValue('Gọi mình nhé');
    expect(screen.queryByText('Tin nhắn bị chặn')).not.toBeInTheDocument();
  });

  it('reports with a reason and description, then offers to block the sender', async () => {
    const incoming: ChatMessage = { id: 12, senderId: 2, type: 'TEXT', content: 'Chuyển khoản trước nhé', createdAt: detail.serverTime, replyTo: null, offerId: null, media: null };
    vi.mocked(chatApi.detail).mockResolvedValue({ ...detail, messages: { items: [incoming], nextBefore: null } });
    vi.mocked(chatApi.reportMessage).mockResolvedValue({ messageId: 12, conversationId: 3, status: 'REPORTED', message: 'Đã gửi báo cáo.' });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Báo cáo tin nhắn #12' }));
    expect(screen.getByRole('button', { name: 'Gửi báo cáo' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /Lừa đảo/ }));
    fireEvent.change(screen.getByLabelText(/Mô tả thêm/), { target: { value: 'Đòi cọc riêng' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi báo cáo' }));
    expect(await screen.findByText('Bạn có muốn chặn người này không?')).toBeInTheDocument();
    expect(chatApi.reportMessage).toHaveBeenCalledWith(3, 12, 'Lừa đảo hoặc dụ giao dịch ngoài O.G Shop: Đòi cọc riêng');
    expect(chatApi.block).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Chặn tin nhắn/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Chặn' }));
    await waitFor(() => expect(chatApi.block).toHaveBeenCalledWith(2, true, undefined, 'CHAT'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('only mentions limits when they matter: near 2000 characters, heavy files, spent quota', async () => {
    vi.mocked(chatApi.detail).mockResolvedValue({ ...detail, quota: { ...detail.quota, videos: 1 } });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    const editor = await screen.findByRole('textbox', { name: 'Soạn tin nhắn' });
    expect(screen.queryByText(/ký tự|MB|Hôm nay/)).not.toBeInTheDocument();
    fireEvent.change(editor, { target: { value: 'a'.repeat(1950) } });
    expect(screen.getByText('Còn 50 ký tự.')).toBeInTheDocument();
    const input = document.querySelector('input[type=file]')!;
    const heavy = new File(['x'], 'to.jpg', { type: 'image/jpeg' }); Object.defineProperty(heavy, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [heavy] } });
    expect(screen.getByText(/Ảnh tối đa 5 MB/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.mp4', { type: 'video/mp4' })] } });
    expect(screen.getByText(/hết lượt gửi video hôm nay/)).toBeInTheDocument();
  });

  it('pins from the conversation menu and tells the user when the limit is reached', async () => {
    vi.mocked(chatApi.pin).mockRejectedValueOnce(new Error('Bạn chỉ ghim được tối đa 5 hội thoại.')).mockResolvedValue();
    render(<MemoryRouter initialEntries={['/messages']}><MessagesPage /></MemoryRouter>);
    const menu = await screen.findByRole('button', { name: 'Tùy chọn hội thoại với Lan: Máy ảnh' });
    fireEvent.click(menu); fireEvent.click(screen.getByRole('button', { name: 'Ghim' }));
    expect(await screen.findByText('Bạn chỉ ghim được tối đa 5 hội thoại.')).toBeInTheDocument();
    vi.mocked(chatApi.list).mockResolvedValue({ items: [{ ...detail.conversation, pinned: true }], page: 0, size: 20, total: 1, unread: 0 });
    fireEvent.click(menu); fireEvent.click(screen.getByRole('button', { name: 'Ghim' }));
    expect(await screen.findByText(/Đã ghim/)).toBeInTheDocument();
    fireEvent.click(menu); fireEvent.click(screen.getByRole('button', { name: 'Bỏ ghim' }));
    await waitFor(() => expect(chatApi.pin).toHaveBeenLastCalledWith(3, false));
  });

  it('deletes the open conversation only after confirmation and returns to the inbox', async () => {
    vi.mocked(chatApi.clear).mockResolvedValue();
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    await screen.findByRole('textbox', { name: 'Soạn tin nhắn' });
    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn hội thoại với Lan: Máy ảnh' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hội thoại' }));
    expect(chatApi.clear).not.toHaveBeenCalled();
    vi.mocked(chatApi.list).mockResolvedValue({ items: [], page: 0, size: 20, total: 0, unread: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hội thoại' }));
    await waitFor(() => expect(chatApi.clear).toHaveBeenCalledWith(3));
    expect(await screen.findByText('Chọn cuộc trò chuyện')).toBeInTheDocument();
    expect(await screen.findByText('Bắt đầu cuộc trò chuyện')).toBeInTheDocument();
  });

  it('does not bring back a sent bubble when the conversation is deleted before the next poll', async () => {
    vi.mocked(chatApi.clear).mockResolvedValue();
    vi.mocked(chatApi.send).mockResolvedValue({ ...image, id: 77, senderId: 1, type: 'TEXT', content: 'Tin vừa gửi', media: null });
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Soạn tin nhắn' }), { target: { value: 'Tin vừa gửi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    await waitFor(() => expect(chatApi.send).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Tin vừa gửi')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn hội thoại với Lan: Máy ảnh' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hội thoại' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hội thoại' }));
    expect(await screen.findByText('Chọn cuộc trò chuyện')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Máy ảnh'));
    expect(await screen.findByRole('textbox', { name: 'Soạn tin nhắn' })).toBeInTheDocument();
    expect(screen.queryByText('Tin vừa gửi')).not.toBeInTheDocument();
  });

  it('puts a failed photo without caption back into the editor without a leading blank line', async () => {
    vi.mocked(chatApi.media).mockRejectedValue(new Error('Chưa gửi được'));
    render(<MemoryRouter initialEntries={['/messages?conversationId=3']}><MessagesPage /></MemoryRouter>);
    const editor = await screen.findByRole('textbox', { name: 'Soạn tin nhắn' });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    await screen.findByText('Chưa gửi được');
    fireEvent.change(editor, { target: { value: 'Ảnh mặt sau' } });
    fireEvent.click(screen.getByRole('button', { name: /^(Sửa|Chỉnh sửa)/ }));
    expect(editor).toHaveValue('Ảnh mặt sau');
  });

  it('allows a pure BUYER to manage BlockedBuyersPage and blocks staff (KTV) without calling API', async () => {
    vi.mocked(chatApi.searchBuyers).mockResolvedValue([{ userId: 2, name: 'Shop Lan' }]);
    vi.mocked(chatApi.block).mockResolvedValue([
      { buyerId: 2, name: 'Shop Lan', blockedAt: '2026-12-01T10:00:00Z', reason: 'Không phù hợp', blockScope: 'PURCHASE' },
    ]);

    const { unmount } = render(<MemoryRouter initialEntries={['/blocked']}><BlockedBuyersPage /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Danh sách chặn' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tìm người dùng theo tên hoặc mã'), { target: { value: 'Lan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tìm người dùng' }));

    const blockAction = await screen.findByRole('button', { name: 'Chặn' });
    fireEvent.click(blockAction);
    fireEvent.click(await screen.findByRole('radio', { name: /Chặn mua hàng/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chặn' }));

    await waitFor(() => {
      expect(chatApi.block).toHaveBeenCalledWith(2, true, undefined, 'PURCHASE');
    });
    expect(await screen.findByText('1 tài khoản đang bị chặn')).toBeInTheDocument();
    unmount();

    // Staff (KTV) must be rejected without invoking chatApi.blocks()
    vi.mocked(chatApi.blocks).mockClear();
    actor.roles = ['KTV'];
    render(<MemoryRouter initialEntries={['/blocked']}><BlockedBuyersPage /></MemoryRouter>);
    expect(screen.getByText(/Chỉ tài khoản Người mua hoặc Người bán/)).toBeInTheDocument();
    expect(chatApi.blocks).not.toHaveBeenCalled();
  });
});
