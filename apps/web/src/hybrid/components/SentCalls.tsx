// What a run sent to the cloud when it made more than one call (a build: plan, then draft). The ledger keeps each
// call's text joined by a "---" line; shown raw, that reads like a rendering bug. Here each call gets its own labelled
// block, and calls that carried the very same text are shown once and say so. Used by the site and the Activity tab.

const JOIN = '\n---\n';
const CALL_NAMES: Record<string, string[]> = { build: ['Plan', 'Draft'] };

/** The text of each cloud call, when `sent` holds one per call; otherwise the whole text as one part. */
export function splitSent(sent: string, cloudCalls: number): string[] {
  const parts = sent.split(JOIN);
  return cloudCalls > 1 && parts.length === cloudCalls ? parts : [sent];
}

/** Characters actually sent: the calls' texts, without the separators the ledger adds between them. */
export const sentChars = (parts: string[]) => parts.reduce((n, p) => n + p.length, 0);

const chars = (n: number) => `${n.toLocaleString('en-US')} characters`;

export function SentCalls({ parts, step }: { parts: string[]; step: string }) {
  const names = CALL_NAMES[step] ?? [];
  const name = (i: number) => names[i] ?? `Call ${i + 1}`;
  const same = parts.length > 1 && parts.every((p) => p === parts[0]);
  if (same) {
    return (
      <div className="o-calls">
        <div className="o-calls__block">
          <p className="o-calls__head">
            Same text · sent in {parts.length} calls ({parts.map((_, i) => name(i).toLowerCase()).join(', ')}) · {chars(parts[0]!.length)} each
          </p>
          <pre className="once-preview o-calls__text" tabIndex={0} aria-label={`Text sent in each of the ${parts.length} calls`}>{parts[0]}</pre>
        </div>
      </div>
    );
  }
  return (
    <div className="o-calls">
      {parts.map((p, i) => (
        <div key={i} className="o-calls__block">
          <p className="o-calls__head">{parts.length === 1 ? 'Exact text sent' : `Call ${i + 1}${names[i] ? ` · ${names[i]}` : ''}`} · {chars(p.length)}</p>
          <pre className="once-preview o-calls__text" tabIndex={0} aria-label={`Text sent in call ${i + 1}`}>{p}</pre>
        </div>
      ))}
    </div>
  );
}
