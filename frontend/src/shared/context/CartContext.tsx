import React, { createContext, useContext, useState, useEffect } from 'react';

export interface CartItem {
  productId: number;
  title: string;
  price: number;
  quantity?: number;
  maxQuantity?: number;
  returnAllowed?: boolean;
  thumbnailUrl?: string | null;
  condition: string;
  sellerId?: number;
  sellerName?: string;
  location?: string | null;
  addedAt: string;
}

interface CartContextValue {
  items: CartItem[];
  totalCount: number;
  totalAmount: number;
  addToCart: (item: Omit<CartItem, 'addedAt'>) => { success: boolean; message: string };
  updateQuantity: (productId: number, quantity: number) => void;
  removeFromCart: (productId: number) => void;
  removeItems: (productIds: number[]) => void;
  clearCart: () => void;
  isInCart: (productId: number) => boolean;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

const STORAGE_KEY = 'og_cart_items';

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (err) {
      console.warn('Lỗi khi đọc giỏ hàng từ localStorage:', err);
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (err) {
      console.warn('Lỗi khi lưu giỏ hàng vào localStorage:', err);
    }
  }, [items]);

  const isInCart = (productId: number) => items.some((item) => item.productId === productId);

  const addToCart = (item: Omit<CartItem, 'addedAt'>) => {
    if (isInCart(item.productId)) {
      return {
        success: false,
        message: 'Món đồ này đã có trong giỏ hàng của bạn.',
      };
    }

    const qty = Math.max(1, Math.floor(item.quantity ?? 1));
    const newItem: CartItem = {
      ...item,
      quantity: qty,
      addedAt: new Date().toISOString(),
    };

    setItems((prev) => [newItem, ...prev]);
    return {
      success: true,
      message: 'Đã thêm món đồ vào giỏ hàng thành công!',
    };
  };

  const updateQuantity = (productId: number, quantity: number) => {
    const safeQty = Math.max(1, Math.floor(quantity));
    setItems((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;
        const clamped = item.maxQuantity && item.maxQuantity > 0 ? Math.min(safeQty, item.maxQuantity) : safeQty;
        return { ...item, quantity: clamped };
      })
    );
  };

  const removeFromCart = (productId: number) => {
    setItems((prev) => prev.filter((item) => item.productId !== productId));
  };

  const removeItems = (productIds: number[]) => {
    if (!productIds || productIds.length === 0) return;
    const toRemove = new Set(productIds);
    setItems((prev) => prev.filter((item) => !toRemove.has(item.productId)));
  };

  const clearCart = () => {
    setItems([]);
  };

  const totalCount = items.length;
  const totalAmount = items.reduce((sum, item) => sum + (item.price || 0) * Math.max(1, item.quantity ?? 1), 0);

  return (
    <CartContext.Provider
      value={{
        items,
        totalCount,
        totalAmount,
        addToCart,
        updateQuantity,
        removeFromCart,
        removeItems,
        clearCart,
        isInCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useCart = (): CartContextValue => {
  const context = useContext(CartContext);
  if (!context) {
    // Return graceful fallback if rendered outside CartProvider (e.g. in standalone tests)
    return {
      items: [],
      totalCount: 0,
      totalAmount: 0,
      addToCart: () => ({ success: false, message: 'CartProvider missing' }),
      updateQuantity: () => {},
      removeFromCart: () => {},
      removeItems: () => {},
      clearCart: () => {},
      isInCart: () => false,
    };
  }
  return context;
};
