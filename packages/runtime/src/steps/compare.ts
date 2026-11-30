import { toText, type Json } from '@once/spec';
import type { StepHandler } from '../context';
import { done, fail } from './util';

const OPS = ['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'contains'] as const;
type Op = (typeof OPS)[number];

/** A number, or a string that is exactly a number ("24.99", " 3 "). */
function asNumber(v: Json): number | null {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || !v.trim()) return null;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : null;
}

const same = (a: Json, b: Json): boolean => {
  const [x, y] = [asNumber(a), asNumber(b)];
  return x !== null && y !== null ? x === y : JSON.stringify(a) === JSON.stringify(b);
};

function contains(hay: Json, needle: Json): boolean {
  if (Array.isArray(hay)) return hay.some((h) => same(h, needle));
  return toText(hay).toLowerCase().includes(toText(needle).toLowerCase());
}

/**
 * code.compare. eq/ne compare numbers numerically and everything else exactly; lt/gt/lte/gte need two
 * numbers and fail otherwise (a missing price must not read as "no alert"); contains is case-insensitive
 * for text and element equality for lists.
 */
export const compare: StepHandler = async (p) => {
  const op = p.op as Op;
  const left = p.left ?? null;
  const right = p.right ?? null;
  if (!OPS.includes(op)) return fail(`unknown op ${toText(p.op ?? null)}`);
  if (op === 'eq') return done({ result: same(left, right) });
  if (op === 'ne') return done({ result: !same(left, right) });
  if (op === 'contains') return done({ result: contains(left, right) });
  const [a, b] = [asNumber(left), asNumber(right)];
  if (a === null || b === null) return fail(`${op} needs two numbers, got ${JSON.stringify(left)} and ${JSON.stringify(right)}`);
  const result = op === 'lt' ? a < b : op === 'gt' ? a > b : op === 'lte' ? a <= b : a >= b;
  return done({ result });
};
