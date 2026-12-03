export const formatPeriodAxisLabel = (raw: string): string => {
  const trimmed = raw.trim();
  // WEEK format from backend: "2026-W49 (2026-11-30)"
  const weekMatch = trimmed.match(/^\d{4}-W(\d{2})\s*\((\d{4})-(\d{2})-(\d{2})\)$/);
  if (weekMatch) {
    return `${weekMatch[4]}/${weekMatch[3]}`;
  }
  // DAY format: "2026-11-30"
  const dayMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dayMatch) {
    return `${dayMatch[3]}/${dayMatch[2]}`;
  }
  // MONTH format: "2026-11"
  const monthMatch = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    return `${monthMatch[2]}/${monthMatch[1]}`;
  }
  return trimmed;
};

export const formatPeriodFullLabel = (raw: string): string => {
  const trimmed = raw.trim();
  const weekMatch = trimmed.match(/^\d{4}-W(\d{2})\s*\((\d{4})-(\d{2})-(\d{2})\)$/);
  if (weekMatch) {
    return `Tuần ${Number(weekMatch[1])} (${weekMatch[4]}/${weekMatch[3]}/${weekMatch[2]})`;
  }
  const dayMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dayMatch) {
    return `${dayMatch[3]}/${dayMatch[2]}/${dayMatch[1]}`;
  }
  const monthMatch = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    return `Tháng ${monthMatch[2]}/${monthMatch[1]}`;
  }
  if (/^\d{4}$/.test(trimmed)) {
    return `Năm ${trimmed}`;
  }
  return trimmed;
};
