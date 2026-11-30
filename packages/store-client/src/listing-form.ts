// Listing form helpers shared by the extension Studio and the web Once page. Pure; the server re-checks all of it.
import type { UserProfile } from './types';

export const splitTags = (s: string): string[] => s.split(',').map((t) => t.trim()).filter(Boolean);

/** Price in cents, or null when it isn't a valid amount. */
export function priceCents(s: string): number | null {
  const t = s.trim();
  if (!t) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents <= 100_000 ? cents : null;
}

export interface SellerAccount { uid: string | null; googleLinked: boolean; profile?: Pick<UserProfile, 'sellerEligible'> }

/** Why the price field is off for this account, or undefined when the creator may sell. */
export function priceLockedReason(a: SellerAccount): string | undefined {
  if (!a.uid || !a.googleLinked) return 'Selling needs a Google-linked account.';
  if (!a.profile?.sellerEligible) {
    return 'Selling unlocks after one of your free listings has enough verified runs and a pass rate of at least 80%.';
  }
  return undefined;
}
