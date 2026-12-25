import { authApi } from '../auth/authApi';

export type ServerCartAvailabilityStatus =
  | 'OK'
  | 'INSUFFICIENT_STOCK'
  | 'OUT_OF_STOCK'
  | 'BLOCKED'
  | 'UNAVAILABLE';

export interface ServerCartItem {
  productId: number;
  title: string;
  listedPrice: number;
  /** Giá Người bán đã chấp nhận cho Người mua này, chỉ áp cho 1 món. */
  agreedPrice?: number | null;
  acceptedOfferId?: number | null;
  quantity: number;
  quantityAvailable: number;
  returnAllowed: boolean | null;
  thumbnailUrl: string | null;
  condition: string;
  sellerId: number;
  sellerName: string;
  location: string | null;
  requiresBuyerEkyc: boolean;
  productStatus: string | null;
  workflowModel: string | null;
  availabilityStatus: ServerCartAvailabilityStatus;
  availabilityMessage: string | null;
  itemVersion: number;
  addedAt: string;
}

export interface ServerCartResponse {
  cartId: number | null;
  ownerUserId: number;
  cartVersion: number;
  totalItems: number;
  totalQuantity: number;
  referenceTotalAmount: number;
  replayed: boolean;
  updatedAt: string | null;
  items: ServerCartItem[];
}

export interface ImportCartItemInput {
  productId: number;
  quantity: number;
}

export interface ImportItemOutcome {
  productId: number;
  requestedQuantity: number;
  appliedQuantity: number;
  status: 'IMPORTED' | 'ADJUSTED' | 'REJECTED';
  code: string;
  message: string;
}

export interface ServerImportCartResponse {
  importKey: string;
  replayed: boolean;
  importedCount: number;
  adjustedCount: number;
  rejectedCount: number;
  outcomes: ImportItemOutcome[];
  cart: ServerCartResponse;
}

export interface CartApiError extends Error {
  code?: string;
  status?: number;
}

interface ApiErrorBody {
  message?: string;
  code?: string;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiErrorBody;
    const message = body.message || `Thao tác giỏ hàng không thành công (${res.status}).`;
    const prefix = /^([A-Z][A-Z0-9_]+):\s*/.exec(message);
    const err = new Error(prefix ? message.slice(prefix[0].length) : message) as CartApiError;
    err.code = prefix?.[1] ?? body.code;
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

export function createCartCommandKey(action: string, productId?: number): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  return productId !== undefined ? `CART-${action}-${productId}-${rand}` : `CART-${action}-${rand}`;
}

export const cartApi = {
  async getCart(signal?: AbortSignal): Promise<ServerCartResponse> {
    const res = await authApi.authorizedFetch('/commerce/cart', signal ? { signal } : undefined);
    return handleResponse<ServerCartResponse>(res);
  },

  async addItem(input: {
    productId: number;
    quantity: number;
    commandKey?: string;
  }): Promise<ServerCartResponse> {
    const res = await authApi.authorizedFetch('/commerce/cart/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: input.productId,
        quantity: input.quantity,
        commandKey: input.commandKey ?? createCartCommandKey('ADD', input.productId),
      }),
    });
    return handleResponse<ServerCartResponse>(res);
  },

  async updateItemQuantity(
    productId: number,
    input: {
      quantity: number;
      expectedItemVersion?: number | null;
      commandKey?: string;
    }
  ): Promise<ServerCartResponse> {
    const res = await authApi.authorizedFetch(`/commerce/cart/items/${productId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quantity: input.quantity,
        expectedItemVersion: input.expectedItemVersion ?? undefined,
        commandKey: input.commandKey ?? createCartCommandKey('QTY', productId),
      }),
    });
    return handleResponse<ServerCartResponse>(res);
  },

  async removeItem(productId: number, commandKey?: string): Promise<ServerCartResponse> {
    const key = commandKey ?? createCartCommandKey('DEL', productId);
    const params = new URLSearchParams({ commandKey: key });
    const res = await authApi.authorizedFetch(`/commerce/cart/items/${productId}?${params.toString()}`, {
      method: 'DELETE',
    });
    return handleResponse<ServerCartResponse>(res);
  },

  async clearCart(commandKey?: string): Promise<ServerCartResponse> {
    const key = commandKey ?? createCartCommandKey('CLEAR');
    const params = new URLSearchParams({ commandKey: key });
    const res = await authApi.authorizedFetch(`/commerce/cart?${params.toString()}`, {
      method: 'DELETE',
    });
    return handleResponse<ServerCartResponse>(res);
  },

  async importLocalCart(
    input: {
      importKey: string;
      items: ImportCartItemInput[];
    },
    signal?: AbortSignal
  ): Promise<ServerImportCartResponse> {
    const res = await authApi.authorizedFetch('/commerce/cart/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      ...(signal ? { signal } : {}),
    });
    return handleResponse<ServerImportCartResponse>(res);
  },
};

