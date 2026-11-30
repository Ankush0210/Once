// Receipt to expense + bill photo (items/docs): code checks, card scrubbing, photo intake, the expense list and CSV,
// and runs through the real router with fake Nano and cloud. All receipts and bills here are invented.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateRecipe, type ImageRef } from '@once/spec';
import { DEMO_VALIDATE } from '../src/hybrid/demo-origin';
import { docs } from '../src/hybrid/items/docs';
import { addExpense, clearExpenses, expensesCsv, loadExpenses } from '../src/hybrid/items/docs/expenses';
import { currencyMarks, readDoc, redactCards, valueProblems, type CloudAsk } from '../src/hybrid/items/docs/extract';
import { fitWithin, MAX_UPLOAD_BYTES, preparePhoto, type Shrink } from '../src/hybrid/items/docs/photo';
import type { Install } from '../src/hybrid/storage';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

const NOW = Date.UTC(2026, 10, 29, 12); // 29 Nov 2026
const RECEIPT = 'Juniper Corner Cafe\n14 Nov 2026 12:41\n2 x Soup 9.00\nTip 1.80\nTOTAL $19.80\nThank you';
const GOOD = { merchant: 'Juniper Corner Cafe', date: '2026-11-14', total: 19.8, currency: 'USD', category: 'meals' };
const PHOTO: ImageRef = { mime: 'image/jpeg', data: 'AAAA' };

const inst = (extra: Partial<Install> = {}): Install => ({
  id: 'i-docs', catalogId: 'docs' as Install['catalogId'], title: 'Receipt to expense', fields: {}, allowCloud: false, paused: false, createdAt: 0, state: {}, ...extra,
});

/** Cloud help on in Settings: only then may a run offer the cloud. */
const cloudOn = inst({ allowCloud: true });

function world() {
  const w = demoWorld();
  return { ...w, deps: { ...w.deps, now: () => NOW, confirmCloud: undefined } };
}

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the store item', () => {
  it('is a manual transform whose recipe validates', () => {
    expect(docs.item.id).toBe('docs');
    expect(docs.item.scheduled).toBe(false);
    expect(docs.run).toBeUndefined();
    const r = validateRecipe(docs.item.recipe, DEMO_VALIDATE);
    expect(r.ok ? [] : r.error).toEqual([]);
    expect(docs.specs.length).toBeGreaterThan(0);
  });
});

describe('code checks on extracted values', () => {
  it('pass a well-formed receipt that is grounded in its text', () => {
    expect(valueProblems('receipt', GOOD, NOW, RECEIPT)).toEqual([]);
  });

  it.each([
    ['a zero total', { total: 0 }, 'total'],
    ['a negative total', { total: -4 }, 'total'],
    ['a total with 3 decimals', { total: 19.801 }, 'total'],
    ['an impossible date', { date: '2026-02-30' }, 'date'],
    ['a date in the future', { date: '2026-12-02' }, 'date'],
    ['a currency the text does not show', { currency: 'EUR' }, 'currency'],
    ['an empty merchant', { merchant: ' ' }, 'merchant'],
  ])('fail %s', (_name, patch, check) => {
    expect(valueProblems('receipt', { ...GOOD, ...patch }, NOW, RECEIPT).map((f) => f.check)).toContain(check);
  });

  it('leave the currency to the person when the text has no currency mark at all (no answer could pass)', () => {
    expect(valueProblems('receipt', GOOD, NOW, 'Juniper Corner Cafe 14 Nov 2026 TOTAL 19.80')).toEqual([]);
    expect(valueProblems('receipt', { ...GOOD, currency: 'XYZ' }, NOW, 'Juniper Corner Cafe 14 Nov 2026 TOTAL 19.80').map((f) => f.check)).toEqual(['currency']);
  });

  it('skip the currency-in-text check without a source (a photo), but still check the code', () => {
    expect(valueProblems('receipt', { ...GOOD, currency: 'EUR' }, NOW)).toEqual([]);
    expect(valueProblems('receipt', { ...GOOD, currency: 'XYZ' }, NOW).map((f) => f.check)).toEqual(['currency']);
  });

  it('let a bill be due in the future, but not with a zero amount', () => {
    const bill = { biller: 'Northfield Water Services', amount: 48.2, currency: 'USD', dueDate: '2026-12-05' };
    expect(valueProblems('bill', bill, NOW, 'Northfield Water Services\nAmount due: $48.20 USD\nPlease pay by 2026-12-05')).toEqual([]);
    expect(valueProblems('bill', { ...bill, amount: 0 }, NOW).map((f) => f.check)).toEqual(['amount']);
  });

  it('read currency marks: symbols, prefixed dollars and codes', () => {
    expect([...currencyMarks('TOTAL $19.80')].sort()).toEqual(['AUD', 'CAD', 'USD']);
    expect([...currencyMarks('Summe 12,40 €')]).toEqual(['EUR']);
    expect([...currencyMarks('A$ 30 and 5 GBP')].sort()).toEqual(['AUD', 'GBP']);
    expect([...currencyMarks('Rs. 450')]).toEqual(['INR']);
    expect([...currencyMarks('no money here')]).toEqual([]);
  });
});

describe('card numbers', () => {
  it('are removed before any model sees the text; other numbers stay', () => {
    const t = redactCards('Paid with 4111 1111 1111 1111\nRef 1234567890123\nTOTAL $19.80');
    expect(t).toContain('[card number removed]');
    expect(t).not.toContain('4111');
    expect(t).toContain('1234567890123'); // fails the Luhn check, so it is not a card number
    expect(t).toContain('$19.80');
  });
});

describe('photo intake', () => {
  const jpeg = (size = 1000) => { const b = new Uint8Array(size); b.set([0xff, 0xd8, 0xff, 0xe0]); return new File([b], 'r.jpg', { type: 'image/jpeg' }); };
  const shrink: Shrink = vi.fn(async (_f, max) => ({ blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), width: max, height: 600 }));

  it('fits the long edge within the limit and never enlarges', () => {
    expect(fitWithin(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
    expect(fitWithin(600, 900, 1280)).toEqual({ width: 600, height: 900 });
  });

  it('shrinks a JPEG and returns it as the exact image that would be sent', async () => {
    const r = await preparePhoto(jpeg(), shrink);
    expect(r).toMatchObject({ ok: true, image: { mime: 'image/jpeg', data: 'AQID' }, note: 'JPEG 1280×600, 1 KB' });
    expect(r.ok && r.url).toBe('data:image/jpeg;base64,AQID');
  });

  it('refuses files that are not JPEG or PNG by their bytes, whatever their name says', async () => {
    const fake = new File([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0, 0, 0, 0])], 'x.jpg', { type: 'image/jpeg' });
    expect(await preparePhoto(fake, shrink)).toMatchObject({ ok: false, error: expect.stringMatching(/JPEG or PNG/) });
  });

  it('refuses empty and too-large files before decoding them', async () => {
    expect(await preparePhoto(new File([], 'e.png'), shrink)).toMatchObject({ ok: false });
    const big = { size: MAX_UPLOAD_BYTES + 1, type: 'image/jpeg', slice: () => new Blob() } as unknown as File;
    expect(await preparePhoto(big, shrink)).toMatchObject({ ok: false, error: expect.stringMatching(/10 MB/) });
  });
});

describe('saved expenses', () => {
  const e = { merchant: 'Juniper Corner Cafe', date: '2026-11-14', total: 19.8, currency: 'USD', category: 'meals', from: 'photo' as const };

  it('keep only the values, on this device, and survive a reload', () => {
    addExpense(e, NOW);
    expect(loadExpenses()).toEqual([expect.objectContaining({ ...e, savedAt: NOW })]);
    expect(localStorage.getItem('once.docs.expenses.v1')).not.toMatch(/base64|image/);
    clearExpenses();
    expect(loadExpenses()).toEqual([]);
  });

  it('drop malformed saved rows instead of trusting them', () => {
    localStorage.setItem('once.docs.expenses.v1', JSON.stringify([{ ...e, id: 'x', savedAt: 1 }, { merchant: 3 }, 'junk']));
    expect(loadExpenses()).toHaveLength(1);
  });

  it('download as CSV with quoting and no spreadsheet formulas', () => {
    const csv = expensesCsv([
      { ...e, id: 'a', savedAt: 1 },
      { ...e, id: 'b', savedAt: 2, merchant: '=HYPERLINK("x"), "Cafe"' },
    ]);
    expect(csv.split('\r\n')[0]).toBe('date,merchant,category,total,currency');
    expect(csv).toContain('2026-11-14,Juniper Corner Cafe,meals,19.80,USD');
    expect(csv).toContain('"\'=HYPERLINK(""x""), ""Cafe"""');
  });
});

describe('reading a receipt', () => {
  it('pasted text: Nano answers, code checks pass, nothing leaves the device', async () => {
    const w = world();
    w.device.setScript([{ json: GOOD }]);
    const r = await readDoc(w.deps, inst(), 'receipt', { text: RECEIPT });
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'extract', calls: { L1: 1, L2: 0 } });
    expect(r.entry.sent).toBeUndefined();
    expect(r.output).toEqual({ kind: 'receipt', from: 'text', values: GOOD });
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('pasted text: a value not in the text fails, Nano retries, then the cloud is offered with the exact prompt', async () => {
    const w = world();
    w.device.setScript([{ json: { ...GOOD, merchant: 'Some Other Shop' } }]);
    w.cloud.setScript([{ json: GOOD }]);
    const asks: CloudAsk[] = [];
    const r = await readDoc(w.deps, cloudOn, 'receipt', { text: RECEIPT }, { askCloud: async (a) => { asks.push(a); return true; } });
    expect(w.device.calls).toHaveLength(2);
    expect(asks).toHaveLength(1);
    expect(asks[0]!.image).toBeUndefined();
    expect(asks[0]!.prompt).toBe(w.cloud.calls[0]!.text); // what was shown is exactly what was sent
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 2, L2: 1 } });
    expect(r.entry.sent).toBe(w.cloud.calls[0]!.text);
  });

  it('declining the cloud sends nothing and says so', async () => {
    const w = world();
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    const r = await readDoc(w.deps, cloudOn, 'receipt', { text: RECEIPT }, { askCloud: async () => false });
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry).toMatchObject({ ok: false, calls: { L2: 0 } });
    expect(r.entry.result).toMatch(/nothing was sent/i);
  });

  it('without a way to ask (a plain text run), the cloud is never used', async () => {
    const w = world();
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    const r = await docs.runText!(w.deps, cloudOn, RECEIPT);
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry.ok).toBe(false);
  });

  it('with cloud help off in Settings (the default), never asks and sends nothing, and says how to turn it on', async () => {
    for (const input of [{ text: RECEIPT }, { image: PHOTO, note: 'n' }]) {
      const w = world();
      w.device.setAvailable(false);
      w.cloud.setScript([{ json: GOOD }]);
      const ask = vi.fn(async () => true);
      const r = await readDoc(w.deps, inst({ allowCloud: false }), 'receipt', input, { askCloud: ask });
      expect(ask).not.toHaveBeenCalled();
      expect(w.cloud.calls).toHaveLength(0);
      expect(r.entry).toMatchObject({ ok: false, calls: { L2: 0 } });
      expect(r.entry.sent).toBeUndefined();
      expect(r.entry.result).toBe('Gemini Nano is not available on this device. Cloud help is off, so nothing was sent. To let the cloud try, turn on Allow cloud help in Settings.');
    }
  });

  it('a text with no currency mark passes on Nano with the currency left to the person: no retry, no cloud', async () => {
    const w = world();
    w.device.setScript([{ json: GOOD }]);
    w.cloud.setScript([{ json: GOOD }]);
    const ask = vi.fn(async () => true);
    const r = await readDoc(w.deps, cloudOn, 'receipt', { text: 'Juniper Corner Cafe\n14 Nov 2026\nTOTAL 19.80' }, { askCloud: ask });
    expect(w.device.calls).toHaveLength(1);
    expect(ask).not.toHaveBeenCalled();
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1' });
    expect(r.output).toMatchObject({ from: 'text', currencyUnsure: true });
    expect(r.entry.result).toMatch(/choose the currency/);
  });

  it('a passed run keeps no read values in the ledger or on the card (they are not saved yet)', async () => {
    for (const input of [{ text: RECEIPT }, { image: PHOTO, note: 'n' }]) {
      const w = world();
      w.device.setScript([{ json: GOOD }]);
      const r = await readDoc(w.deps, inst(), 'receipt', input);
      expect(r.entry.ok).toBe(true);
      for (const kept of [r.entry.result, r.state.last!.result]) {
        expect(kept).not.toContain('Juniper');
        expect(kept).not.toContain('19.8');
        expect(kept).not.toContain('2026-11-14');
      }
      expect(r.output).toMatchObject({ values: GOOD });
    }
  });

  it('a card number in the text never reaches a model', async () => {
    const w = world();
    w.device.setScript([{ json: GOOD }]);
    await readDoc(w.deps, inst(), 'receipt', { text: `${RECEIPT}\nVISA 4111-1111-1111-1111` });
    expect(w.device.calls[0]!.text).not.toContain('4111');
  });

  it('a photo goes to Nano as an image; values come back for the person to confirm', async () => {
    const w = world();
    w.device.setScript([{ json: { ...GOOD, merchant: 'Not In Any Text' } }]);
    const r = await readDoc(w.deps, inst(), 'receipt', { image: PHOTO, note: 'JPEG 10×10, 1 KB' });
    expect(w.device.calls[0]!.opts?.image).toEqual(PHOTO);
    expect(r.entry.ok).toBe(true);
    expect(r.output).toMatchObject({ from: 'photo', values: { merchant: 'Not In Any Text' } });
    expect(r.entry.result).toMatch(/check/i);
  });

  it('a photo the cloud reads: the ask carries the image, the ledger keeps a note, never the image', async () => {
    const w = world();
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    const asks: CloudAsk[] = [];
    const r = await readDoc(w.deps, cloudOn, 'receipt', { image: PHOTO, note: 'JPEG 10×10, 1 KB' }, { askCloud: async (a) => { asks.push(a); return true; } });
    expect(asks[0]!.image).toEqual(PHOTO);
    expect(w.cloud.calls[0]!.opts?.image).toEqual(PHOTO);
    expect(r.entry.sent).toContain('[photo: JPEG 10×10, 1 KB]');
    expect(r.entry.sent).not.toContain(PHOTO.data);
  });

  it('a future date on a photo still fails the code check', async () => {
    const w = world();
    w.device.setScript([{ json: { ...GOOD, date: '2027-01-01' } }]);
    const r = await readDoc(w.deps, inst(), 'receipt', { image: PHOTO, note: 'n' });
    expect(r.entry.ok).toBe(false);
    expect(r.entry.result).toMatch(/date/);
  });

  it('a bill photo gives the biller, amount and due date', async () => {
    const w = world();
    const bill = { biller: 'Lakeview Electric Co-op', amount: 112.75, currency: 'USD', dueDate: '2026-12-09' };
    w.device.setScript([{ json: bill }]);
    const r = await readDoc(w.deps, inst(), 'bill', { image: PHOTO, note: 'n' });
    expect(r.output).toEqual({ kind: 'bill', from: 'photo', values: bill });
  });

  it('the daily cloud limit stops the offer before anything is asked or sent', async () => {
    const w = world();
    w.device.setAvailable(false);
    const quota = { allow: async () => false, spend: vi.fn(async () => {}), remaining: async () => 0 };
    const ask = vi.fn(async () => true);
    const r = await readDoc({ ...w.deps, quota }, cloudOn, 'receipt', { text: RECEIPT }, { askCloud: ask });
    expect(ask).not.toHaveBeenCalled();
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry.result).toMatch(/limit/i);
  });
});
