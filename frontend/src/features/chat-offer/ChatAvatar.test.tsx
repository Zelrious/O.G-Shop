import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { ChatAvatar } from './ChatAvatar';

describe('ChatAvatar', () => {
  it('shows the partner photo when the server sends an avatar URL', () => {
    const { container } = render(<ChatAvatar name="Nguyễn Văn A" url="https://res.cloudinary.com/og/image/upload/v1/a.png" />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', 'https://res.cloudinary.com/og/image/upload/v1/a.png');
    expect(container.textContent).toBe('');
  });

  it('falls back to the initial without a URL, with a non-https URL, or when the image fails', () => {
    expect(render(<ChatAvatar name="bình" />).container.textContent).toBe('B');
    expect(render(<ChatAvatar name="Cường" url="javascript:alert(1)" />).container.querySelector('img')).toBeNull();

    const { container } = render(<ChatAvatar name="Dũng" url="https://res.cloudinary.com/og/image/upload/v1/gone.png" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('D');
  });
});
