// Deterministic demo state kept in localStorage. Pure transitions so tests and snapshots can use them.
import { PRODUCTS, productById } from './data/shop';

export type Layout = 'v1' | 'v2';
export const LAYOUT_KEY = 'demo.layout';
export const STATE_KEY = 'demo.state';

export interface CartLine {
  productId: string;
  qty: number;
}

export interface Order {
  id: string;
  lines: CartLine[];
  total: number;
}

export interface Ticket {
  id: string;
  title: string;
  category: string;
  priority: string;
  description: string;
}

export interface DemoState {
  cart: CartLine[];
  orders: Order[];
  tickets: Ticket[];
  requireSignIn: boolean;
  signedIn: boolean;
}

export const defaultState = (): DemoState => ({ cart: [], orders: [], tickets: [], requireSignIn: false, signedIn: false });

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readLayout(): Layout {
  return storage()?.getItem(LAYOUT_KEY) === 'v2' ? 'v2' : 'v1';
}

export function writeLayout(layout: Layout): void {
  storage()?.setItem(LAYOUT_KEY, layout);
}

export function readState(): DemoState {
  const raw = storage()?.getItem(STATE_KEY);
  if (!raw) return defaultState();
  try {
    const parsed = JSON.parse(raw) as Partial<DemoState>;
    const base = defaultState();
    return {
      cart: Array.isArray(parsed.cart) ? parsed.cart.filter((l) => productById(l.productId) && l.qty > 0) : base.cart,
      orders: Array.isArray(parsed.orders) ? parsed.orders : base.orders,
      tickets: Array.isArray(parsed.tickets) ? parsed.tickets : base.tickets,
      requireSignIn: parsed.requireSignIn === true,
      signedIn: parsed.signedIn === true,
    };
  } catch {
    return defaultState();
  }
}

export function writeState(state: DemoState): void {
  storage()?.setItem(STATE_KEY, JSON.stringify(state));
}

// Reset keeps the layout: the control page sets that separately.
export function resetState(): DemoState {
  const s = defaultState();
  writeState(s);
  return s;
}

export function cartCount(s: DemoState): number {
  return s.cart.reduce((n, l) => n + l.qty, 0);
}

export function cartTotal(lines: CartLine[]): number {
  const cents = lines.reduce((sum, l) => sum + Math.round((productById(l.productId)?.price ?? 0) * 100) * l.qty, 0);
  return cents / 100;
}

export function addToCart(s: DemoState, productId: string): DemoState {
  const p = productById(productId);
  if (!p || !p.inStock) return s;
  const existing = s.cart.find((l) => l.productId === productId);
  const cart = existing
    ? s.cart.map((l) => (l.productId === productId ? { ...l, qty: l.qty + 1 } : l))
    : [...s.cart, { productId, qty: 1 }];
  return { ...s, cart };
}

export function removeFromCart(s: DemoState, productId: string): DemoState {
  return { ...s, cart: s.cart.filter((l) => l.productId !== productId) };
}

export function placeOrder(s: DemoState): { state: DemoState; order?: Order } {
  if (s.cart.length === 0) return { state: s };
  const order: Order = { id: `O-${1001 + s.orders.length}`, lines: s.cart, total: cartTotal(s.cart) };
  return { state: { ...s, cart: [], orders: [...s.orders, order] }, order };
}

export function submitTicket(s: DemoState, fields: Omit<Ticket, 'id'>): { state: DemoState; ticket: Ticket } {
  const ticket: Ticket = { id: `T-${2041 + s.tickets.length}`, ...fields };
  return { state: { ...s, tickets: [...s.tickets, ticket] }, ticket };
}

export const isSignedIn = (s: DemoState): boolean => !s.requireSignIn || s.signedIn;

export function searchProducts(query: string) {
  const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.length === 0) return [];
  return PRODUCTS.map((p) => {
    const hay = `${p.name} ${p.keywords}`.toLowerCase();
    return { p, hits: tokens.filter((t) => hay.includes(t)).length };
  })
    .filter((r) => r.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .map((r) => r.p);
}
