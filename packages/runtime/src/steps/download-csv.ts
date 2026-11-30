import { isPlainObject, toText, type Json } from '@once/spec';
import type { StepHandler } from '../context';
import { slug } from './make-ics';
import { done, fail, text } from './util';

/** RFC 4180 field. Text starting with = + - @ gets a leading ' so spreadsheets don't run page data as a formula. */
function field(v: Json): string {
  let s = toText(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows as lists, or as objects (header = keys in first-seen order). */
export function toCsv(rows: Json[]): string | null {
  let table: Json[][];
  if (rows.every(Array.isArray)) table = rows as Json[][];
  else if (rows.every(isPlainObject)) {
    const objs = rows as Record<string, Json>[];
    const header = [...new Set(objs.flatMap((r) => Object.keys(r)))];
    table = [header, ...objs.map((r) => header.map((h) => r[h] ?? null))];
  } else return null;
  return table.map((r) => r.map(field).join(',')).join('\r\n') + '\r\n';
}

/** code.download_csv (side effect: the runner confirms first). */
export const downloadCsv: StepHandler = async (p, { ctx }) => {
  const rows = p.rows;
  if (!Array.isArray(rows)) return fail('rows must be a list');
  const csv = toCsv(rows);
  if (csv === null) return fail('rows must all be lists or all be objects');
  const name = `${slug(text(p, 'filename').replace(/\.csv$/i, ''), 'export')}.csv`;
  await ctx.host.download({ name, mime: 'text/csv', data: csv });
  return done();
};
