import type { Json } from '@once/spec';
import type { StepHandler } from '../context';
import { done, fail } from './util';

/** code.list_tabs. */
export const listTabs: StepHandler = async (p, { ctx }) =>
  done({ tabs: (await ctx.host.listTabs(p.window === 'all' ? 'all' : 'current')) as unknown as Json[] });

/** Tab ids from a list of numbers, a list of tab objects, or a single id. */
function idsOf(v: Json | undefined): number[] | null {
  const list = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
  const ids = list.map((x) => (typeof x === 'number' ? x : x !== null && typeof x === 'object' && !Array.isArray(x) ? x.id : null));
  return ids.every((x): x is number => typeof x === 'number' && Number.isInteger(x)) ? ids : null;
}

/** code.close_tabs (side effect: the runner confirms first). */
export const closeTabs: StepHandler = async (p, { ctx }) => {
  const ids = idsOf(p.ids);
  if (!ids) return fail('ids must be a list of tab ids');
  if (ids.length) await ctx.host.closeTabs(ids);
  return done();
};
