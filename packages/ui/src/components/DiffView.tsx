export interface DiffLine { op: 'same' | 'add' | 'del'; text: string }

/** Line diff by longest common subsequence. Recipes are small (≤ a few hundred lines), so O(n·m) is fine. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ op: 'same', text: a[i++]! });
      j++;
    } else if (j < b.length && (i >= a.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) out.push({ op: 'add', text: b[j++]! });
    else out.push({ op: 'del', text: a[i++]! });
  }
  return out;
}

const MARK = { same: ' ', add: '+', del: '-' } as const;
const SR = { same: '', add: 'Added: ', del: 'Removed: ' } as const;

export function DiffView({ before, after, label }: { before: string; after: string; label: string }) {
  const lines = diffLines(before, after);
  const added = lines.filter((l) => l.op === 'add').length;
  const removed = lines.filter((l) => l.op === 'del').length;
  return (
    <div>
      <p className="once-muted">
        {added || removed ? `${added} line${added === 1 ? '' : 's'} added, ${removed} removed` : 'No changes'}
      </p>
      <ul className="once-diff" aria-label={label}>
        {lines.map((l, k) => (
          <li key={k} data-op={l.op}>
            <span className="once-diff__mark" aria-hidden="true">{MARK[l.op]}</span>
            {SR[l.op] && <span className="once-sr-only">{SR[l.op]}</span>}
            {l.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
