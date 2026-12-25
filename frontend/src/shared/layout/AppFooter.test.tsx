import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AppFooter } from './AppFooter';

describe('AppFooter', () => {
  it('dẫn tới các trang có thật và nêu đúng đối tác đang tích hợp', () => {
    render(<MemoryRouter><AppFooter /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Giỏ hàng' })).toHaveAttribute('href', '/cart');
    expect(screen.getByRole('link', { name: 'Đơn mua' })).toHaveAttribute('href', '/orders');
    expect(screen.getByRole('link', { name: 'Kênh người bán' })).toHaveAttribute('href', '/seller');
    expect(screen.getByRole('link', { name: 'Khiếu nại' })).toHaveAttribute('href', '/system-complaints');
    expect(screen.getByRole('link', { name: '1900 8888' })).toHaveAttribute('href', 'tel:19008888');
    expect(screen.getByRole('link', { name: 'hotro@oldbutgold.vn' })).toHaveAttribute('href', 'mailto:hotro@oldbutgold.vn');
    expect(screen.getByRole('list', { name: 'Thanh toán' })).toHaveTextContent('VNPayVietQRVisaMastercardThẻ ATM');
    expect(screen.getByRole('list', { name: 'Vận chuyển' })).toHaveTextContent('Giao Hàng Nhanh');
    // Chỉ nêu đơn vị giao đang dùng thật.
    expect(screen.queryByText(/Viettel Post|GHTK/i)).not.toBeInTheDocument();
  });
});
