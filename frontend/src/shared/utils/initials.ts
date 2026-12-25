/** Chữ cái đại diện khi chưa có ảnh: hai từ cuối của tên. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[words.length - 2][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 1)).toUpperCase();
}
