import { authApi } from '../auth/authApi';
import {
  OrderSummary,
  OrderDetail,
  OrderActionResponse,
  OrderShipmentActionResponse,
  PageResponse,
  SellerDashboardSummary,
} from './types';
import {
  fulfillmentApi,
  CreateShipmentRequest,
  ShipmentResponse,
  PrintWaybillResponse,
  TrackingResponse,
} from '../fulfillment/fulfillmentApi';

interface ApiErrorBody {
  message?: string;
  code?: string;
}

export interface ApiError extends Error {
  code?: string;
  status?: number;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const errorBody = (await res.json().catch(() => ({}))) as ApiErrorBody;
    const msg = errorBody.message || `Yêu cầu không thành công (${res.status}).`;
    const err = new Error(msg) as ApiError;
    err.code = errorBody.code;
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

export const ordersApi = {
  // Buyer API
  async getBuyerOrders(status?: string, page = 0, size = 10): Promise<PageResponse<OrderSummary>> {
    const params = new URLSearchParams({
      page: String(page),
      size: String(size),
    });
    if (status && status !== 'ALL') {
      params.append('status', status);
    }
    const res = await authApi.authorizedFetch(`/commerce/orders?${params.toString()}`);
    return handleResponse<PageResponse<OrderSummary>>(res);
  },

  async getBuyerOrderDetail(orderId: number): Promise<OrderDetail> {
    const res = await authApi.authorizedFetch(`/commerce/orders/${orderId}/detail`);
    return handleResponse<OrderDetail>(res);
  },

  async cancelBuyerOrder(orderId: number, reason?: string): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    return handleResponse<OrderActionResponse>(res);
  },

  async completeBuyerOrder(orderId: number): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/orders/${orderId}/complete`, {
      method: 'POST',
    });
    return handleResponse<OrderActionResponse>(res);
  },

  async confirmReceived(
    orderId: number,
    videoOption?: 'VIDEO_RECORDED' | 'SKIPPED_AFTER_WARNING',
  ): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/orders/${orderId}/confirm-received`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(videoOption ? { videoOption } : {}),
    });
    return handleResponse<OrderActionResponse>(res);
  },

  async earlyCompleteOrder(orderId: number, warningConsent: boolean, commandKey?: string): Promise<OrderActionResponse> {
    const key = commandKey || `EARLY-COMPLETE:${orderId}:${Date.now()}`;
    const res = await authApi.authorizedFetch(`/commerce/orders/${orderId}/early-complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ warningConsent, commandKey: key }),
    });
    return handleResponse<OrderActionResponse>(res);
  },

  // Seller API
  async getSellerDashboardSummary(): Promise<SellerDashboardSummary> {
    const res = await authApi.authorizedFetch('/commerce/seller/dashboard-summary');
    return handleResponse<SellerDashboardSummary>(res);
  },

  async getSellerOrders(status?: string, page = 0, size = 10): Promise<PageResponse<OrderSummary>> {
    const params = new URLSearchParams({
      page: String(page),
      size: String(size),
    });
    if (status && status !== 'ALL') {
      params.append('status', status);
    }
    const res = await authApi.authorizedFetch(`/commerce/seller/orders?${params.toString()}`);
    return handleResponse<PageResponse<OrderSummary>>(res);
  },

  async getSellerOrderDetail(orderId: number): Promise<OrderDetail> {
    const res = await authApi.authorizedFetch(`/commerce/seller/orders/${orderId}/detail`);
    return handleResponse<OrderDetail>(res);
  },

  async confirmSellerOrder(orderId: number): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/seller/orders/${orderId}/confirm`, {
      method: 'POST',
    });
    return handleResponse<OrderActionResponse>(res);
  },

  /** UC30 4a / UC82: Người bán từ chối nhận đơn đã thanh toán (bắt buộc lý do). */
  async rejectSellerOrder(orderId: number, reason: string): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/seller/orders/${orderId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    return handleResponse<OrderActionResponse>(res);
  },

  /** BR-UC82-04: Người bán đã kiểm tra hàng hoàn về của đơn đã hủy và mở bán lại. */
  async reopenReturnedStock(orderId: number): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/seller/orders/${orderId}/reopen-stock`, {
      method: 'POST',
    });
    return handleResponse<OrderActionResponse>(res);
  },

  async shipSellerOrder(orderId: number): Promise<OrderShipmentActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/seller/orders/${orderId}/ship`, {
      method: 'POST',
    });
    return handleResponse<OrderShipmentActionResponse>(res);
  },

  async deliverSellerOrder(orderId: number): Promise<OrderActionResponse> {
    const res = await authApi.authorizedFetch(`/commerce/seller/orders/${orderId}/deliver`, {
      method: 'POST',
    });
    return handleResponse<OrderActionResponse>(res);
  },

  async getPrintWaybill(orderId: number): Promise<{ orderId: number; trackingNumber: string; printUrl: string }> {
    const res = await authApi.authorizedFetch(`/fulfillment/orders/${orderId}/print-waybill`);
    return handleResponse<{ orderId: number; trackingNumber: string; printUrl: string }>(res);
  },

  // Fulfillment Integration
  async createShipment(orderId: number, req?: CreateShipmentRequest): Promise<ShipmentResponse> {
    return fulfillmentApi.createShipment(orderId, req);
  },

  async printWaybill(orderId: number): Promise<PrintWaybillResponse> {
    return fulfillmentApi.printWaybill(orderId);
  },

  async getTracking(orderId: number): Promise<TrackingResponse> {
    return fulfillmentApi.getTracking(orderId);
  },
};
