// Repair loop (LLD §10): the issues go back to the model with its draft, at most MAX_REPAIRS times.
import { err, isPlainObject, type Issue, type OnceError, type Result } from '@once/spec';

export const MAX_REPAIRS = 2;

/** A failed build. `issues` and `draft` are for the editor, which shows the last draft with its issues. */
export interface DraftError extends OnceError { issues: Issue[]; draft?: unknown }

export interface Rejected { issues: Issue[]; draft?: unknown }
export interface RepairRequest { previous: unknown; issues: Issue[] }

export const issueLines = (issues: Issue[]): string =>
  issues.map((i) => `- rule ${i.rule} at ${i.path || '(top)'}: ${i.message}`).join('\n');

export function repairNote({ previous, issues }: RepairRequest): string {
  return [
    `Your previous answer:\n${JSON.stringify(previous)}`,
    `It failed these checks:\n${issueLines(issues)}`,
    'Fix every issue. Reply with the whole corrected answer in the same JSON format.',
  ].join('\n\n');
}

/** Asks, checks the reply, and sends the issues back up to MAX_REPAIRS times. Cloud errors end the loop. */
export async function withRepairs<T>(
  ask: (repair?: RepairRequest) => Promise<Result<unknown>>,
  check: (reply: unknown) => Result<T, Rejected>,
): Promise<Result<T, DraftError>> {
  let repair: RepairRequest | undefined;
  for (let attempt = 0; ; attempt++) {
    const reply = await ask(repair);
    if (!reply.ok) return err({ ...reply.error, issues: repair?.issues ?? [], draft: repair?.previous });
    const r = check(reply.value);
    if (r.ok) return r;
    if (attempt >= MAX_REPAIRS) {
      return err({ code: 'INVALID_RECIPE', message: `Still has ${r.error.issues.length} issue(s) after ${MAX_REPAIRS} repairs.`, issues: r.error.issues, draft: r.error.draft });
    }
    repair = { previous: r.error.draft ?? reply.value, issues: r.error.issues };
  }
}

/** Reads `{ [field]: "<JSON text>" }`, the envelope for payloads OutSchema can't describe (free-form step params). */
export function readJsonField(reply: unknown, field: string): Result<unknown, Rejected> {
  const text = isPlainObject(reply) ? reply[field] : undefined;
  if (typeof text !== 'string') return err({ issues: [{ rule: 1, path: '', message: `reply must be {"${field}": "<JSON as a string>"}` }] });
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return err({ issues: [{ rule: 1, path: '', message: `${field} is not valid JSON: ${(e as Error).message}` }] });
  }
}
