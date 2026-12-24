import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NumberInput } from './NumberInput';

function Field({ initial = '', min }: { initial?: string; min?: number }) {
  const [value, setValue] = useState(initial);
  return <><NumberInput id="amount" label="Số tiền" min={min} value={value} onChange={setValue} /><output>{value}</output></>;
}

describe('NumberInput', () => {
  it('thêm dấu phẩy hàng nghìn khi gõ và trả về chữ số', () => {
    render(<Field />);
    const input = screen.getByLabelText('Số tiền');
    fireEvent.change(input, { target: { value: '01500000' } });
    expect(input).toHaveValue('1,500,000');
    expect(screen.getByRole('status')).toHaveTextContent('1500000');
    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue('');
  });

  it('giữ con trỏ đúng chỗ khi sửa ở giữa số', () => {
    render(<Field initial="1000" />);
    const input = screen.getByLabelText<HTMLInputElement>('Số tiền');
    input.focus();
    fireEvent.change(input, { target: { value: '12,000', selectionStart: 2, selectionEnd: 2 } });
    expect(input).toHaveValue('12,000');
    expect(input.selectionStart).toBe(2);
  });

  it('báo số nhỏ hơn mức tối thiểu', () => {
    render(<Field initial="0" min={1} />);
    expect(screen.getByLabelText<HTMLInputElement>('Số tiền').validationMessage).toBe('Nhập từ 1 trở lên.');
  });

  it.each(['-50000', '−50,000', '50.000', '1,5', '50,00', '12abc', '12345678901234'])('không đổi "%s" thành số khác và chặn gửi form', (pasted) => {
    const submit = vi.fn();
    render(<form onSubmit={submit}><Field initial="10000" /><button type="submit">Lưu</button></form>);
    const input = screen.getByLabelText<HTMLInputElement>('Số tiền');
    fireEvent.input(input, { target: { value: pasted }, inputType: 'insertFromPaste' });
    expect(input).toHaveValue(pasted);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(input.checkValidity()).toBe(false);
    expect(screen.getByRole('status')).toHaveTextContent('10000');
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(submit).not.toHaveBeenCalled();
  });

  it('nhận lại số hợp lệ sau khi sửa ô bị lỗi', () => {
    render(<Field initial="50000" />);
    const input = screen.getByLabelText<HTMLInputElement>('Số tiền');
    fireEvent.input(input, { target: { value: '-50,000' }, inputType: 'insertText', data: '-' });
    expect(screen.getByRole('alert')).toHaveTextContent('Không nhận số âm.');
    fireEvent.input(input, { target: { value: '50,000' }, inputType: 'deleteContentBackward' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.checkValidity()).toBe(true);
    expect(input).toHaveValue('50,000');
    expect(screen.getByRole('status')).toHaveTextContent('50000');
  });

  it('gõ thêm và xóa trong số đã có dấu phẩy vẫn được', () => {
    render(<Field initial="1000" />);
    const input = screen.getByLabelText('Số tiền');
    fireEvent.input(input, { target: { value: '1,0005' }, inputType: 'insertText', data: '5' });
    expect(input).toHaveValue('10,005');
    fireEvent.input(input, { target: { value: '10,00' }, inputType: 'deleteContentBackward' });
    expect(input).toHaveValue('1,000');
  });
});
