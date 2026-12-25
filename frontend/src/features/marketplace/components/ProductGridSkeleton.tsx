import './ProductCard.css';

export function ProductGridSkeleton({ count, columns = 4 }: { count: number; columns?: 3 | 4 }) {
  return (
    <div className={`og-items${columns === 3 ? ' og-items--3' : ''}`} role="status" aria-label="Đang tải sản phẩm...">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="og-item og-item--skeleton" aria-hidden="true">
          <div className="og-skeleton og-item__photo" />
          <div className="og-item__info"><div className="og-skeleton" style={{ height: 20 }} /><div className="og-skeleton" style={{ height: 20, width: '60%' }} /></div>
        </div>
      ))}
    </div>
  );
}
