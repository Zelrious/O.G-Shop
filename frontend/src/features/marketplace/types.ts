export interface Category {
  categoryId: number;
  categoryName: string;
  slug: string;
  description: string;
  displayOrder: number;
}

export interface SellerSummary {
  sellerId: number;
  displayName: string;
  trustLabel: string;
}

export interface ProductMedia {
  mediaId: number;
  mediaType: string;
  mediaUrl: string;
  displayOrder: number;
}

export interface ProductSummary {
  productId: number;
  title: string;
  listedPrice: number;
  currency: string;
  condition: string;
  location: string | null;
  thumbnailUrl: string | null;
  category: Category;
  categories?: Category[];
  seller: SellerSummary;
  requiresBuyerEkyc?: boolean;
  createdAt: string;
  agreedPrice?: number | null;
  acceptedOfferId?: number | null;
  /** Tin vẫn công khai nhưng đã hết hàng: hiện nhãn "Hết hàng", không mua được. */
  soldOut?: boolean;
}

export interface ProductDetail {
  productId: number;
  title: string;
  description: string;
  listedPrice: number;
  currency: string;
  condition: string;
  usageDuration: string | null;
  defects: string | null;
  repairHistory: string | null;
  includedAccessories: string | null;
  location: string | null;
  thumbnailUrl: string | null;
  category: Category;
  categories?: Category[];
  seller: SellerSummary;
  media: ProductMedia[];
  requiresBuyerEkyc?: boolean;
  createdAt: string;
  agreedPrice?: number | null;
  acceptedOfferId?: number | null;
  returnAllowed?: boolean | null;
  quantityAvailable?: number | null;
  /** Tin vẫn công khai nhưng đã hết hàng: hiện nhãn "Hết hàng", khóa mua và trả giá. */
  soldOut?: boolean;
  /** Người bán đang tạm ngưng bán (cần xác thực lại danh tính): xem được nhưng không mua được. */
  sellerSuspended?: boolean;
}

export interface PageResponse<T> {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

/** PERSONALIZED: theo lịch sử của Buyer; POPULAR: Buyer chưa có lịch sử; SIMILAR: sản phẩm tương tự. */
export type RecommendationSource = 'PERSONALIZED' | 'POPULAR' | 'SIMILAR';

export interface RecommendationResponse {
  items: ProductSummary[];
  total: number;
  source?: RecommendationSource;
  /** TASK-0146: mã lần trả danh sách; gửi lại khi người dùng bấm vào một món. */
  requestId?: string | null;
}

export interface ProductFilterParams {
  query?: string;
  categoryId?: number;
  categoryIds?: number[];
  condition?: string;
  conditions?: string[];
  minPrice?: number;
  maxPrice?: number;
  page?: number;
  size?: number;
  sort?: string;
}

export const CONDITION_LABELS: Record<string, string> = {
  LIKE_NEW: 'Như mới (Like New)',
  GOOD: 'Tốt (Đã dùng kỹ)',
  FAIR: 'Khá (Trầy xước nhẹ)',
  POOR: 'Cũ (Có hao mòn)',
  FOR_PARTS: 'Rã xác / Lấy linh kiện',
};
