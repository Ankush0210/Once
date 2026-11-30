/** Price in minor units (LLD §14.1 `price.amount`); 0 is "Free". */
export function formatPrice(amount: number, currency = 'USD'): string {
  if (amount === 0) return 'Free';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount / 100);
}

export function PriceTag({ amount, currency = 'USD' }: { amount: number; currency?: string }) {
  return <span className="once-price">{formatPrice(amount, currency)}</span>;
}
