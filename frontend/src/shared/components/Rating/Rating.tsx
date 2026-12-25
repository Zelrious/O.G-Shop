import { Icon } from '../Icon/Icon';
import './Rating.css';

export function Rating({ value }: { value: number }) {
  return (
    <span className="og-rating" role="img" aria-label={`${value} trên 5 sao`}>
      {[1, 2, 3, 4, 5].map((star) => <Icon key={star} name="star" size={16} className={star <= value ? 'is-on' : undefined} />)}
    </span>
  );
}
