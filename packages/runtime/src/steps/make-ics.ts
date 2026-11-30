import { readDates } from '@once/ai';
import type { StepHandler } from '../context';
import { done, fail, optText, text } from './util';

/** RFC 5545 TEXT escaping. */
const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Folds a content line at 75 octets without splitting a UTF-8 character (RFC 5545 §3.1). */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** YYYY-MM-DD, or any §6 date form that reads as exactly one date. */
export function isoDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return readDates(t).has(t) ? t : null;
  const dates = [...readDates(t)];
  return dates.length === 1 ? dates[0]! : null;
}

/** "HH:MM" (24 h) or "H:MM am/pm" → [hour, minute]. */
export function timeOfDay(s: string): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})\s*(?:([ap])\.?m\.?)?$/i.exec(s.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ampm = m[3]?.toLowerCase();
  if (ampm) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ampm === 'p' ? 12 : 0);
  }
  return h <= 23 && min <= 59 ? [h, min] : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const basic = (iso: string) => iso.replace(/-/g, '');
const utcStamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function slug(s: string, fallback: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || fallback;
}

/** One VEVENT: all-day without a time, else one hour in floating local time. */
export function buildIcs(e: { uid: string; stamp: number; title: string; date: string; time?: [number, number]; notes?: string }): string {
  let start: string;
  let end: string;
  if (e.time) {
    const [h, m] = e.time;
    const endDate = h === 23 ? addDays(e.date, 1) : e.date;
    start = `DTSTART:${basic(e.date)}T${pad(h)}${pad(m)}00`;
    end = `DTEND:${basic(endDate)}T${pad((h + 1) % 24)}${pad(m)}00`;
  } else {
    start = `DTSTART;VALUE=DATE:${basic(e.date)}`;
    end = `DTEND;VALUE=DATE:${basic(addDays(e.date, 1))}`;
  }
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Once//Recipe runtime//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${utcStamp(e.stamp)}`, start, end, `SUMMARY:${esc(e.title)}`,
    ...(e.notes ? [`DESCRIPTION:${esc(e.notes)}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** code.make_ics (side effect: the runner confirms first): saves a calendar file and returns its name. */
export const makeIcs: StepHandler = async (p, { ctx, step }) => {
  const title = text(p, 'title').slice(0, 200);
  if (!title) return fail('title is empty');
  const date = isoDate(text(p, 'date'));
  if (!date) return fail(`not a date: ${text(p, 'date').slice(0, 60)}`);
  const timeText = optText(p, 'time');
  const time = timeText ? timeOfDay(timeText) : undefined;
  if (time === null) return fail(`not a time: ${timeText}`);
  const notes = optText(p, 'notes')?.slice(0, 4000);
  const data = buildIcs({ uid: `${ctx.runId}-${step.id}@once.invalid`, stamp: ctx.now(), title, date, ...(time ? { time } : {}), ...(notes ? { notes } : {}) });
  const name = `${slug(title, 'event')}.ics`;
  await ctx.host.download({ name, mime: 'text/calendar', data });
  return done({ file: name });
};
