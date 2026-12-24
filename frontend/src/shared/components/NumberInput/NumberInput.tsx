import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { Input, type InputProps } from '../Input/Input';
import { formatNumber } from '../../utils/currency';

interface NumberInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'min' | 'max'> {
  /** Chuỗi chữ số không dấu phân cách; rỗng khi chưa nhập. */
  value: string;
  /** Chỉ được gọi với số hợp lệ. Nội dung sai định dạng nằm lại trong ô và chặn gửi form. */
  onChange: (digits: string) => void;
  min?: number;
  max?: number;
}

const MAX_DIGITS = 13;
const WELL_FORMED = /^(\d+|\d{1,3}(,\d{3})+)?$/;
const digitsOf = (text: string) => text.replace(/\D/g, '');

/** Gõ từng ký tự hoặc xóa trong số đã có dấu phẩy làm lệch nhóm nghìn tạm thời ("1,0000"), khác với dán. */
function isKeystroke(event: Event): boolean {
  const { inputType = '', data } = event as InputEvent;
  if (inputType.startsWith('delete')) return true;
  return (inputType === 'insertText' || inputType === 'insertCompositionText') && /^(\d+|,)$/.test(data ?? '');
}

function problemOf(text: string, keystroke: boolean): string {
  if (/^[-−–]/.test(text)) return 'Không nhận số âm.';
  if (!WELL_FORMED.test(text) && !(keystroke && /^[\d,]*$/.test(text))) return 'Chỉ nhập số nguyên, ví dụ 50,000.';
  return digitsOf(text).replace(/^0+/, '').length > MAX_DIGITS ? `Nhập tối đa ${MAX_DIGITS} chữ số.` : '';
}

/** Ô nhập số nguyên (tiền, số lượng), tự thêm dấu phẩy hàng nghìn khi gõ: 1,000,000. */
export function NumberInput({ value, onChange, min, max, error, ...props }: NumberInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const digitsBeforeCaret = useRef<number | null>(null);
  const [rejected, setRejected] = useState<{ text: string; problem: string } | null>(null);
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setRejected(null);
  }
  const text = rejected ? rejected.text : value === '' ? '' : formatNumber(Number(value));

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
    const problem = rejected ? rejected.problem
      : value === '' ? ''
        : min !== undefined && number < min ? `Nhập từ ${formatNumber(min)} trở lên.`
          : max !== undefined && number > max ? `Nhập tối đa ${formatNumber(max)}.` : '';
    input.current?.setCustomValidity(problem);
  }, [value, min, max, rejected]);

  function change(event: ChangeEvent<HTMLInputElement>) {
    const { value: raw, selectionStart } = event.target;
    const trimmed = raw.trim();
    const problem = problemOf(trimmed, rejected === null && isKeystroke(event.nativeEvent));
    if (problem) {
      setRejected({ text: raw, problem });
      return;
    }
    digitsBeforeCaret.current = digitsOf(raw.slice(0, selectionStart ?? raw.length)).length;
    setRejected(null);
    onChange(digitsOf(trimmed).replace(/^0+(?=\d)/, ''));
  }

  return <Input {...props} ref={input} type="text" inputMode="numeric" autoComplete="off" error={rejected?.problem ?? error} value={text} onChange={change} />;
}
