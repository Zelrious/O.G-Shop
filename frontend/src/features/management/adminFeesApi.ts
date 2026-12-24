import { authApi } from '../auth/authApi';

export interface ListingFeePolicyItem {
  policyId: number;
  policyCode: string;
  thresholdAmount: number;
  fixedBelow: number;
  rateAtOrAbove: number;
  effectiveFrom: string;
  effectiveUntil: string | null;
  createdBy: number | null;
  createdByName: string | null;
  phase: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED';
}

export interface TransactionFeePolicyItem {
  feePolicyId: number;
  policyCode: string;
  policyName: string;
  buyerFeeRate: number;
  buyerFixedFee: number;
  sellerFeeRate: number;
  sellerFixedFee: number;
  minimumBuyerFee: number | null;
  maximumBuyerFee: number | null;
  minimumSellerFee: number | null;
  maximumSellerFee: number | null;
  currency: string;
  status: 'ACTIVE' | 'RETIRED' | 'DRAFT';
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string | null;
  createdBy: number | null;
  createdByName: string | null;
}

export interface SystemFeesOverview {
  activeListingPolicy: ListingFeePolicyItem | null;
  listingPolicies: ListingFeePolicyItem[];
  activeTransactionPolicy: TransactionFeePolicyItem | null;
  transactionPolicies: TransactionFeePolicyItem[];
}

export interface CreateListingFeePolicyPayload {
  policyCode: string;
  thresholdAmount: number;
  fixedBelow: number;
  rateAtOrAbove: number;
  effectiveFrom: string;
}

export interface CreateTransactionFeePolicyPayload {
  policyCode: string;
  policyName: string;
  buyerFeeRate: number;
  buyerFixedFee: number;
  sellerFeeRate: number;
  sellerFixedFee: number;
  minimumBuyerFee?: number | null;
  maximumBuyerFee?: number | null;
  minimumSellerFee?: number | null;
  maximumSellerFee?: number | null;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || `Yêu cầu biểu phí thất bại (${res.status}).`);
  }
  return res.json() as Promise<T>;
}

export const adminFeesApi = {
  async getOverview(): Promise<SystemFeesOverview> {
    const res = await authApi.authorizedFetch('/admin/system-fees');
    return parseJsonOrThrow<SystemFeesOverview>(res);
  },

  async createListingFeePolicy(payload: CreateListingFeePolicyPayload): Promise<ListingFeePolicyItem> {
    const res = await authApi.authorizedFetch('/admin/system-fees/listing-policies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<ListingFeePolicyItem>(res);
  },

  async createTransactionFeePolicy(payload: CreateTransactionFeePolicyPayload): Promise<TransactionFeePolicyItem> {
    const res = await authApi.authorizedFetch('/admin/system-fees/transaction-policies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<TransactionFeePolicyItem>(res);
  },
};

/** Mã phiên bản kế tiếp, ví dụ LISTING_V3_2027: số thứ tự sau phiên bản lớn nhất, năm theo ngày hiệu lực. */
export function nextListingPolicyCode(policies: Pick<ListingFeePolicyItem, 'policyCode'>[], effectiveFrom: string): string {
  const versions = policies.map(({ policyCode }) => Number(/(?:^|_)V(\d+)(?=_|$)/i.exec(policyCode)?.[1] ?? 0));
  return `LISTING_V${Math.max(policies.length, ...versions) + 1}_${effectiveFrom.slice(0, 4)}`;
}
