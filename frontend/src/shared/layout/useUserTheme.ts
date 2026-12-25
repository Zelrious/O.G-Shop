import { useInsertionEffect } from 'react';

/** Chạy trước khi vẽ để nút không chuyển màu lúc mở trang. Bật bộ màu v3 cho phần người mua và người bán. Đặt trên <html> để hộp thoại dựng bằng portal cũng nhận; khu vận hành giữ bộ màu cũ. */
export function useUserTheme() {
  useInsertionEffect(() => {
    const root = document.documentElement;
    root.dataset.ui = 'user';
    return () => { delete root.dataset.ui; };
  }, []);
}
