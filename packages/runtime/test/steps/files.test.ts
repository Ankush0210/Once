import { describe, expect, it } from 'vitest';
import type { Json } from '@once/spec';
import { downloadCsv, toCsv } from '../../src/steps/download-csv';
import { buildIcs, isoDate, makeIcs, timeOfDay } from '../../src/steps/make-ics';
import { envFor, makeCtx } from '../helpers';

/** A small RFC 5545 reader: unfolds lines, splits name;params:value and unescapes TEXT. */
function parseIcs(ics: string) {
  expect(ics.endsWith('\r\n')).toBe(true);
  expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);   // CRLF only
  const lines = ics.replace(/\r\n[ \t]/g, '').split('\r\n').filter(Boolean);
  const stack: string[] = [];
  const events: Record<string, { params: string; value: string }>[] = [];
  for (const line of lines) {
    const m = /^([A-Z-]+)((?:;[^:]*)?):(.*)$/.exec(line);
    expect(m, line).not.toBeNull();
    const [, name, params, raw] = m!;
    if (name === 'BEGIN') { stack.push(raw!); if (raw === 'VEVENT') events.push({}); continue; }
    if (name === 'END') { expect(stack.pop()).toBe(raw); continue; }
    if (stack.at(-1) === 'VEVENT') {
      const value = raw!.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
      events.at(-1)![name!] = { params: params!, value };
    }
  }
  expect(stack).toEqual([]);
  return { lines, events };
}

describe('code.make_ics', () => {
  it('round-trips an all-day event through a parser', () => {
    const ics = buildIcs({ uid: 'r1-cal@once.invalid', stamp: Date.UTC(2026, 10, 28, 9, 5, 7), title: 'Pay bill: Power, water; gas', date: '2026-12-05', notes: 'Amount 84.20\nRef \\ 12' });
    const { lines, events } = parseIcs(ics);
    expect(lines.slice(0, 2)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0']);
    expect(lines).toContain('PRODID:-//Once//Recipe runtime//EN');
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.SUMMARY!.value).toBe('Pay bill: Power, water; gas');
    expect(ics).toContain('SUMMARY:Pay bill: Power\\, water\\; gas\r\n');   // TEXT escaping (RFC 5545 §3.3.11)
    expect(e.DESCRIPTION!.value).toBe('Amount 84.20\nRef \\ 12');
    expect(e.DTSTART).toEqual({ params: ';VALUE=DATE', value: '20261205' });
    expect(e.DTEND).toEqual({ params: ';VALUE=DATE', value: '20261206' });
    expect(e.DTSTAMP!.value).toBe('20261128T090507Z');
    expect(e.UID!.value).toBe('r1-cal@once.invalid');
  });

  it('timed events last one hour, crossing midnight when needed', () => {
    const a = parseIcs(buildIcs({ uid: 'u', stamp: 0, title: 'Call', date: '2026-12-31', time: [9, 30] })).events[0]!;
    expect([a.DTSTART!.value, a.DTEND!.value]).toEqual(['20261231T093000', '20261231T103000']);
    const b = parseIcs(buildIcs({ uid: 'u', stamp: 0, title: 'Late', date: '2026-12-31', time: [23, 15] })).events[0]!;
    expect([b.DTSTART!.value, b.DTEND!.value]).toEqual(['20261231T231500', '20270101T001500']);
  });

  it('folds long lines at 75 octets without splitting characters', () => {
    const title = 'Résumé review with the whole team ✓ '.repeat(6).trim();
    const ics = buildIcs({ uid: 'u', stamp: 0, title, date: '2026-01-02' });
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(parseIcs(ics).events[0]!.SUMMARY!.value).toBe(title);
  });

  it('reads dates and times in the usual forms', () => {
    expect(isoDate('2026-12-05')).toBe('2026-12-05');
    expect(isoDate('5 December 2026')).toBe('2026-12-05');
    expect(isoDate('December 5, 2026')).toBe('2026-12-05');
    expect(isoDate('25/12/2026')).toBe('2026-12-25');
    expect(isoDate('05/12/2026')).toBeNull();   // ambiguous: 5 Dec or 12 May
    expect(isoDate('2026-02-30')).toBeNull();
    expect(isoDate('soon')).toBeNull();
    expect(timeOfDay('09:30')).toEqual([9, 30]);
    expect(timeOfDay('7:05 pm')).toEqual([19, 5]);
    expect(timeOfDay('12:00 a.m.')).toEqual([0, 0]);
    expect(timeOfDay('24:00')).toBeNull();
    expect(timeOfDay('13:00 pm')).toBeNull();
  });

  it('downloads the file and returns its name', async () => {
    const ctx = makeCtx();
    const r = await makeIcs({ title: 'Power bill due', date: '2026-12-05', time: '09:00', notes: 'Pay 84.20' }, envFor(ctx, 'cal'));
    expect(r).toEqual({ ok: true, value: { file: 'power-bill-due.ics' } });
    const file = ctx.host.downloads[0]!;
    expect(file.mime).toBe('text/calendar');
    const e = parseIcs(file.data).events[0]!;
    expect(e.UID!.value).toBe('run1-cal@once.invalid');
    expect(e.DTSTART!.value).toBe('20261205T090000');
  });

  it('fails on a missing title, a bad date or a bad time', async () => {
    const ctx = makeCtx();
    for (const p of [{ title: '', date: '2026-12-05' }, { title: 'X', date: 'tomorrow' }, { title: 'X', date: '2026-12-05', time: 'noon' }] as Record<string, Json>[]) {
      expect(await makeIcs(p, envFor(ctx))).toMatchObject({ ok: false, error: { code: 'STEP_FAILED' } });
    }
    expect(ctx.host.downloads).toEqual([]);
  });
});

/** RFC 4180 reader for the round trip. */
function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]!;
    if (quoted) {
      if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\r' && csv[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; } else cell += c;
  }
  return rows;
}

describe('code.download_csv', () => {
  it('quotes commas, quotes and line breaks (RFC 4180) and round-trips', () => {
    const rows: Json[] = [['name', 'note'], ['Kettle, blue', 'said "hi"'], ['Mug', 'line1\nline2'], [3, null]];
    const csv = toCsv(rows)!;
    expect(csv).toBe('name,note\r\n"Kettle, blue","said ""hi"""\r\nMug,"line1\nline2"\r\n3,\r\n');
    expect(parseCsv(csv)).toEqual([['name', 'note'], ['Kettle, blue', 'said "hi"'], ['Mug', 'line1\nline2'], ['3', '']]);
  });

  it('builds a header from object keys in first-seen order', () => {
    expect(toCsv([{ a: 1, b: 'x' }, { b: 'y', c: true }])).toBe('a,b,c\r\n1,x,\r\n,y,true\r\n');
  });

  it('defuses spreadsheet formulas in text cells', () => {
    expect(parseCsv(toCsv([['=HYPERLINK("x")', '+1', '-2', '@SUM(A1)', 5]])!)).toEqual([["'=HYPERLINK(\"x\")", "'+1", "'-2", "'@SUM(A1)", '5']]);
    expect(toCsv([[-5]])).toBe('-5\r\n');
  });

  it('downloads with a safe .csv name', async () => {
    const ctx = makeCtx();
    expect(await downloadCsv({ rows: [['a']], filename: '../My Orders.CSV' }, envFor(ctx))).toEqual({ ok: true, value: {} });
    expect(ctx.host.downloads[0]).toEqual({ name: 'my-orders.csv', mime: 'text/csv', data: 'a\r\n' });
  });

  it('fails when rows are not a list of lists or of objects', async () => {
    const ctx = makeCtx();
    expect(await downloadCsv({ rows: 'a,b', filename: 'x' }, envFor(ctx))).toMatchObject({ ok: false });
    expect(await downloadCsv({ rows: [['a'], { b: 1 }], filename: 'x' }, envFor(ctx))).toMatchObject({ ok: false });
    expect(ctx.host.downloads).toEqual([]);
  });
});
