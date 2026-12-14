import { describe, expect, it } from 'vitest';
import type { ChatMessage } from './chatApi';
import { mergeMessagePage } from './messageMerge';

const msg = (id: number): ChatMessage => ({ id, senderId: 2, type: 'TEXT', content: `#${id}`, createdAt: '2026-12-07T00:00:00Z', replyTo: null, offerId: null, media: null });
const ids = (items: ChatMessage[]) => items.map(m => m.id);

describe('mergeMessagePage (review PR #54)', () => {
  it('drops a message the newest page no longer returns, inside the page range only', () => {
    const cached = [msg(5), msg(6), msg(10), msg(11), msg(12)];
    // Trang mới nhất phủ id ≥ 10 và còn trang cũ hơn: 11 bị thu hồi, lịch sử 5–6 đã tải qua phân trang được giữ.
    expect(ids(mergeMessagePage(cached, { items: [msg(10), msg(12)], nextBefore: 10 }))).toEqual([5, 6, 10, 12]);
  });

  it('removes revoked ids from any loaded page, including older history', () => {
    const cached = [msg(5), msg(6), msg(10), msg(12)];
    expect(ids(mergeMessagePage(cached, { items: [msg(10), msg(12)], nextBefore: 10, revokedIds: [6] }))).toEqual([5, 10, 12]);
  });

  it('reconciles an older page only between its smallest id and the cursor', () => {
    const cached = [msg(3), msg(7), msg(8), msg(10), msg(12)];
    // Trang cũ before=10 trả 7 (còn trang cũ hơn): 8 bị thu hồi; 3 (ngoài khoảng) và 10, 12 (trang mới) giữ nguyên.
    expect(ids(mergeMessagePage(cached, { items: [msg(7)], nextBefore: 7 }, 10))).toEqual([3, 7, 10, 12]);
  });

  it('treats the last page as covering the start of the conversation', () => {
    const cached = [msg(1), msg(2), msg(10)];
    expect(ids(mergeMessagePage(cached, { items: [msg(2)], nextBefore: null }, 10))).toEqual([2, 10]);
    expect(ids(mergeMessagePage(cached, { items: [], nextBefore: null }))).toEqual([]);
  });

  it('adds new messages and keeps order without duplicates', () => {
    expect(ids(mergeMessagePage([msg(10)], { items: [msg(11), msg(10)], nextBefore: null }))).toEqual([10, 11]);
  });
});
