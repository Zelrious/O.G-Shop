import { authApi } from '../auth/authApi';

export type EscrowMonitorStatus =
  | 'HELD'
  | 'BLOCKED_BY_CASE'
  | 'PENDING_CONFIRMATION'
  | 'SETTLEMENT_FAILED'
  | 'RELEASED'
  | 'REFUNDED';

export interface EscrowSummaryStats {
  totalOrdersCount: number;
  totalHeldAmountVnd: number;
  totalBlockedByCaseAmountVnd: number;
  totalPendingConfirmationAmountVnd: number;
  totalFailedAmountVnd: number;
  totalReleasedSimulatedAmountVnd: number;
  totalRefundedAmountVnd: number;
}

export interface EscrowOrderItemSummary {
  orderId: number;
  orderCode: string;
  checkoutGroupId: string | null;
  groupOrderCount: number;
  orderStatus: string;
  escrowStatus: EscrowMonitorStatus;
  buyerId: number;
  buyerName: string;
  sellerId: number;
  sellerName: string;
  primaryProductTitle: string;
  itemCount: number;
  goodsSubtotalVnd: number;
  buyerPaidGoodsVnd: number;
  shippingFeeVnd: number;
  buyerPaidShippingVnd: number;
  voucherSubsidyVnd: number;
  pointsSubsidyVnd: number;
  platformGoodsSubsidyVnd: number;
  platformShippingSubsidyVnd: number;
  heldAmountVnd: number;
  pendingConfirmationAmountVnd: number;
  failedOperationAmountVnd: number;
  releasedSimulatedAmountVnd: number;
  refundedAmountVnd: number;
  paidConfirmedAt: string | null;
  validDeliveredAt: string | null;
  releaseDeadlineAt: string | null;
  earlyCompletedAt: string | null;
  completedAt: string | null;
  holdReasonCode: string;
  holdReasonLabel: string;
  hasOpenBlockingCase: boolean;
  openCaseId: number | null;
  openCaseType: string | null;
  openCaseState: string | null;
  openCaseSource?: string | null;
  hasReleaseDecision: boolean;
  releaseConfirmed: boolean;
  updatedAt: string | null;
}

export interface EscrowListResponse {
  summary: EscrowSummaryStats;
  items: EscrowOrderItemSummary[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export interface FundComponentLedgerDto {
  componentId: string;
  componentType: string;
  confirmedAmountVnd: number;
  reservedAmountVnd: number;
  refundedAmountVnd: number;
  releasedAmountVnd: number;
  remainingHeldVnd: number;
  fundingReference: string | null;
  confirmedAt: string | null;
}

export interface SettlementOperationLedgerDto {
  operationId: string;
  componentId: string;
  componentType: string;
  operationType: string;
  causeType: string;
  state: string;
  amountVnd: number;
  recipientUserId: number | null;
  provider: string | null;
  providerOperationId: string | null;
  failureReason: string | null;
  caseDecisionId: number | null;
  requestedAt: string | null;
  confirmedAt: string | null;
  commandKey: string;
}

export interface MoneyHoldDto {
  holdId: string;
  componentId: string;
  componentType: string;
  sourceKey: string;
  reason: string;
  openedAt: string | null;
  closedAt: string | null;
}

export interface RelatedCaseDto {
  caseId: number;
  source: string;
  caseType: string;
  state: string;
  createdAt: string | null;
  closedAt: string | null;
  latestDecisionOutcome: string | null;
  summary: string | null;
}

export interface OrderLineSummaryDto {
  productId: number;
  productTitle: string;
  quantity: number;
  agreedPriceVnd: number;
  voucherAllocationVnd: number;
  pointsAllocationVnd: number;
  buyerLineTotalVnd: number;
  sellerLineProceedsVnd: number;
}

export interface EscrowOrderDetailResponse {
  order: EscrowOrderItemSummary;
  siblingOrderIds: number[];
  orderLines: OrderLineSummaryDto[];
  fundComponents: FundComponentLedgerDto[];
  settlementOperations: SettlementOperationLedgerDto[];
  activeHolds: MoneyHoldDto[];
  relatedCases: RelatedCaseDto[];
  reconciliationNote: string;
}

export class KtvApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'KtvApiError';
    this.status = status;
  }
}

export function buildKtvOrderDetailUrl(orderId: number): string {
  return `/ktv/escrow/orders/${orderId}`;
}

export function buildKtvCaseTargetUrl(
  caseId: number,
  caseType?: string | null,
  source?: string | null
): string {
  const normalizedType = (caseType || '').toUpperCase();
  const normalizedSource = (source || '').toUpperCase();
  if (normalizedType === 'SYSTEM_ISSUE') {
    return `/ktv/complaints/${caseId}`;
  }
  if (normalizedSource === 'LEGACY_DISPUTE') {
    return `/ktv/disputes?caseId=${caseId}&source=LEGACY_DISPUTE&type=DISPUTE`;
  }
  return `/ktv/disputes?caseId=${caseId}&source=CASE&type=${encodeURIComponent(normalizedType || 'RETURN')}`;
}

async function fetchJson<T>(path: string, fallbackErr: string): Promise<T> {
  const res = await authApi.authorizedFetch(path, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new KtvApiError(body.message || `${fallbackErr} (${res.status}).`, res.status);
  }
  return res.json() as Promise<T>;
}

export const ktvEscrowApi = {
  /** UC82: KTV hủy đơn đã thanh toán khi hàng chưa được giao cho đơn vị vận chuyển (bắt buộc lý do). */
  async cancelOrder(orderId: number, reason: string): Promise<{ orderId: number; status: string; message: string }> {
    const res = await authApi.authorizedFetch(`/ktv/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new KtvApiError(body.message || `Không thể hủy đơn hàng (${res.status}).`, res.status);
    }
    return res.json() as Promise<{ orderId: number; status: string; message: string }>;
  },


  async listEscrowOrders(params: {
    query?: string;
    status?: string;
    page?: number;
    size?: number;
  }): Promise<EscrowListResponse> {
    const qs = new URLSearchParams();
    if (params.query && params.query.trim()) qs.set('query', params.query.trim());
    if (params.status && params.status !== 'ALL') qs.set('status', params.status);
    qs.set('page', String(params.page ?? 0));
    qs.set('size', String(params.size ?? 20));
    return fetchJson<EscrowListResponse>(
      `/ktv/escrow?${qs.toString()}`,
      'Không thể tải danh sách giám sát tiền giữ'
    );
  },

  async getEscrowOrderDetail(orderId: number): Promise<EscrowOrderDetailResponse> {
    return fetchJson<EscrowOrderDetailResponse>(
      `/ktv/escrow/${orderId}`,
      `Không thể tải chi tiết đối soát đơn #${orderId}`
    );
  },
};

