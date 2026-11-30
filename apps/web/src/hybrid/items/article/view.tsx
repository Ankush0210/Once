// What the person sees: the summary under a run, the run's progress with Cancel on the card while it goes, and the
// saved summaries. "On this device" is shown only when the run made no cloud call (run.ts sets onDevice from the
// call count); the cloud is credited only when it wrote the summary (wroteBy).
import { Button } from '@once/ui';
import { useEffect, useState } from 'react';
import { OIcon } from '../../components/icons';
import type { ItemCardProps, ItemResultProps } from '..';
import { cancel, useLive } from './live';
import { fmtChars, fmtSecs, historyOf, missingText, NOT_COMBINED, type WroteBy } from './run';

const ON_DEVICE = 'On this device · nothing left your computer';
const CLOUD = 'Gemini in the cloud wrote this, after your OK on what was sent';
const CLOUD_FAILED = 'Gemini Nano wrote this on this device · the cloud was sent the page after your OK, but its answer failed the checks';

interface Shown {
  url: string; title: string; byline: string | null; date: string | null; summary: string; keyPoints: string[]; onDevice: boolean;
  wroteBy?: WroteBy; combined?: boolean; parts: number; chars: number; nanoMs: number; share: number; missing: number;
}

// Results and summaries saved before wroteBy existed: the cloud wrote it exactly when something was sent.
const byNano = (s: { onDevice: boolean; wroteBy?: WroteBy }) => (s.wroteBy ? s.wroteBy === 'nano' : s.onDevice);

export function Where(s: { onDevice: boolean; wroteBy?: WroteBy }) {
  const text = s.onDevice ? ON_DEVICE : byNano(s) ? CLOUD_FAILED : CLOUD;
  return <p className="o-small o-iconline"><OIcon name={byNano(s) ? 'laptop' : 'cloud'} size={14} />{text}</p>;
}

export function ArticleResult({ output, say }: ItemResultProps) {
  const o = output as unknown as Shown;
  const meta = [o.byline, o.date].filter(Boolean).join(' · ');
  const stats = [`${o.parts} ${o.parts === 1 ? 'part' : 'parts'}`, `${fmtChars(o.chars)} characters`, byNano(o) && o.nanoMs > 0 && `${fmtSecs(o.nanoMs)} on Gemini Nano`].filter(Boolean).join(' · ');
  async function copy() {
    try {
      await navigator.clipboard.writeText([o.title, '', o.summary, '', ...o.keyPoints.map((p) => `- ${p}`), '', o.url].join('\n'));
      say('Copied.');
    } catch {
      say('Could not copy. Select the text and copy it yourself.');
    }
  }
  return (
    <div className="o-stack">
      <h4>{o.title}</h4>
      {meta && <p className="once-muted o-small">{meta}</p>}
      <p className="o-quote">{o.summary}</p>
      <ul>{o.keyPoints.map((p, i) => <li key={i}>{p}</li>)}</ul>
      <p className="once-muted o-small">{stats}</p>
      {o.share < 100 && <p className="o-small">Very long page: the summary covers the first {o.share}% of the page.</p>}
      {o.missing > 0 && <p className="o-small">{missingText(o.missing)}, so the summary leaves {o.missing === 1 ? 'it' : 'them'} out.</p>}
      {o.combined === false && <p className="o-small">{NOT_COMBINED}.</p>}
      <Where onDevice={o.onDevice} wroteBy={o.wroteBy} />
      <Button onClick={() => void copy()}><OIcon name="copy" />Copy summary</Button>
    </div>
  );
}

/** "Part 2 of 5 on Gemini Nano… · 12 s" with Cancel, while a run of this install is going. */
export function Progress({ id }: { id: string }) {
  const live = useLive(id);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  // The status region is always there, empty between runs, so a screen reader announces the first step too. Only the
  // step is announced; the ticking time would talk over it every second.
  return (
    <div className={live ? 'o-small o-iconline' : undefined}>
      {live && <span className="o-spin" aria-hidden="true" />}
      <span role="status">{live ? (live.stopping ? 'Stopping after this step…' : live.text) : ''}</span>
      {live && <span className="once-muted"> · {fmtSecs(Date.now() - live.startedAt)}</span>}
      {live && <Button size="sm" variant="ghost" disabled={live.stopping} onClick={() => cancel(id)}>Cancel</Button>}
    </div>
  );
}

export function ArticleCard({ inst }: ItemCardProps) {
  const saved = historyOf(inst);
  return (
    <>
      <Progress id={inst.id} />
      {saved.length > 0 && (
        <details className="o-small">
          <summary>{saved.length === 1 ? '1 saved summary' : `${saved.length} saved summaries`} (kept on this computer)</summary>
          <ol>
            {saved.map((s, i) => (
              <li key={i}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}<span className="once-sr-only"> (opens in a new tab)</span></a>
                <p>{s.summary}</p>
                {s.shortened && <p className="once-muted">Very long page: the summary covers its beginning only.</p>}
                <Where onDevice={s.onDevice} wroteBy={s.wroteBy} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}
