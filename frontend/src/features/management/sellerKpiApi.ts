import { authApi } from '../auth/authApi';

export interface SellerKpiMetricCheck {
  metricCode: string;
  description: string;
  actualValue: unknown;
  requiredRule: string;
  passed: boolean;
  reason: string | null;
}

export interface SellerKpiEvaluationResult {
  evaluationId: string | null;
  programCode: string;
  sellerId: number;
  cycleMonth: string;
  policyVersion: string;
  timezone: string;
  windowStartAt: string | null;
  cutoffAt: string | null;
  dryRun: boolean;
  sellerApprovedAt: string | null;
  tenureMet: boolean;
  approvedListingsCount: number;
  completedOrders2m: number;
  deliveredOrders2m: number;
  returnedOrders2m: number;
  returnRatePercent: number | null;
  verifiedReports2m: number;
  eligible: boolean;
  rewardCoins: number;
  walletLabel: string;
  metrics: SellerKpiMetricCheck[];
  failureReasons: string[];
  evidenceSnapshot: Record<string, unknown>;
  status: string;
  evaluatedAt: string | null;
}

export interface SellerKpiEvaluationQueueItem {
  evaluationId: string;
  programCode: string;
  sellerId: number;
  cycleMonth: string;
  policyVersion: string;
  timezone: string;
  windowStartAt: string | null;
  cutoffAt: string | null;
  sellerApprovedAt: string | null;
  tenureMet: boolean;
  approvedListingsCount: number;
  completedOrders2m: number;
  deliveredOrders2m: number;
  returnedOrders2m: number;
  returnRatePercent: number | null;
  verifiedReports2m: number;
  eligible: boolean;
  rewardCoins: number;
  walletLabel: string;
  failureReasons: string[];
  evidenceSnapshot: Record<string, unknown>;
  status: string;
  evaluatedAt: string | null;
  approvedBy: number | null;
  approvedAt: string | null;
  approvalNote: string | null;
}

export interface SellerKpiGrantResult {
  grantId: string;
  evaluationId: string;
  programCode: string;
  sellerId: number;
  cycleMonth: string;
  policyVersion: string;
  grantedAmount: number;
  clawedBackAmount: number;
  unrecoveredAmount: number;
  walletLabel: string;
  ledgerEntryId: string | null;
  approvedBy: number | null;
  approvalNote: string | null;
  status: string;
  grantedAt: string | null;
  idempotentReplay: boolean;
}

export interface SellerKpiClawbackResult {
  clawbackId: string;
  grantId: string;
  sellerId: number;
  originalLedgerEntryId: string | null;
  offsettingLedgerEntryId: string | null;
  requestedAmount: number;
  recoveredAmount: number;
  unrecoveredAmount: number;
  sellerWalletBalanceAfter: number;
  reason: string;
  actorId: number;
  commandKey: string;
  grantStatusAfter: string;
  createdAt: string | null;
  idempotentReplay: boolean;
}

export interface SellerKpiEvaluateRequest {
  sellerId: number;
  cycleMonth?: string;
  cutoffAt?: string;
  dryRun?: boolean;
}

export interface SellerKpiClawbackRequest {
  amount?: number | null;
  reason: string;
  commandKey: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `Yêu cầu thất bại (${res.status}).`);
  }
  return res.json() as Promise<T>;
}

export const sellerKpiApi = {
  async listEvaluations(params?: {
    cycleMonth?: string;
    status?: string;
    sellerId?: number;
  }): Promise<SellerKpiEvaluationQueueItem[]> {
    const qs = new URLSearchParams();
    if (params?.cycleMonth?.trim()) qs.set('cycleMonth', params.cycleMonth.trim());
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (typeof params?.sellerId === 'number' && Number.isFinite(params.sellerId)) {
      qs.set('sellerId', String(params.sellerId));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await authApi.authorizedFetch(`/commerce/seller-kpi-rewards/evaluations${suffix}`);
    return parseJsonOrThrow<SellerKpiEvaluationQueueItem[]>(res);
  },

  async getEvaluationDetail(evaluationId: string): Promise<SellerKpiEvaluationQueueItem> {
    const res = await authApi.authorizedFetch(`/commerce/seller-kpi-rewards/evaluations/${evaluationId}`);
    return parseJsonOrThrow<SellerKpiEvaluationQueueItem>(res);
  },

  async evaluate(payload: SellerKpiEvaluateRequest): Promise<SellerKpiEvaluationResult> {
    const res = await authApi.authorizedFetch('/commerce/seller-kpi-rewards/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<SellerKpiEvaluationResult>(res);
  },

  async approveAndGrant(evaluationId: string, approvalNote?: string): Promise<SellerKpiGrantResult> {
    const res = await authApi.authorizedFetch(`/commerce/seller-kpi-rewards/evaluations/${evaluationId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvalNote: approvalNote?.trim() || null }),
    });
    return parseJsonOrThrow<SellerKpiGrantResult>(res);
  },

  async clawbackGrant(grantId: string, payload: SellerKpiClawbackRequest): Promise<SellerKpiClawbackResult> {
    const res = await authApi.authorizedFetch(`/commerce/seller-kpi-rewards/grants/${grantId}/clawback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<SellerKpiClawbackResult>(res);
  },

  async getSellerGrants(sellerId: number): Promise<SellerKpiGrantResult[]> {
    const res = await authApi.authorizedFetch(`/commerce/seller-kpi-rewards/sellers/${sellerId}/grants`);
    return parseJsonOrThrow<SellerKpiGrantResult[]>(res);
  },
};
