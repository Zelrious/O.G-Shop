import { useState, type FormEvent } from 'react';
import { Button, Modal, NumberInput } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';
import { formatVnd } from '../../../shared/utils/currency';
import { CONDITION_LABELS, type Category, type ProductFilterParams } from '../types';
import { SORT_OPTIONS } from '../sortOptions';
import './MarketplaceFilters.css';

export interface MarketplaceFiltersProps {
  categories: Category[];
  filters: ProductFilterParams;
  onApplyFilters: (filters: ProductFilterParams) => void;
  onResetFilters: () => void;
}

const PRICE_PRESETS = [
  { label: 'Dưới 1 triệu', min: '', max: '1000000' },
  { label: '1 đến 5 triệu', min: '1000000', max: '5000000' },
  { label: '5 đến 15 triệu', min: '5000000', max: '15000000' },
  { label: 'Trên 15 triệu', min: '15000000', max: '' },
];

const toggled = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
const digits = (value?: number) => (value === undefined ? '' : String(value));

interface FilterFormProps extends MarketplaceFiltersProps {
  /** Chỉ dùng trên di động, nơi ô sắp xếp nằm chung bảng lọc. */
  withSort?: boolean;
}

function FilterForm({ categories, filters, onApplyFilters, onResetFilters, withSort = false }: FilterFormProps) {
  const [categoryIds, setCategoryIds] = useState(filters.categoryIds ?? []);
  const [conditions, setConditions] = useState(filters.conditions ?? []);
  const [minPrice, setMinPrice] = useState(digits(filters.minPrice));
  const [maxPrice, setMaxPrice] = useState(digits(filters.maxPrice));
  const [sort, setSort] = useState(filters.sort ?? 'newest');
  const wrongRange = minPrice !== '' && maxPrice !== '' && Number(minPrice) > Number(maxPrice);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (wrongRange) return;
    onApplyFilters({
      query: filters.query,
      categoryIds: categoryIds.length ? categoryIds : undefined,
      conditions: conditions.length ? conditions : undefined,
      minPrice: minPrice ? Number(minPrice) : undefined,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      sort: withSort ? sort : filters.sort,
    });
  };

  return (
    <form className="og-filters" aria-label="Bộ lọc" onSubmit={submit}>
      {withSort && (
        <fieldset>
          <legend>Sắp xếp</legend>
          {SORT_OPTIONS.map((option) => (
            <label key={option.value} className="og-filters__check">
              <input type="radio" name="sort" checked={sort === option.value} onChange={() => setSort(option.value)} />{option.label}
            </label>
          ))}
        </fieldset>
      )}
      {categories.length > 0 && (
        <fieldset>
          <legend>Danh mục</legend>
          {categories.map((category) => (
            <label key={category.categoryId} className="og-filters__check">
              <input type="checkbox" checked={categoryIds.includes(category.categoryId)} onChange={() => setCategoryIds((list) => toggled(list, category.categoryId))} />{category.categoryName}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Tình trạng</legend>
        <div className="og-filters__chips">
          {Object.entries(CONDITION_LABELS).map(([value, label]) => (
            <button key={value} type="button" className="og-chip" aria-pressed={conditions.includes(value)} onClick={() => setConditions((list) => toggled(list, value))}>{label}</button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Khoảng giá</legend>
        <div className="og-filters__chips">
          {PRICE_PRESETS.map((preset) => {
            const active = minPrice === preset.min && maxPrice === preset.max;
            return (
              <button key={preset.label} type="button" className="og-chip" aria-pressed={active} onClick={() => { setMinPrice(active ? '' : preset.min); setMaxPrice(active ? '' : preset.max); }}>{preset.label}</button>
            );
          })}
        </div>
        <NumberInput label="Giá từ (VNĐ)" placeholder="0" value={minPrice} onChange={setMinPrice} />
        <NumberInput label="Đến (VNĐ)" placeholder="Không giới hạn" value={maxPrice} onChange={setMaxPrice} error={wrongRange ? 'Giá này phải lớn hơn giá từ.' : undefined} />
      </fieldset>
      <div className="og-filters__actions">
        <Button type="submit">Áp dụng</Button>
        <Button type="button" variant="ghost" onClick={onResetFilters}>Đặt lại</Button>
      </div>
    </form>
  );
}

/** Cột lọc bên trái trên máy tính; trên di động là nút mở bảng lọc. Đặt `key` theo bộ lọc đang áp dụng để ô nhập luôn khớp. */
export function MarketplaceFilters(props: MarketplaceFiltersProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <aside className="og-market__side"><FilterForm {...props} /></aside>
      <div className="og-market__open">
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>Lọc và sắp xếp</Button>
      </div>
      {open && (
        <Modal title="Lọc và sắp xếp" closeLabel="Đóng bảng lọc" onClose={() => setOpen(false)}>
          <FilterForm
            {...props}
            withSort
            onApplyFilters={(next) => { setOpen(false); props.onApplyFilters(next); }}
            onResetFilters={() => { setOpen(false); props.onResetFilters(); }}
          />
        </Modal>
      )}
    </>
  );
}

function priceLabel({ minPrice, maxPrice }: ProductFilterParams): string {
  if (minPrice !== undefined && maxPrice !== undefined) return `${formatVnd(minPrice, false)} đến ${formatVnd(maxPrice)}`;
  return minPrice !== undefined ? `Từ ${formatVnd(minPrice)}` : `Đến ${formatVnd(maxPrice)}`;
}

/** Các điều kiện đang lọc, bấm để bỏ từng điều kiện. */
export function ActiveFilters({ categories, filters, onApplyFilters, onResetFilters }: MarketplaceFiltersProps) {
  const chips: { key: string; label: string; next: ProductFilterParams }[] = [];
  if (filters.query) chips.push({ key: 'query', label: `“${filters.query}”`, next: { ...filters, query: undefined } });
  for (const id of filters.categoryIds ?? []) {
    const name = categories.find((category) => category.categoryId === id)?.categoryName;
    if (name) chips.push({ key: `category-${id}`, label: name, next: { ...filters, categoryIds: filters.categoryIds?.filter((item) => item !== id) } });
  }
  for (const value of filters.conditions ?? []) {
    chips.push({ key: value, label: CONDITION_LABELS[value] ?? value, next: { ...filters, conditions: filters.conditions?.filter((item) => item !== value) } });
  }
  if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
    chips.push({ key: 'price', label: priceLabel(filters), next: { ...filters, minPrice: undefined, maxPrice: undefined } });
  }
  if (chips.length === 0) return null;
  return (
    <div className="og-active-filters" role="group" aria-label="Đang lọc theo">
      {chips.map((chip) => (
        <button key={chip.key} type="button" aria-label={`Bỏ lọc ${chip.label}`} onClick={() => onApplyFilters(chip.next)}>{chip.label}<Icon name="close" size={14} /></button>
      ))}
      <Button variant="ghost" size="sm" onClick={onResetFilters}>Xóa hết</Button>
    </div>
  );
}
