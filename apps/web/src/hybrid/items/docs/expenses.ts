// Saved expenses: the confirmed values only (never a photo), in this browser's localStorage, on this device.
// Reads are validated at this boundary; malformed rows are dropped. CSV is built here and downloaded on a click.
import { useSyncExternalStore } from 'react';
import { CATEGORIES, CURRENCIES, type DocFrom, type Receipt } from './extract';

export interface Expense extends Receipt { id: string; savedAt: number; from: DocFrom }

const KEY = 'once.docs.expenses.v1';
const MAX = 500;

const isExpense = (v: unknown): v is Expense => {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return typeof e.id === 'string' && typeof e.savedAt === 'number' && typeof e.merchant === 'string' && typeof e.date === 'string'
    && typeof e.total === 'number' && Number.isFinite(e.total) && typeof e.currency === 'string' && CURRENCIES.includes(e.currency)
    && typeof e.category === 'string' && CATEGORIES.includes(e.category) && (e.from === 'text' || e.from === 'photo');
};

function raw(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
function parse(s: string | null): Expense[] {
  try {
    const v: unknown = JSON.parse(s ?? '[]');
    return Array.isArray(v) ? v.filter(isExpense) : [];
  } catch {
    return [];
  }
}

const listeners = new Set<() => void>();
function write(list: Expense[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full or blocked: the list is not kept */ }
  listeners.forEach((l) => l());
}

export const loadExpenses = (): Expense[] => parse(raw());

export function addExpense(e: Omit<Expense, 'id' | 'savedAt'>, now: number): Expense[] {
  const { merchant, date, total, currency, category, from } = e; // only these fields, whatever the caller passed
  const row: Expense = { id: `exp-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, savedAt: now, merchant: merchant.trim(), date, total, currency, category, from };
  const list = [...loadExpenses(), row].slice(-MAX);
  write(list);
  return list;
}

export const clearExpenses = () => write([]);

// Re-parsed only when the stored text changes, so the snapshot is stable between renders.
let last: { raw: string | null; list: Expense[] } = { raw: null, list: [] };
function snapshot(): Expense[] {
  const r = raw();
  if (r !== last.raw) last = { raw: r, list: parse(r) };
  return last.list;
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useExpenses = (): Expense[] => useSyncExternalStore(subscribe, snapshot);

/** A cell a spreadsheet would not run as a formula, quoted when it needs to be. */
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const formatTotal = (total: number, currency: string) => total.toFixed(currency === 'JPY' ? 0 : 2);

export function expensesCsv(list: Expense[]): string {
  const rows = [['date', 'merchant', 'category', 'total', 'currency'], ...list.map((e) => [e.date, e.merchant, e.category, formatTotal(e.total, e.currency), e.currency])];
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
