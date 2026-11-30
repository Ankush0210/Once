// The step catalog as a compact table for builder prompts (LLD §10). Generated from CATALOG so it can't drift.
import { CATALOG, COMMIT_WORDS, DEFAULT_MIN_SCHEDULE_MINUTES, type CatalogEntry } from '@once/spec';

interface ZodLike { _def: { typeName?: string; schema?: ZodLike; innerType?: ZodLike; values?: readonly string[] }; shape?: Record<string, ZodLike> }

// Reads zod internals by typeName instead of instanceof, so a second zod copy in node_modules can't break it.
const typeName = (z: ZodLike) => z._def.typeName;

function unwrap(z: ZodLike): ZodLike {
  const t = typeName(z);
  if (t === 'ZodEffects' && z._def.schema) return unwrap(z._def.schema);
  if (t === 'ZodOptional' && z._def.innerType) return unwrap(z._def.innerType);
  return z;
}

function paramList(entry: CatalogEntry): string {
  if (!entry.params) return 'instruction, input, output, route, checks, examples?, compile?, image?';
  const obj = unwrap(entry.params as unknown as ZodLike);
  const fields = Object.entries(obj.shape ?? {}).map(([k, v]) => {
    const inner = unwrap(v);
    const values = typeName(inner) === 'ZodEnum' && inner._def.values ? `(${inner._def.values.join('|')})` : '';
    return `${k}${typeName(v) === 'ZodOptional' ? '?' : ''}${values}`;
  });
  return fields.join(', ') || '-';
}

function notes(e: CatalogEntry): string {
  const out: string[] = [];
  if (e.sideEffect) out.push('SE: needs confirm, never in background');
  if (e.family === 'code' && !e.sideEffect) out.push(e.background === 'yes' ? 'background ok' : e.background === 'page_visit' ? 'background only for page_visit' : 'manual only');
  if (e.family === 'ai') out.push(`route ${e.route}${e.compilable ? ', compilable' : ''}`);
  if (e.family === 'act') out.push(e.kind === 'act.sequence' ? 'risk = highest of its sub-steps' : `risk ${e.risk}`, `target ${e.target}`);
  return out.join('; ');
}

/** One line per kind: `kind | params | output | permissions | notes`. */
export function catalogTable(): string {
  const rows = Object.values(CATALOG).map((e) => {
    const output = e.output === 'schema' ? 'per output schema' : Object.keys(e.output).join(', ') || '-';
    const perms = e.family === 'ai' ? 'cloud.ai for cloud help' : e.permissions.join(', ') || '-';
    return `${e.kind} | ${paramList(e)} | ${output} | ${perms} | ${notes(e)}`;
  });
  return ['Step catalog (kind | params | output | permissions | notes):', ...rows].join('\n');
}

/** The hard rules every builder prompt carries (LLD §10 and the project's hard rules). */
export function hardRules(minScheduleMinutes = DEFAULT_MIN_SCHEDULE_MINUTES): string {
  return [
    'Hard rules:',
    '1. Code first. Use code.* steps for anything code can do (fetch, compare, diff, regex, templates, notify). Use ai.* steps only for judgment over text: extract, classify, summarize, rewrite, decide, generate.',
    '2. AI steps only return JSON that matches their output schema; they never act. Add checks: grounded for extracted values, enum for labels.',
    '3. Act steps need targets. Every target has a plain description, an expected role, and a binding of kind "targets" that lists it.',
    // Built from COMMIT_WORDS (LLD §3.3) so the prompt can't drift from run-time detection.
    `4. Mark "commit": true on every target whose click is irreversible: ${COMMIT_WORDS.join(', ')}.`,
    '5. Nothing irreversible in the background. A schedule or page_visit recipe has no side-effect (SE) code steps; its act steps need act.unattended, and each commit pauses for approval, so never put a commit inside an act.sequence with forEach there.',
    '6. Every side-effect (SE) code step has "confirm": true.',
    '7. Declare exactly the permissions the steps use, no more. Add cloud.ai only when cloud help may be needed.',
    '8. Act steps only on the recipe\'s "sites" (match patterns). code.fetch_page only fetches literal https URLs or URLs from url inputs.',
    '9. Never type passwords, card numbers or one-time codes. Never put keys, tokens or passwords in the recipe.',
    '10. Templates: {{inputs.key}}, {{steps.id.field}}, {{item}} and {{index}} inside forEach, {{trigger.url}}, {{run.now}}, {{run.id}}. Filters: trim:N, json, lines:N, lower, number. Reference only earlier steps. forEach is not nested; act.sequence sub-steps are act steps without ids.',
    `11. Schedules run at most every ${minScheduleMinutes} minutes; times are "HH:MM"; monthly days are 1 to 28.`,
  ].join('\n');
}
