import { authApi } from '../auth/authApi';

export interface CreateShipmentRequest {
  fromName?: string;
  fromPhone?: string;
  fromAddress?: string;
  fromWardName?: string;
  fromDistrictName?: string;
  fromProvinceName?: string;
  fromDistrictId?: number;
  toDistrictId?: number;
  toWardCode?: string;
  weight?: number;
  length?: number;
  width?: number;
  height?: number;
  note?: string;
}

export interface ShipmentResponse {
  orderId: number;
  trackingNumber: string;
  clientOrderCode: string;
  carrier: string;
  status: string;
  shippingFee: number;
  expectedDeliveryAt?: string | null;
  rawGhnStatus?: string | null;
  createdAt: string;
}

export interface PrintWaybillResponse {
  orderId: number;
  trackingNumber: string;
  printUrl: string;
}

export interface TrackingResponse {
  orderId: number;
  trackingNumber?: string | null;
  carrier: string;
  status: string;
  rawGhnStatus?: string | null;
  shippingFee?: number | null;
  expectedDeliveryAt?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
}

export interface GhnStatusMeta {
  label: string;
  color: string;
  bg: string;
}

export function formatGhnStatus(rawStatus?: string | null): GhnStatusMeta {
  if (!rawStatus) {
    return { label: 'Đang xử lý', color: 'var(--og-color-text-secondary)', bg: 'var(--og-color-bg-subtle)' };
  }
  const s = rawStatus.toLowerCase().trim();
  switch (s) {
    case 'ready_to_pick':
      return { label: 'Chờ lấy hàng', color: 'var(--og-color-warning)', bg: 'var(--og-color-warning-bg)' };
    case 'picking':
      return { label: 'Đang lấy hàng', color: 'var(--og-color-warning)', bg: 'var(--og-color-warning-bg)' };
    case 'picked':
      return { label: 'Đã lấy hàng', color: 'var(--og-color-info)', bg: 'var(--og-color-info-bg)' };
    case 'storing':
    case 'transporting':
    case 'sorting':
      return { label: 'Đang luân chuyển / Lưu kho', color: 'var(--og-color-info)', bg: 'var(--og-color-info-bg)' };
    case 'delivering':
      return { label: 'Đang giao hàng', color: 'var(--og-color-info)', bg: 'var(--og-color-info-bg)' };
    case 'delivered':
      return { label: 'Giao hàng thành công', color: 'var(--og-color-success)', bg: 'var(--og-color-success-bg)' };
    case 'delivery_fail':
      return { label: 'Giao không thành công', color: 'var(--og-color-danger)', bg: 'var(--og-color-danger-bg)' };
    case 'waiting_to_return':
    case 'return':
      return { label: 'Đang chuyển hoàn', color: 'var(--og-color-warning)', bg: 'var(--og-color-warning-bg)' };
    case 'returned':
      return { label: 'Đã chuyển hoàn', color: 'var(--og-color-text-secondary)', bg: 'var(--og-color-bg-subtle)' };
    case 'cancel':
      return { label: 'Đã hủy', color: 'var(--og-color-danger)', bg: 'var(--og-color-danger-bg)' };
    case 'exception':
    case 'damage':
    case 'lost':
      return { label: 'Sự cố vận chuyển', color: 'var(--og-color-danger)', bg: 'var(--og-color-danger-bg)' };
    default:
      return { label: rawStatus, color: 'var(--og-color-text-secondary)', bg: 'var(--og-color-bg-subtle)' };
  }
}

export interface OutboundGhnDisplayMeta extends GhnStatusMeta {
  isDeliveredConfirmed: boolean;
  rawDiagnosticStatus?: string | null;
}

/**
 * Resolve outbound GHN display badge without letting stale Sandbox raw statuses
 * (such as `ready_to_pick`) override an authoritatively confirmed delivery.
 * Preserves `rawDiagnosticStatus` for troubleshooting.
 */
export function resolveOutboundGhnDisplayStatus(
  order: { status: string; deliveredAt?: string | null },
  tracking?: TrackingResponse | null,
): OutboundGhnDisplayMeta {
  const authoritativeDelivered =
    tracking?.status === 'DELIVERED' ||
    (Boolean(order.deliveredAt) &&
      ['DELIVERED', 'COMPLETED', 'DISPUTED', 'REFUNDED'].includes(order.status));

  if (authoritativeDelivered) {
    return {
      label: 'Đã giao hàng thành công',
      color: 'var(--og-color-success)',
      bg: 'var(--og-color-success-bg)',
      isDeliveredConfirmed: true,
      rawDiagnosticStatus: tracking?.rawGhnStatus ?? null,
    };
  }

  const base = formatGhnStatus(tracking?.rawGhnStatus);
  return {
    ...base,
    isDeliveredConfirmed: false,
    rawDiagnosticStatus: tracking?.rawGhnStatus ?? null,
  };
}

export const fulfillmentApi = {
  createShipment: async (orderId: number, req?: CreateShipmentRequest): Promise<ShipmentResponse> => {
    const res = await authApi.authorizedFetch(`/fulfillment/orders/${orderId}/create-shipment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req || {}),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'Không thể tạo vận đơn GHN');
    }
    return res.json();
  },

  printWaybill: async (orderId: number): Promise<PrintWaybillResponse> => {
    const res = await authApi.authorizedFetch(`/fulfillment/orders/${orderId}/print-waybill`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'Không thể lấy thông tin in phiếu giao hàng');
    }
    return res.json();
  },

  getTracking: async (orderId: number): Promise<TrackingResponse> => {
    const res = await authApi.authorizedFetch(`/fulfillment/orders/${orderId}/tracking`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'Không thể lấy thông tin vận đơn GHN');
    }
    return res.json();
  },
};
