// `recipes/<id>/bindings/<bindingId>.targets.json`: where each target of an act recipe is on the demo apps.
// The harness builds the v1 binding from it (as configure would) and its fake pickers choose by `names`.
import { isPlainObject } from '@once/spec';

export const TARGETS_SUFFIX = '.targets.json';

export interface TargetSpot {
  /** Demo page path (under DEMO_ORIGIN) where the target is found on v1, e.g. "/demo/shop/checkout". */
  page: string;
  /** Selector of the target on that v1 page. */
  css: string;
  /** Accessible names the right element has (v1, v2): the fake pick models choose the candidate with one of them. */
  names: string[];
}

/** By target key. */
export type TargetSpots = Record<string, TargetSpot>;

const str = (v: unknown) => typeof v === 'string' && v.length > 0;

/** Checks a targets file by hand (no zod in @once/recipes); throws with the file name. */
export function parseTargetSpots(x: unknown, file: string): TargetSpots {
  if (!isPlainObject(x) || Object.keys(x).length === 0) throw new Error(`${file}: must map target keys to { page, css, names }`);
  for (const [k, v] of Object.entries(x)) {
    const ok = isPlainObject(v) && str(v.page) && String(v.page).startsWith('/') && str(v.css)
      && Array.isArray(v.names) && v.names.length > 0 && v.names.every(str) && Object.keys(v).length === 3;
    if (!ok) throw new Error(`${file}: target "${k}" must be { page: "/path", css, names: [..] }`);
  }
  return x as unknown as TargetSpots;
}
