import { chatModerationApi } from '../../features/chat-moderation/chatModerationApi';
import { disputeApi } from '../../features/disputes/disputeApi';
import { returnCaseApi, type ReturnCaseDetail } from '../../features/disputes/returnCaseApi';
import { isClosedSystemIssue } from '../../features/disputes/systemIssueState';
import { listingApi } from '../../features/listing';
import { buildKtvCaseTargetUrl } from '../../features/management/ktvEscrowApi';
import { ekycKtvApi } from '../../features/verification';

export type WorkQueueKey = 'listings' | 'kyc' | 'disputes' | 'chat' | 'complaints';

export interface WorkItem {
  id: string;
  type: string;
  title: string;
  detail?: string;
  since: string | null;
  /** Hạn xử lý do máy chủ trả; phần lớn hàng đợi không có. */
  dueAt: string | null;
  status: string;
  tone: 'warning' | 'danger' | 'info' | 'neutral';
  to: string;
}

export interface WorkQueue {
  total: number;
  items: WorkItem[];
}

/** null: không tải được hàng đợi đó. */
export type WorkQueues = Record<WorkQueueKey, WorkQueue | null>;

const PAGE_SIZE = 50;
const DUE_SOON_MS = 6 * 60 * 60 * 1000;

const SEVERITY: Record<string, { label: string; tone: WorkItem['tone'] }> = {
  CRITICAL: { label: 'Nguy cấp', tone: 'danger' },
  HIGH: { label: 'Mức cao', tone: 'danger' },
  MEDIUM: { label: 'Mức trung bình', tone: 'warning' },
  LOW: { label: 'Mức thấp', tone: 'neutral' },
};

/**
 * Đọc hết các trang của một hàng đợi. Mỗi API xếp theo cách riêng (tin nhắn theo mức độ, tranh chấp mới trước),
 * nên việc gấp nhất có thể nằm ở bất kỳ trang nào. Dừng ở trang chưa đầy, không dựa vào tổng số máy chủ trả.
 */
async function loadAll<T>(fetchPage: (page: number) => Promise<{ items: T[]; size: number }>, idOf: (item: T) => number): Promise<T[]> {
  const all = new Map<number, T>();
  for (let page = 0; ; page += 1) {
    const { items, size } = await fetchPage(page);
    const before = all.size;
    items.forEach((item) => all.set(idOf(item), item));
    if (items.length < size || all.size === before) return [...all.values()];
  }
}

async function loadListings(): Promise<WorkQueue> {
  let total = 0;
  const items = await loadAll(async (page) => {
    const res = await listingApi.getPendingProducts(page, PAGE_SIZE);
    total = res.totalElements ?? res.items.length;
    return res;
  }, (item) => item.productId);
  return {
    total,
    items: items.map((item) => ({
      id: `listing-${item.productId}`,
      type: 'Tin đăng',
      title: item.title,
      detail: `Tin #${item.productId} · ${item.sellerName || `Người bán #${item.sellerId}`}`,
      since: item.updatedAt ?? item.createdAt,
      dueAt: null,
      status: 'Chờ duyệt',
      tone: 'warning',
      to: `/ktv/moderation?productId=${item.productId}`,
    })),
  };
}

async function loadKyc(): Promise<WorkQueue> {
  let total = 0;
  const items = await loadAll(async (page) => {
    const res = await ekycKtvApi.getQueue(page, PAGE_SIZE);
    total = res.totalElements;
    return res;
  }, (item) => item.profileId);
  return {
    total,
    items: items
      .filter((item) => item.state === 'PENDING')
      .map((item) => ({
        id: `kyc-${item.profileId}`,
        type: 'eKYC',
        title: item.fullName,
        detail: `CCCD ${item.maskedCccdNumber}`,
        since: item.submittedAt,
        dueAt: null,
        status: 'Chờ duyệt',
        tone: 'warning',
        to: `/ktv/kyc?profileId=${item.profileId}`,
      })),
  };
}

async function loadChat(): Promise<WorkQueue> {
  let total = 0;
  const items = await loadAll(async (page) => {
    const res = await chatModerationApi.getQueue('PENDING', undefined, undefined, page, PAGE_SIZE);
    total = res.pendingCount ?? res.total;
    return res;
  }, (item) => item.reportId);
  return {
    total,
    items: items.map((item) => {
      const severity = SEVERITY[item.severityLevel] ?? SEVERITY.LOW;
      return {
        id: `chat-${item.reportId}`,
        type: 'Tin nhắn',
        title: `Báo cáo trong hội thoại #${item.conversationId}`,
        detail: `Người gửi: ${item.offenderName}`,
        since: item.createdAt,
        dueAt: null,
        status: severity.label,
        tone: severity.tone,
        to: `/ktv/chat-moderation?reportId=${item.reportId}`,
      };
    }),
  };
}

async function loadDisputes(isKtvRole: boolean): Promise<WorkQueue> {
  let total = 0;
  const legacy = await loadAll(async (page) => {
    const res = await disputeApi.getDisputes({ status: 'WAITING_KTV_REVIEW', page, size: PAGE_SIZE });
    total = res.total;
    return res;
  }, (item) => item.disputeId);

  const returns = new Map<number, ReturnCaseDetail & { round: 1 | 2 }>();
  if (isKtvRole) {
    const rounds = [1, 2] as const;
    const lists = await Promise.all(
      rounds.flatMap((round) =>
        (['AVAILABLE', 'MY_CASES'] as const).map(async (scope) =>
          (await returnCaseApi.getKtvWorkQueue(scope, round)).map((item) => ({ ...item, round }))
        )
      )
    );
    lists.flat().forEach((item) => returns.set(item.caseId, item));
  }

  return {
    total: total + returns.size,
    items: [
      ...legacy.map((item): WorkItem => ({
        id: `dispute-${item.disputeId}`,
        type: 'Tranh chấp',
        title: item.productTitle,
        detail: `Đơn ${item.orderCode} · ${item.buyerName}`,
        since: item.createdAt,
        dueAt: null,
        status: 'Chờ phán quyết',
        tone: 'warning',
        to: buildKtvCaseTargetUrl(item.disputeId, 'DISPUTE', 'LEGACY_DISPUTE'),
      })),
      ...[...returns.values()].map((item): WorkItem => ({
        id: `return-${item.caseId}`,
        type: 'Trả hàng',
        title: `Hồ sơ trả hàng #${item.caseId}`,
        detail: `Đơn ORD-${item.orderId} · Vòng ${item.round}`,
        since: item.createdAt ?? null,
        dueAt: item.currentRound?.ktvDueAt ?? null,
        status: item.assignedTo ? 'Đang xử lý' : 'Chưa nhận',
        tone: item.assignedTo ? 'info' : 'warning',
        to: buildKtvCaseTargetUrl(item.caseId, item.caseType || 'RETURN', 'CASE'),
      })),
    ],
  };
}

async function loadComplaints(): Promise<WorkQueue> {
  const open = (await returnCaseApi.getKtvSystemIssues()).filter((item) => !isClosedSystemIssue(item.state));
  return {
    total: open.length,
    items: open.map((item) => ({
      id: `complaint-${item.caseId}`,
      type: 'Khiếu nại',
      title: `Khiếu nại hệ thống #${item.caseId}`,
      detail: item.orderId ? `Đơn ORD-${item.orderId}` : undefined,
      since: item.createdAt ?? null,
      dueAt: item.currentRound?.ktvDueAt ?? null,
      status: item.state === 'OPEN' ? 'Chưa nhận' : 'Đang xử lý',
      tone: item.state === 'OPEN' ? 'warning' : 'info',
      to: `/ktv/complaints/${item.caseId}`,
    })),
  };
}

export async function loadWorkQueues(isKtvRole: boolean): Promise<WorkQueues> {
  const orNull = (promise: Promise<WorkQueue>) => promise.catch(() => null);
  const [listings, kyc, disputes, chat, complaints] = await Promise.all([
    orNull(loadListings()),
    orNull(loadKyc()),
    orNull(loadDisputes(isKtvRole)),
    orNull(loadChat()),
    orNull(loadComplaints()),
  ]);
  return { listings, kyc, disputes, chat, complaints };
}

export function dueState(dueAt: string | null, now: number): 'none' | 'ok' | 'soon' | 'overdue' {
  const time = dueAt ? Date.parse(dueAt) : NaN;
  if (Number.isNaN(time)) return 'none';
  if (time <= now) return 'overdue';
  return time - now <= DUE_SOON_MS ? 'soon' : 'ok';
}

/** Việc quá hạn hoặc sắp đến hạn lên đầu, sau đó là việc chờ lâu nhất. */
export function prioritize(queues: WorkQueues, now: number): WorkItem[] {
  const time = (value: string | null) => (value ? Date.parse(value) || Infinity : Infinity);
  const urgent = (item: WorkItem) => ['soon', 'overdue'].includes(dueState(item.dueAt, now));
  return Object.values(queues)
    .flatMap((queue) => queue?.items ?? [])
    .sort((a, b) => {
      if (urgent(a) !== urgent(b)) return urgent(a) ? -1 : 1;
      if (urgent(a)) return time(a.dueAt) - time(b.dueAt);
      const [left, right] = [time(a.since), time(b.since)];
      return left === right ? 0 : left - right;
    });
}
