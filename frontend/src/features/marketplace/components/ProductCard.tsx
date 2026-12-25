import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { PriceTag } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';
import { formatVnd } from '../../../shared/utils/currency';
import { CONDITION_LABELS, type ProductSummary } from '../types';
import './ProductCard.css';

type CardProduct = Pick<ProductSummary, 'productId' | 'title' | 'listedPrice' | 'condition' | 'thumbnailUrl'>
  & Partial<Pick<ProductSummary, 'location' | 'agreedPrice' | 'soldOut'>>;

interface ProductCardProps<T extends CardProduct> {
  product: T;
  /** Thẻ lớn chiếm hai cột và hai hàng của lưới. */
  featured?: boolean;
  onCardClick?: (product: T, event: MouseEvent<HTMLAnchorElement>) => void;
}

function shortLocation(location?: string | null): string {
  const last = location?.split(',').pop()?.trim() ?? '';
  return last.includes('Hồ Chí Minh') ? 'TP. HCM' : last;
}

export function ProductCard<T extends CardProduct>({ product, featured = false, onCardClick }: ProductCardProps<T>) {
  const { title, soldOut } = product;
  const agreed = typeof product.agreedPrice === 'number' && product.agreedPrice > 0;
  const location = shortLocation(product.location);

  return (
    <article className={`og-item${featured ? ' og-item--featured' : ''}${soldOut ? ' og-item--sold' : ''}`}>
      <Link
        to={`/products/${product.productId}`}
        aria-label={`Xem chi tiết ${title}${soldOut ? ' (hết hàng)' : ''}`}
        onClick={onCardClick && ((event) => onCardClick(product, event))}
      >
        <div className="og-item__media">
          <div className="og-item__photo">
            {product.thumbnailUrl
              ? <img src={product.thumbnailUrl} alt="" loading="lazy" />
              : <span><Icon name="image" size={28} />Chưa có ảnh</span>}
          </div>
          <PriceTag size={featured ? 'lg' : 'md'} tone={soldOut ? 'muted' : agreed ? 'agreed' : 'default'}>
            {formatVnd(agreed ? product.agreedPrice : product.listedPrice)}
          </PriceTag>
        </div>
        <div className="og-item__info">
          <h3 title={title}>{title}</h3>
          <p>
            {soldOut
              ? <span className="og-item__chip og-item__chip--sold" data-testid="product-card-sold-out">Hết hàng</span>
              : <span className="og-item__chip">{CONDITION_LABELS[product.condition] ?? product.condition}</span>}
            {agreed && <><span className="og-item__chip og-item__chip--agreed">Giá của bạn</span><del>{formatVnd(product.listedPrice)}</del></>}
            {location && <span className="og-item__place" title={product.location ?? undefined}><Icon name="pin" size={16} /><span>{location}</span></span>}
          </p>
        </div>
      </Link>
    </article>
  );
}
