// The installed card's own lines: which list it watches, its options, counts, the last new posts and the posts on
// the page, each with a link and a Summarise button that summarises that post's own page in full on Gemini Nano
// (the same summariser as Summarise this page), shown under the post with where it was written.
import { Button } from '@once/ui';
import { useRef, useState } from 'react';
import type { ItemCardProps } from '../index';
import { Progress, Where } from '../article/view';
import { track } from '../article/live';
import { savedState, summarisePost, type PostSum } from './full';
import { optionsOf, summariesText } from './options';
import { readData } from './watch';

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The live progress key of an install's post summaries (one at a time per card). */
export const liveKey = (id: string) => `${id}:post`;

interface Row { title: string; link: string; summary?: string }

export function PostsCard({ inst, deps, record }: ItemCardProps) {
  const d = readData(inst.state.data);
  const o = optionsOf(inst.fields);
  // A summary can take a while: its result is saved onto the install as it is then, not as it was at the click.
  const latest = useRef(inst);
  latest.current = inst;
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The progress line empties when a summary ends, so how it ended is said here.
  const [said, setSaid] = useState('');
  const sums = new Map((d.sums ?? []).map((s) => [s.link, s]));
  const can = !!deps && !!record;

  async function summarise(p: Row) {
    if (!deps || !record || busy) return;
    setBusy(p.link);
    setSaid('');
    const live = track(liveKey(inst.id));
    const name = p.title.length > 50 ? `${p.title.slice(0, 50)}…` : p.title;
    try {
      const r = await summarisePost(deps, latest.current, p, o.size, { signal: live.signal, onProgress: (t) => live.progress(`${name}: ${t}`) });
      const cur = latest.current;
      record({ entry: r.entry, state: r.sum ? savedState(cur.state, r.sum) : cur.state });
      setErrors(({ [p.link]: _old, ...rest }) => (r.sum ? rest : { ...rest, [p.link]: r.entry.result }));
      setSaid(r.sum ? `Summary ready under ${name}.` : `No summary: ${r.entry.result}`);
    } finally {
      live.end();
      setBusy(undefined);
    }
  }

  const row = (p: Row) => {
    const sum = sums.get(p.link);
    const error = errors[p.link];
    const label = busy === p.link ? 'Summarising…' : sum ? 'Summarise again' : 'Summarise';
    return (
      <li key={p.link + p.title}>
        <a href={p.link} target="_blank" rel="noopener noreferrer">{p.title}<span className="once-sr-only"> (opens in a new tab)</span></a>
        {p.summary && !sum && <span className="once-muted">: {p.summary}</span>}
        {can && (
          <>
            {' '}
            {/* aria-disabled, not disabled: the clicked button keeps focus while its summary is written. */}
            <Button
              size="sm" variant="ghost" aria-label={`${label}: ${p.title}`}
              aria-disabled={busy !== undefined || undefined} onClick={() => void summarise(p)}
            >
              {label}
            </Button>
          </>
        )}
        {sum && <PostSummary sum={sum} />}
        {error && <p className="o-small o-error">{error}</p>}
      </li>
    );
  };

  return (
    <>
      <p className="o-inst__watch">
        {d.rule?.sample[0] && <span>Watches the list that starts with “{d.rule.sample[0]}”</span>}
        <span>Keywords <strong>{o.only.length ? o.only.join(', ') : 'any post'}</strong></span>
        {o.skip.length > 0 && <span>Skips <strong>{o.skip.join(', ')}</strong></span>}
        <span>Summaries <strong>{summariesText(o)}</strong></span>
        <span>Alert lists <strong>up to {o.maxAlert}</strong></span>
        {d.onPage !== undefined && <span>On the page <strong>{d.onPage}</strong></span>}
        {d.found !== undefined && <span>New since setup <strong>{d.found}</strong></span>}
      </p>
      {can && <Progress id={liveKey(inst.id)} />}
      {can && <p role="status" className="once-sr-only">{said}</p>}
      {d.lastNew?.length ? (
        <div className="o-small">
          <p className="once-muted" id={`posts-new-${inst.id}`}>Last new posts{d.lastNewAt ? ` · ${when(d.lastNewAt)}` : ''}</p>
          <ul aria-labelledby={`posts-new-${inst.id}`}>{d.lastNew.map(row)}</ul>
        </div>
      ) : null}
      {d.posts?.length ? (
        <details className="o-small">
          <summary>Posts on the page · {d.posts.length}</summary>
          <ul>{d.posts.map(row)}</ul>
        </details>
      ) : null}
    </>
  );
}

function PostSummary({ sum }: { sum: PostSum }) {
  return (
    <div className="o-postsum">
      <p>{sum.summary}</p>
      {sum.keyPoints.length > 0 && <ul>{sum.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>}
      <Where onDevice={sum.onDevice} {...(sum.wroteBy && { wroteBy: sum.wroteBy })} />
    </div>
  );
}
