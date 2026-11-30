// Checks the installs the Once web page asked to move here (session `hyImport`) before the person is asked, and saves
// the ones they accept. Everything is data: a custom recipe must pass the validator, a saved price rule's locators the
// locator schema, and fields only the catalog item's own (validated as its setup form would).
import { z } from 'zod';
import { LocatorSchema, validateRecipe } from '@once/spec';
import { catalogItem, DEMO_VALIDATE, parseFields, validateFields } from '@hybrid/catalog';
import type { PriceBinding } from '@hybrid/candidates';
import { loadInstalls, saveInstalls, type Install } from '@hybrid/storage';
import { ALLOW_LOCALHOST } from '../shared/env';
import { ImportedInstallSchema } from './import-schema';

const BindingSchema = z.object({
  url: z.string().max(2048),
  priceLocator: LocatorSchema.optional(),
  priceData: z.object({ source: z.enum(['jsonld', 'microdata', 'meta']), key: z.string().max(300), n: z.number().int().nonnegative() }).strict().optional(),
  stockLocator: LocatorSchema.optional(),
  sampleText: z.string().max(2000),
  sampleNear: z.string().max(2000),
  createdBy: z.enum(['L1', 'L2']),
  at: z.number(),
  healedAt: z.number().optional(),
  read: z.literal('render').optional(),
  pageTitle: z.string().max(500).optional(),
}).strict();

export type Checked = { ok: true; inst: Install } | { ok: false; title: string; why: string };

const titleOf = (raw: unknown) => {
  const t = (raw as { title?: unknown } | null)?.title;
  return typeof t === 'string' && t ? t.slice(0, 80) : 'An automation';
};

export function checkImport(raw: unknown, allowLocalhost = ALLOW_LOCALHOST): Checked {
  const p = ImportedInstallSchema.safeParse(raw);
  const title = titleOf(raw);
  if (!p.success) return { ok: false, title, why: 'it is not in a shape Once can read' };
  const m = p.data;
  let fields: Install['fields'] = {};
  let recipe: Install['recipe'];
  if (m.catalogId === 'custom') {
    // Localhost pages only in dev and test builds of the extension.
    const r = validateRecipe(m.recipe, { ...DEMO_VALIDATE, allowLocalhost });
    if (!r.ok) return { ok: false, title, why: 'its recipe did not pass the checks' };
    recipe = r.value;
  } else {
    const item = catalogItem(m.catalogId);
    if (!item) return { ok: false, title, why: 'this extension does not have that automation' };
    const values = Object.fromEntries(item.fields.map((f) => [f.key, String(m.fields[f.key] ?? '')]));
    const errors = Object.values(validateFields(item, values));
    if (errors.length) return { ok: false, title, why: errors[0]!.replace(/\.$/, '') };
    fields = parseFields(item, values);
  }
  let binding: PriceBinding | undefined;
  if (m.state.binding) {
    const b = BindingSchema.safeParse(m.state.binding);
    if (!b.success) return { ok: false, title, why: 'its saved price rule is not valid' };
    binding = b.data;
  }
  const { binding: _raw, ...state } = m.state;
  return {
    ok: true,
    inst: {
      id: m.id, catalogId: m.catalogId as Install['catalogId'], title: m.title, fields, allowCloud: m.allowCloud, paused: m.paused,
      createdAt: m.createdAt, ...(m.configRev !== undefined && { configRev: m.configRev }), ...(recipe && { recipe }),
      ...(m.listing && { listing: m.listing }),
      state: { ...state, ...(binding && { binding }) } as Install['state'],
    },
  };
}

/** Saves accepted installs: a new id is added; one already here gets the page's settings and state, as a new config revision. */
export function acceptImports(list: Install[]): void {
  const all = new Map(loadInstalls().map((i) => [i.id, i]));
  for (const inst of list) {
    const cur = all.get(inst.id);
    all.set(inst.id, cur ? { ...cur, ...inst, configRev: Math.max(cur.configRev ?? 0, inst.configRev ?? 0) + 1 } : inst);
  }
  saveInstalls([...all.values()]);
}
