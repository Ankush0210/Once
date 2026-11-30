import { describe, expect, it } from 'vitest';
import { ReportRunRequestSchema } from '@once/store-client';
import type { Install, LedgerEntry } from '../src/hybrid/storage';
import { receiptFor } from '../src/hybrid/store/receipt';

const base = { id: 'i1', catalogId: 'custom', title: 'Bill to reminder', fields: {}, allowCloud: false, paused: false, createdAt: 1, state: {} } as unknown as Install;
const fromStore = { ...base, listing: { id: 'bill-due-date', version: '1.2.0', authorName: 'Demo Creator', price: { amount: 0, currency: 'USD' } } } as Install;

const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: 'e1', at: 1, installId: 'i1', automation: 'Bill to reminder', step: 'extract', level: 'L1', ms: 420, ok: true,
  result: 'Northfield Water Services, 48.20', reason: 'Nano passed', calls: { L1: 1, L2: 0 }, sent: 'secret page text', ...over,
});

describe('receiptFor', () => {
  it('is null for installs that did not come from the store', () => {
    expect(receiptFor(base, entry())).toBeNull();
  });

  it('sends counts only and parses with the strict schema', () => {
    const r = receiptFor(fromStore, entry());
    expect(r).toEqual({ recipeId: 'bill-due-date', version: '1.2.0', ok: true, levels: { L0: 0, L1: 1, L2: 0 }, ms: 420 });
    expect(ReportRunRequestSchema.safeParse(r).success).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/secret|Northfield/);
  });

  it('counts each level and carries a failed run as not ok', () => {
    expect(receiptFor(fromStore, entry({ level: 'L2', ok: false }))).toMatchObject({ ok: false, levels: { L0: 0, L1: 0, L2: 1 } });
    expect(receiptFor(fromStore, entry({ level: 'L0' }))?.levels).toEqual({ L0: 1, L1: 0, L2: 0 });
  });

  it('clamps the time into the allowed range', () => {
    expect(receiptFor(fromStore, entry({ ms: -5 }))?.ms).toBe(0);
    const long = receiptFor(fromStore, entry({ ms: 9_000_000 }));
    expect(long?.ms).toBe(3_600_000);
    expect(ReportRunRequestSchema.safeParse(long).success).toBe(true);
  });
});
