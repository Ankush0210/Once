// Demo-only controls: change the local demo pages (price, stock, layout, results, notice posts) to show alerts and
// healing.
// A "Demo" button in the header opens them as a sheet (right side on desktop, bottom on phones) over a scrim, so they
// never cover the page while closed.
import { Button, Dialog } from '@once/ui';
import { useEffect, useId, useState } from 'react';
import type { AppDeps, DemoPageState } from '../app-deps';
import { demoUrl } from '../catalog';
import { OIcon } from './icons';

const LAYOUTS = [
  { id: 'v1', label: 'Version 1' },
  { id: 'v2', label: 'Version 2' },
] as const;

export function DemoControls({ demo }: { demo: NonNullable<AppDeps['demo']> }) {
  const ids = { price: useId(), stock: useId(), results: useId(), notices: useId(), layout: useId() };
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DemoPageState | null>(null);
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState<string>();
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoadError(false);
    demo.get().then(
      (s) => { if (!live) return; setState(s); setPrice(String(s.price)); setMsg(undefined); },
      () => { if (live) setLoadError(true); },
    );
    return () => { live = false; };
  }, [open, demo, attempt]);

  async function apply(patch: Partial<DemoPageState> | { reset: true }, done: string) {
    try {
      const s = await demo.set(patch);
      setState(s);
      setPrice(String(s.price));
      setMsg(done);
    } catch (e) {
      setMsg(`Not changed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <>
      <Button size="sm" className="o-demo-trigger" aria-label="Demo controls" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <OIcon name="flask" /><span className="o-demo-trigger__text">Demo</span>
      </Button>
      <Dialog
        open={open} title="Demo controls" onClose={() => setOpen(false)}
        description="Demo only. These change the local demo pages, not a real shop. Then press Run now or wait for the next check."
        footer={<Button onClick={() => setOpen(false)}>Close</Button>}
      >
        <div className="o-demo-sheet">
          {loadError && !state ? (
            <div className="once-row">
              <p className="o-error" role="alert">Could not reach the demo pages.</p>
              <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
            </div>
          ) : !state ? <p className="once-muted">Loading…</p> : (
            <div className="o-demo__groups">
              <section className="o-demo__group" aria-labelledby={`${ids.price}-h`}>
                <h3 id={`${ids.price}-h`} className="o-demo__h">Product page</h3>
                <form
                  className="o-demo__price"
                  onSubmit={(e) => { e.preventDefault(); const n = Number(price); if (Number.isFinite(n) && n >= 0) void apply({ price: n }, `Price is now $${n.toFixed(2)}.`); else setMsg('Enter a price of 0 or more.'); }}
                >
                  <label htmlFor={ids.price}>Price</label>
                  <span className="o-inputwrap o-inputwrap--pre">
                    <span className="o-adorn o-adorn--pre" aria-hidden="true">$</span>
                    <input id={ids.price} className="o-input" type="number" inputMode="decimal" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} />
                  </span>
                  <Button size="sm" type="submit">Set price</Button>
                </form>
                <div className="once-check o-demo__check">
                  <input id={ids.stock} type="checkbox" checked={state.inStock} onChange={(e) => void apply({ inStock: e.target.checked }, e.target.checked ? 'Back in stock.' : 'Out of stock.')} />
                  <label htmlFor={ids.stock}>In stock</label>
                </div>
                <div className="o-demo__field">
                  <span id={ids.layout} className="o-demo__label">Page layout</span>
                  <div className="o-seg" role="radiogroup" aria-labelledby={ids.layout} aria-describedby={`${ids.layout}-d`}>
                    {LAYOUTS.map((l) => (
                      <label key={l.id} className="o-seg__opt">
                        <input
                          type="radio" name="demo-layout" value={l.id} checked={state.layout === l.id}
                          onChange={() => void apply({ layout: l.id }, l.id === 'v2' ? 'Layout v2: the saved price rule will fail, so Nano re-locates the price.' : 'Layout v1.')}
                        />
                        <span>{l.label}</span>
                      </label>
                    ))}
                  </div>
                  <p id={`${ids.layout}-d`} className="o-demo__hint">Version 2 moves the price, so the saved rule fails and Gemini Nano finds it again.</p>
                </div>
                <a className="once-btn once-btn--ghost once-btn--sm o-demo__link" href={demoUrl('product')} target="_blank" rel="noreferrer">
                  Open product page<OIcon name="arrow-right" size={14} />
                </a>
              </section>
              <section className="o-demo__group" aria-labelledby={`${ids.results}-h`}>
                <h3 id={`${ids.results}-h`} className="o-demo__h">Results page</h3>
                <div className="once-check o-demo__check">
                  <input id={ids.results} type="checkbox" checked={state.resultsPosted} onChange={(e) => void apply({ resultsPosted: e.target.checked }, e.target.checked ? 'Results are now posted.' : 'Results hidden again.')} />
                  <label htmlFor={ids.results}>Results posted</label>
                </div>
                <a className="once-btn once-btn--ghost once-btn--sm o-demo__link" href={demoUrl('results')} target="_blank" rel="noreferrer">
                  Open results page<OIcon name="arrow-right" size={14} />
                </a>
              </section>
              <section className="o-demo__group" aria-labelledby={`${ids.notices}-h`}>
                <h3 id={`${ids.notices}-h`} className="o-demo__h">Notice board</h3>
                <p className="o-small">New posts added: {state.newPosts}</p>
                {/* The server caps the count and its error shows below, so the limit lives in one place. */}
                <Button size="sm" onClick={() => void apply({ newPosts: state.newPosts + 2 }, 'Added 2 posts to the notice board.')}>Add 2 posts</Button>
                <a className="once-btn once-btn--ghost once-btn--sm o-demo__link" href={demoUrl('notices')} target="_blank" rel="noreferrer">
                  Open notice board<OIcon name="arrow-right" size={14} />
                </a>
              </section>
              <div className="o-demo__reset">
                <Button size="sm" onClick={() => void apply({ reset: true }, 'Demo pages reset.')}><OIcon name="refresh" />Reset demo pages</Button>
              </div>
            </div>
          )}
          <p role="status" className="o-small o-demo__msg">{msg}</p>
        </div>
      </Dialog>
    </>
  );
}
