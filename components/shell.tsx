import Link from 'next/link';
import { Radio } from 'lucide-react';

export const productName = 'Neander Customer Feedback';
export const ProductIcon = Radio;

/** The round product logo, for loaders. */
export const ProductLogo = () => <span className="product-logo"><ProductIcon /></span>;

/** The product's name and mark on the team's signed-out screens. auth.tsx renders it. */
export function AuthBrand() {
  return (
    <Link data-ui="auth-brand" href="/">
      <span data-ui="brand-mark" className="rounded-full bg-[var(--product-mark)] text-white" aria-hidden="true"><ProductIcon /></span>
      <span data-ui="brand-name">{productName}</span>
    </Link>
  );
}
