import './BrandLogo.css';

/** Logo v3, luôn nằm trên nền mực. */
export function BrandLogo() {
  return (
    <span className="og-brand-logo">
      <svg viewBox="0 0 34 68" aria-hidden="true" focusable="false">
        <path fillRule="evenodd" d="M34 0H27.2L0 21.76V46.24L27.2 68H34V0ZM17.68 27.2a6.8 6.8 0 1 0 0 13.6 6.8 6.8 0 0 0 0-13.6Z" />
      </svg>
      <b>O.G</b>
      <span>Shop</span>
    </span>
  );
}
