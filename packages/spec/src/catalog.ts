import { z } from 'zod';
import { RuleParseSchema } from './bindings';
import { JsonSchema } from './json';
import type { Permission } from './permissions';
import { ActSubStepSchema, type AIKind, type Risk, type Route } from './recipe';

/** Value types a step output field can have; used to type-check references and `forEach`. */
export type OutputType = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'json';
export type OutputShape = Record<string, OutputType>;

export interface CatalogEntry {
  kind: StepKind;
  family: 'code' | 'ai' | 'act';
  /** Schema for `with`. null for AI steps, whose fields are validated by AIStepSchema. */
  params: z.ZodTypeAny | null;
  /** Output fields, or 'schema' when the step's own OutSchema defines them (AI steps). */
  output: OutputShape | 'schema';
  permissions: Permission[];
  /** SE: needs `confirm: true` when manual and is forbidden in background (LLD §3.1). */
  sideEffect: boolean;
  /** BG: 'yes' always allowed in background, 'page_visit' only for that trigger, 'unattended' needs act.unattended. */
  background: 'yes' | 'no' | 'page_visit' | 'unattended';
  compilable: boolean;
  /** Act steps only. */
  risk?: Risk;
  target?: 'required' | 'optional' | 'none';
  /** AI steps only. */
  route?: Route;
}

// Params may be literal values or templates, so scalar params also accept strings.
const str = z.string().max(4000);
const bool = z.union([z.boolean(), str]);
const json = JsonSchema;
const obj = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const none = obj({});

export const CODE_KINDS = [
  'code.read_page', 'code.read_selection', 'code.fetch_page', 'code.diff', 'code.compare', 'code.template',
  'code.regex', 'code.store_get', 'code.store_set', 'code.notify', 'code.inbox', 'code.show', 'code.make_ics',
  'code.download_csv', 'code.copy', 'code.list_tabs', 'code.close_tabs', 'code.capture_tab',
] as const;
export const ACT_KINDS = [
  'act.open', 'act.navigate', 'act.wait', 'act.read', 'act.assert', 'act.click', 'act.type', 'act.select',
  'act.check', 'act.press', 'act.scroll', 'act.download', 'act.screenshot', 'act.sequence', 'act.close',
] as const;
export type CodeKind = (typeof CODE_KINDS)[number];
export type ActKind = (typeof ACT_KINDS)[number];
export type StepKind = CodeKind | AIKind | ActKind;

export const PRESS_KEYS = ['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp'] as const;

/** Shared with TestCase.asserts. */
export const ActAssertSchema = obj({
  target: z.string().optional(),
  exists: bool.optional(),
  textContains: str.optional(),
  urlMatches: str.optional(),
  valueEquals: str.optional(),
});
export type ActAssert = z.infer<typeof ActAssertSchema>;

type CodeSpec = Pick<CatalogEntry, 'params' | 'output' | 'permissions'> & { se?: boolean; bg: CatalogEntry['background']; compilable?: boolean };
const code = (s: CodeSpec) => ({
  family: 'code' as const, params: s.params, output: s.output, permissions: s.permissions,
  sideEffect: s.se ?? false, background: s.bg, compilable: s.compilable ?? false,
});
const CODE: Record<CodeKind, Omit<CatalogEntry, 'kind'>> = {
  'code.read_page': code({ params: obj({ selector: str.optional() }), output: { text: 'string', html: 'string', title: 'string', url: 'string' }, permissions: ['page.read'], bg: 'page_visit' }),
  'code.read_selection': code({ params: none, output: { text: 'string' }, permissions: ['page.read'], bg: 'no' }),
  'code.fetch_page': code({ params: obj({ url: str, selector: str.optional() }), output: { text: 'string', html: 'string', title: 'string', status: 'number' }, permissions: ['net.fetch'], bg: 'yes' }),
  'code.diff': code({ params: obj({ key: str, text: str }), output: { changed: 'boolean', added: 'array', removed: 'array', first: 'boolean' }, permissions: ['storage.local'], bg: 'yes' }),
  'code.compare': code({ params: obj({ left: json, op: z.enum(['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'contains']), right: json }), output: { result: 'boolean' }, permissions: [], bg: 'yes' }),
  'code.template': code({ params: obj({ text: str }), output: { text: 'string' }, permissions: [], bg: 'yes' }),
  'code.regex': code({ params: obj({ text: str, pattern: z.string().max(200), flags: z.string().regex(/^[imsu]{0,4}$/).optional() }), output: { matches: 'array' }, permissions: [], bg: 'yes' }),
  'code.store_get': code({ params: obj({ key: str }), output: { value: 'json' }, permissions: ['storage.local'], bg: 'yes' }),
  'code.store_set': code({ params: obj({ key: str, value: json }), output: {}, permissions: ['storage.local'], bg: 'yes' }),
  'code.notify': code({ params: obj({ title: str, body: str, url: str.optional() }), output: {}, permissions: ['notify'], bg: 'yes' }),
  'code.inbox': code({ params: obj({ title: str, body: str, action: json.optional() }), output: { itemId: 'string' }, permissions: ['storage.local'], bg: 'yes' }),
  'code.show': code({
    params: obj({ text: str.optional(), json: json.optional() }).refine((p) => (p.text === undefined) !== (p.json === undefined), 'give exactly one of text or json'),
    output: {}, permissions: [], bg: 'no',
  }),
  'code.make_ics': code({ params: obj({ title: str, date: str, time: str.optional(), notes: str.optional() }), output: { file: 'string' }, permissions: ['download'], se: true, bg: 'no' }),
  'code.download_csv': code({ params: obj({ rows: json, filename: str }), output: {}, permissions: ['download'], se: true, bg: 'no' }),
  'code.copy': code({ params: obj({ text: str }), output: {}, permissions: ['clipboard.write'], se: true, bg: 'no' }),
  'code.list_tabs': code({ params: obj({ window: z.enum(['current', 'all']).optional() }), output: { tabs: 'array' }, permissions: ['tabs.read'], bg: 'yes' }),
  // In background, closing tabs is proposed through the inbox instead (LLD §3.1 "– (inbox)").
  'code.close_tabs': code({ params: obj({ ids: z.union([z.array(z.number().int()), str]) }), output: {}, permissions: ['tabs.manage'], se: true, bg: 'no' }),
  'code.capture_tab': code({ params: none, output: { image: 'object' }, permissions: ['page.read'], bg: 'no' }),
};

const ai = (route: Route, compilable: boolean) => ({
  family: 'ai' as const, params: null, output: 'schema' as const, permissions: [], sideEffect: false, background: 'yes' as const, compilable, route,
});
const AI: Record<AIKind, Omit<CatalogEntry, 'kind'>> = {
  'ai.extract': ai('local_first', true),
  'ai.classify': ai('local_first', true),
  'ai.rewrite': ai('local_first', false),
  'ai.summarize': ai('local_first', false), // long input → cloud_first is the builder's choice
  'ai.decide': ai('local_first', false),
  'ai.generate': ai('cloud_first', false),
};

type ActSpec = { params: z.ZodTypeAny; output: OutputShape; risk: Risk; target: CatalogEntry['target']; extra?: Permission[] };
const act = (s: ActSpec) => ({
  family: 'act' as const, params: s.params, output: s.output, permissions: ['act.sites' as const, ...(s.extra ?? [])],
  sideEffect: false, background: 'unattended' as const, compilable: false, risk: s.risk, target: s.target,
});
const ACT: Record<ActKind, Omit<CatalogEntry, 'kind'>> = {
  'act.open': act({ params: obj({ url: str, reuse: bool.optional() }), output: { tabId: 'number', url: 'string' }, risk: 'read', target: 'none' }),
  'act.navigate': act({ params: obj({ url: str }), output: { url: 'string' }, risk: 'read', target: 'none' }),
  'act.wait': act({ params: obj({ state: z.enum(['visible', 'hidden', 'url', 'text']), value: str.optional() }), output: {}, risk: 'read', target: 'optional' }),
  'act.read': act({ params: obj({ css: str.optional(), as: z.enum(['text', 'value', 'list']), parse: RuleParseSchema.optional() }), output: { value: 'json' }, risk: 'read', target: 'optional' }),
  'act.assert': act({ params: ActAssertSchema.omit({ target: true }), output: {}, risk: 'read', target: 'optional' }),
  'act.click': act({ params: none, output: {}, risk: 'interact', target: 'required' }),
  'act.type': act({ params: obj({ text: str, clear: bool.optional(), submit: bool.optional() }), output: {}, risk: 'interact', target: 'required' }),
  'act.select': act({ params: obj({ option: str }), output: {}, risk: 'interact', target: 'required' }),
  'act.check': act({ params: obj({ checked: bool }), output: {}, risk: 'interact', target: 'required' }),
  'act.press': act({ params: obj({ key: z.enum(PRESS_KEYS) }), output: {}, risk: 'interact', target: 'none' }),
  'act.scroll': act({ params: obj({ to: z.enum(['top', 'bottom', 'target']) }), output: {}, risk: 'read', target: 'optional' }),
  'act.download': act({ params: none, output: { filename: 'string' }, risk: 'interact', target: 'required', extra: ['download'] }),
  'act.screenshot': act({ params: none, output: { image: 'object' }, risk: 'read', target: 'none' }),
  // Effective risk is the max of its children (risk.ts).
  'act.sequence': act({ params: obj({ steps: z.array(ActSubStepSchema).min(1) }), output: { items: 'array' }, risk: 'read', target: 'none' }),
  'act.close': act({ params: none, output: {}, risk: 'read', target: 'none' }),
};

const withKind = <K extends string>(rec: Record<K, Omit<CatalogEntry, 'kind'>>) =>
  Object.fromEntries(Object.entries(rec).map(([kind, e]) => [kind, { kind, ...(e as Omit<CatalogEntry, 'kind'>) }])) as Record<K, CatalogEntry>;

/** Every step kind (LLD §3.1). Adding a kind: see the add-step-type skill. */
export const CATALOG: Record<StepKind, CatalogEntry> = {
  ...withKind(CODE),
  ...withKind(AI),
  ...withKind(ACT),
};

export const STEP_KINDS = Object.keys(CATALOG) as StepKind[];

export const isKnownKind = (kind: string): kind is StepKind => Object.hasOwn(CATALOG, kind);

/** Safe lookup for untrusted kind strings (never returns prototype members). */
export const catalogEntry = (kind: string): CatalogEntry | undefined => (isKnownKind(kind) ? CATALOG[kind] : undefined);
