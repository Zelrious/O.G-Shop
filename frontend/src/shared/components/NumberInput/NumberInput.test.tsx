import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NumberInput } from './NumberInput';

function Field({ initial = '', min }: { initial?: string; min?: number }) {
  const [value, setValue] = useState(initial);
  return <><NumberInput id="amount" label="Số tiền" min={min} value={value} onChange={setValue} /><output>{value}</output></>;
}

describe('NumberInput', () => {
  it('thêm dấu phẩy hàng nghìn khi gõ và trả về chữ số', () => {
    render(<Field />);
    const input = screen.getByLabelText('Số tiền');
    fireEvent.change(input, { target: { value: '01500000đ' } });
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
});
