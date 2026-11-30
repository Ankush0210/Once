// What an installed automation watches, in words a person recognises at a glance: the product, the store, the
// alert price and the last price read. Built only from data already saved (fields, binding, last run, setup ledger).
import { readPrice } from './price';
import type { Install, LedgerEntry } from './storage';

export interface WatchInfo {
  /** Product (or page) name, short enough for a heading. */
  name: string;
  /** "shop.example", without "www.". Empty when the install has no page. */
  host: string;
  url?: string;
  /** "₹700" for a price alert; undefined otherwise. */
  target?: string;
  /** "₹659", the last price read (or the one found at setup). */
  now?: string;
  /** "₹41 under your price" / "₹12 over your price". */
  gap?: string;
  under?: boolean;
}

const SYMBOL: Record<string, string> = { USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥', CAD: 'C$', AUD: 'A$', NZD: 'NZ$' };
const MAX_NAME = 70;

export function hostOf(url: string | undefined): string {
  try { return url ? new URL(url).hostname.replace(/^www\./, '') : ''; } catch { return ''; }
}

const cut = (s: string) => (s.length > MAX_NAME ? `${s.slice(0, MAX_NAME - 1).trimEnd()}…` : s);
const titleCase = (s: string) => s.replace(/\b\p{Ll}/gu, (c) => c.toUpperCase());

/**
 * A page title without the store's sales wrapping: "Kettle 1.7L - Buy Online at ₹66 | Shop" → "Kettle 1.7L".
 * Falls back to the longest hyphenated word run in the URL path, then to the host.
 */
export function productName(title: string | undefined, url: string | undefined): string {
  const host = hostOf(url).split('.')[0] ?? '';
  const parts = (title ?? '').split(/\s+[|–—-]\s+|\s+:\s+|^[^:]{2,30}:\s+/).map((p) => p.trim()).filter(Boolean);
  const isStore = (p: string) => !!host && p.toLowerCase().replace(/\W/g, '').startsWith(host.toLowerCase().replace(/\W/g, ''));
  const first = parts.find((p) => !isStore(p));
  const clean = first?.replace(/^buy\s+/i, '').replace(/\s+(price( in \w+)?|online|buy online.*)$/i, '').trim();
  if (clean && clean.length >= 3) return cut(clean);
  try {
    const seg = new URL(url ?? '').pathname.split('/').filter((s) => /[\p{L}\d]-\p{L}|\p{L}-[\p{L}\d]/u.test(s)).sort((a, b) => b.length - a.length)[0];
    if (seg) return cut(titleCase(decodeURIComponent(seg).replace(/[-_]+/g, ' ')));
  } catch { /* not a URL: fall through */ }
  return hostOf(url) || 'Product page';
}

/** The page title the setup prompt sent ("Page: <title> (<host>)"), for installs set up before titles were saved. */
export function titleFromSetup(entries: LedgerEntry[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.step !== 'setup' || !e.ok || !e.sent) continue;
    const m = /^Page:\s*(.+?)\s*\([^()]*\)\s*$/m.exec(e.sent);
    if (m) return m[1];
  }
  return undefined;
}

function money(value: number, mark: string | undefined): string {
  const sym = mark ? SYMBOL[mark] ?? `${mark} ` : '';
  const digits = Number.isInteger(value) ? 0 : 2;
  return `${sym}${value.toLocaleString(mark === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;
}

// The result formats runs.ts and configure-price.ts write. The page's price text can hold colons of its own
// ("Price: ₹659", "M.R.P.: ₹1,499 ₹1,299"), so it is cut at the marker the run adds, never at the first colon.
const CHECK_RESULT = /^(.*?)(?:, (?:in|out of) stock)?: (?:not )?below \d+(?:\.\d+)?$/s;
const SETUP_RESULT = /^Found the price: (.*)$/s;

/** The price in a check's result ("₹659, in stock: below 700.00") or a setup's ("Found the price: ₹66.00"). */
function lastPrice(inst: Install): { value: number; mark?: string } | null {
  const r = inst.state.last;
  const text = r?.ok ? CHECK_RESULT.exec(r.result)?.[1] ?? SETUP_RESULT.exec(r.result)?.[1] : undefined;
  const found = text === undefined ? null : readPrice(text);
  if (found) return found;
  return inst.state.binding ? readPrice(inst.state.binding.sampleText) : null;
}

export function watchInfo(inst: Install, entries: LedgerEntry[] = []): WatchInfo {
  const url = typeof inst.fields.url === 'string' ? inst.fields.url : undefined;
  const host = hostOf(url);
  if (inst.catalogId !== 'price-drop') return { name: url ? productName(undefined, url) : inst.title, host, ...(url && { url }) };
  const title = inst.state.binding?.pageTitle ?? titleFromSetup(entries);
  const now = lastPrice(inst);
  const mark = now?.mark;
  const t = Number(inst.fields.target);
  const info: WatchInfo = { name: productName(title, url), host, ...(url && { url }) };
  if (Number.isFinite(t)) info.target = money(t, mark);
  if (now) {
    info.now = money(now.value, mark);
    if (Number.isFinite(t)) {
      const d = Math.round((t - now.value) * 100) / 100;
      info.under = d > 0;
      info.gap = d === 0 ? 'at your price' : `${money(Math.abs(d), mark)} ${d > 0 ? 'under' : 'over'} your price`;
    }
  }
  return info;
}
