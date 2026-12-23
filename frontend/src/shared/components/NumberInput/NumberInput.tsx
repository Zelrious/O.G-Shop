import { useLayoutEffect, useRef, type ChangeEvent } from 'react';
import { Input, type InputProps } from '../Input/Input';
import { formatNumber } from '../../utils/currency';

interface NumberInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'min' | 'max'> {
  /** Chuỗi chữ số không dấu phân cách; rỗng khi chưa nhập. */
  value: string;
  onChange: (digits: string) => void;
  min?: number;
  max?: number;
}

const MAX_DIGITS = 13;
const digitsOf = (text: string) => text.replace(/\D/g, '');

/** Ô nhập số nguyên (tiền, số lượng), tự thêm dấu phẩy hàng nghìn khi gõ: 1,000,000. */
export function NumberInput({ value, onChange, min, max, ...props }: NumberInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const digitsBeforeCaret = useRef<number | null>(null);
  const text = value === '' ? '' : formatNumber(Number(value));

  // Thêm dấu phẩy làm con trỏ nhảy về cuối, nên đặt lại sau đúng số chữ số đã có bên trái.
  useLayoutEffect(() => {
    if (digitsBeforeCaret.current === null || !input.current) return;
    let position = 0;
    for (let seen = 0; position < text.length && seen < digitsBeforeCaret.current; position += 1) {
      if (text[position] !== ',') seen += 1;
    }
    digitsBeforeCaret.current = null;
    input.current.setSelectionRange(position, position);
  });

  useLayoutEffect(() => {
    const number = Number(value);
    const problem = value === '' ? ''
      : min !== undefined && number < min ? `Nhập từ ${formatNumber(min)} trở lên.`
        : max !== undefined && number > max ? `Nhập tối đa ${formatNumber(max)}.` : '';
    input.current?.setCustomValidity(problem);
  }, [value, min, max]);

  function change(event: ChangeEvent<HTMLInputElement>) {
    const { value: raw, selectionStart } = event.target;
    digitsBeforeCaret.current = digitsOf(raw.slice(0, selectionStart ?? raw.length)).length;
    onChange(digitsOf(raw).replace(/^0+(?=\d)/, '').slice(0, MAX_DIGITS));
  }

  return <Input {...props} ref={input} type="text" inputMode="numeric" autoComplete="off" value={text} onChange={change} />;
}
