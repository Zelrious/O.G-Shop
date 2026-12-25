import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ListingForm } from './components/ListingForm';
import { SellerProductDetail } from './types';
import { Category } from '../marketplace/types';

const categories: Category[] = [
  { categoryId: 1, categoryName: 'Điện tử', slug: 'electronics', description: '', displayOrder: 1 },
];

const base: SellerProductDetail = {
  productId: 12, title: 'Bộ ly thủy tinh', description: 'Bộ ly đã qua sử dụng',
  listedPrice: 80000, currency: 'VND', condition: 'GOOD', usageDuration: null,
  defects: null, repairHistory: null, includedAccessories: null, location: null,
  status: 'HIDDEN', thumbnailUrl: null, category: categories[0], categories,
  media: [], requiresBuyerEkyc: false, version: 4, createdAt: '2026-12-01T00:00:00Z', updatedAt: null,
};

describe('Số lượng khi đăng tin', () => {
  it('tin mới mặc định 1 món, nhập 3 món thì báo phí tính trên tổng giá trị và gửi số lượng', () => {
    const submit = vi.fn().mockResolvedValue(undefined);
    render(<ListingForm categories={categories} onSubmit={submit} isSubmitting={false} />);
    const quantity = screen.getByLabelText(/Số lượng/);
    expect(quantity).toHaveValue('1');
    fireEvent.change(screen.getByLabelText(/Giá mỗi món/), { target: { value: '80000' } });
    fireEvent.change(quantity, { target: { value: '3' } });
    expect(screen.getByText(/Phí đăng tin tính trên tổng giá trị 240,000 VNĐ/)).toBeInTheDocument();
    const form = quantity.closest('form')!;
    fireEvent.change(form.querySelector('#listing-title')!, { target: { value: 'Bộ ly thủy tinh' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Điện tử' }));
    fireEvent.change(form.querySelector('#listing-description')!, { target: { value: 'Bộ ly đã qua sử dụng' } });
    fireEvent.submit(form);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ quantity: 3, listedPrice: 80000 }));
  });

  it('không cho giảm dưới số món đã bán hoặc đang giữ', () => {
    const submit = vi.fn();
    render(<ListingForm categories={categories} onSubmit={submit} isSubmitting={false}
      initialData={{ ...base, multiQuantity: true, quantityTotal: 5, quantitySold: 2, quantityAvailable: 2 }} />);
    const quantity = screen.getByLabelText(/Số lượng/);
    expect(quantity).toHaveValue('5');
    fireEvent.change(quantity, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu tin đăng/ }));
    expect(screen.getByText('Đã bán hoặc đang giữ 3 món, không thể giảm xuống dưới số này.')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it('tin cũ chỉ bán 1 món: khóa ô số lượng và không gửi số lượng', () => {
    const submit = vi.fn().mockResolvedValue(undefined);
    render(<ListingForm categories={categories} onSubmit={submit} isSubmitting={false}
      initialData={{ ...base, multiQuantity: false, quantityTotal: 1 }} />);
    expect(screen.getByLabelText(/Số lượng/)).toBeDisabled();
    expect(screen.getByText('Tin đăng này chỉ bán 1 món. Hãy đăng tin mới để bán nhiều món.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Lưu tin đăng/ }));
    expect(submit).toHaveBeenCalledWith(expect.not.objectContaining({ quantity: expect.anything() }));
  });
});
