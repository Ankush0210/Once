// The marketing site at /hybrid.html: a dark control room whose hero is a run log. Every number on it is either
// true by design (setup is cloud once, a check is plain code) or counted from this browser's Activity ledger and
// labelled "on this device". Anything illustrative says so where it appears.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CATALOG } from '../catalog';
import { fmtTime, LevelTag, SimTag } from '../components/bits';
import { LevelScale, RunPlan, StoreSpecs } from '../components/brand';
import { parseSendPreview } from '../components/preview';
import { SendPreview } from '../components/SendPreview';
import { SentCalls, sentChars, splitSent } from '../components/SentCalls';
import { DEFAULT_DESCRIPTION } from '../samples';
import { loadLedger, summarizeLedger, type LedgerEntry, type LedgerLevel } from '../storage';
import { ledgerSource, modelCalls, sampleRuns, timed, type LedgerSource, type SiteRun } from './runs-source';
import './site.css';

const APP = '#/app';
const CREATE = '#/app/create';
const LOG_LINES = 6;
const LOG_EVERY_MS = 2200;

function useReducedMotion(): boolean {
  const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  const [reduce, setReduce] = useState(() => query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const on = () => setReduce(query.matches);
    query.addEventListener?.('change', on);
    return () => query.removeEventListener?.('change', on);
  }, [query]);
  return reduce;
}

/** True once the element has scrolled into view (at once when motion is off or there is no observer). */
function useSeen<T extends Element>(still: boolean): [RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    if (still || typeof IntersectionObserver === 'undefined' || !ref.current) { setSeen(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true); }, { threshold: 0.3 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [still, seen]);
  return [ref, seen];
}

const pad = (n: number) => String(n).padStart(2, '0');
const LEVEL_WORD: Record<LedgerLevel, string> = { L0: 'no model: code checked the rule', L1: 'Gemini Nano, on this device', L2: 'cloud, every word logged' };
const took = (r: SiteRun) => (timed(r) ? `${r.ms.toLocaleString('en-US')} ms` : '—');

export function Site() {
  const ledger = useMemo(() => loadLedger(), []);
  const source = ledgerSource(ledger);
  const reduce = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const still = reduce || paused;
  const now = useMemo(() => Date.now(), []);
  const samples = useMemo(() => sampleRuns(now), [now]);
  // The hero replays this browser's own runs (newest 24) as soon as there is one; until then, labelled samples.
  const ownLog = source === 'device';
  const heroRuns: SiteRun[] = ownLog ? ledger.slice(-24) : samples;

  return (
    <div className={`s-site${still ? ' s-still' : ''}`}>
      <a className="s-skip" href="#s-main">Skip to content</a>
      <header className="s-bar">
        <a className="s-mark" href="#top"><span className="s-mark__box" aria-hidden="true" />Once</a>
        <nav className="s-nav" aria-label="Sections">
          <a href="#levels"><span>01</span> Levels</a>
          <a href="#store"><span>02</span> Store</a>
          <a href="#heal"><span>03</span> Heal</a>
          <a href="#ledger"><span>04</span> Ledger</a>
          <a href="#create"><span>05</span> Create</a>
        </nav>
        <a className="s-btn s-btn--acid s-btn--sm" href={APP}>Launch the app <span aria-hidden="true">→</span></a>
      </header>

      <main id="s-main">
        <section className="s-hero" id="top" aria-labelledby="s-hero-h">
          <div className="s-wrap s-hero__grid">
            <div className="s-hero__head">
              <p className="s-kicker"><span className="s-dot" aria-hidden="true" />Browser automations that run on your device</p>
              <h1 id="s-hero-h" className="s-display" tabIndex={-1}>
                <span>The cloud</span> <span>sets it up</span> <span className="s-acid">once.</span>
              </h1>
            </div>
            <RunLog runs={heroRuns} own={ownLog} still={still} paused={paused} reduce={reduce} onPause={setPaused} />
            <div className="s-hero__foot">
              <p className="s-hero__sub">
                The cloud writes the rule once; <em>your</em> browser runs it, usually with
                <strong> no model at all</strong>. When a page changes, Gemini Nano fixes the rule on the device.
              </p>
              <div className="s-ctas">
                <a className="s-btn s-btn--acid" href={APP}>Launch the app <span aria-hidden="true">→</span></a>
                <a className="s-btn s-btn--line" href="#ledger">What reaches the cloud <span aria-hidden="true">↓</span></a>
              </div>
            </div>
          </div>
        </section>

        <div className="s-ticker" aria-hidden="true">
          <div className="s-ticker__track">
            {[0, 1].map((k) => (
              <span key={k} className="s-ticker__set">
                <span>Setup: cloud, once.</span><i>/</i><span>Runs: on your device.</span><i>/</i>
                <span className="s-acid">Most checks: no model at all.</span><i>/</i><span>A price check costs $0 in model fees.</span><i>/</i>
                <span>Page changed? Nano fixes the rule.</span><i>/</i><span>Every cloud request: logged word for word.</span><i>/</i>
              </span>
            ))}
          </div>
        </div>

        <Levels />
        <Store still={still} />
        <Heal still={still} />
        <Ledger source={source} ledger={ledger} samples={samples} />
        <Create still={still} />

        <section className="s-final" aria-labelledby="s-final-h">
          <a className="s-final__link" href={APP}>
            <span className="s-final__k">Set it up once. Run it on your device.</span>
            <span id="s-final-h" className="s-display s-final__t">
              <span className="s-final__w">Launch</span> <span className="s-final__w">the app<FinalArrow /></span>
            </span>
          </a>
        </section>
      </main>

      <footer className="s-foot">
        <div className="s-wrap s-foot__row">
          <span className="s-mark s-mark--sm"><span className="s-mark__box" aria-hidden="true" />Once</span>
          <span>Built on Firebase AI Logic hybrid inference · Gemini Nano in Chrome · Gemini in the cloud · App Check.</span>
          <span>Built for #BuildHybridAI. Samples on this page say so; your own runs stay in this browser.</span>
        </div>
      </footer>
    </div>
  );
}

/** The final CTA's arrow, drawn so its stroke matches the heavy type (a text arrow is a hairline at this size). */
function FinalArrow() {
  return (
    <svg className="s-final__arrow" viewBox="0 0 100 64" aria-hidden="true" focusable="false">
      <path d="M2 32H82M54 5l28 27-28 27" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="butt" strokeLinejoin="miter" />
    </svg>
  );
}

// ---------- Hero: the run log and the model-call counter ----------

function RunLog({ runs, own, still, paused, reduce, onPause }: {
  runs: SiteRun[]; own: boolean; still: boolean; paused: boolean; reduce: boolean; onPause: (p: boolean) => void;
}) {
  // Start a few lines in, so the first screen already reads as a feed.
  const start = Math.min(runs.length, LOG_LINES);
  const [shown, setShown] = useState(start);
  useEffect(() => {
    if (still || runs.length === 0) return;
    const t = setInterval(() => setShown((n) => n + 1), LOG_EVERY_MS);
    return () => clearInterval(t);
  }, [still, runs.length]);

  // `shown` counts lines pushed so far; the log loops, shifting time by one loop each pass.
  const span = runs.length > 1 ? runs[runs.length - 1]!.at - runs[0]!.at + 2 * 60_000 : 60_000;
  const lines = [];
  for (let i = shown - 1; i >= Math.max(0, shown - LOG_LINES); i--) {
    const r = runs[i % runs.length]!;
    lines.push({ key: i, run: r, at: r.at + Math.floor(i / runs.length) * span });
  }
  const current = lines[0];
  // Only the viewer's own runs earn a ratio, over the whole replay (so it does not drift while the log scrolls).
  const noModel = runs.filter((r) => modelCalls(r) === 0).length;
  const calls = current ? modelCalls(current.run) : 0;

  return (
    <div className="s-console s-hero__console" role="region" aria-label="Run log">
      <div className="s-console__head">
        <span className="s-rec" aria-hidden="true" />
        <strong>Run log</strong>
        <span className="s-console__src">
          {own ? <>On this device · your last {runs.length} {runs.length === 1 ? 'run' : 'runs'}, replayed from the Activity log</> : <>Sample runs · <a href={APP}>run your own <span aria-hidden="true">→</span></a></>}
        </span>
        {!reduce && (
          <button type="button" className="s-console__pause" aria-pressed={paused} onClick={() => onPause(!paused)}>
            {paused ? 'Play motion' : 'Pause motion'}
          </button>
        )}
      </div>
      {current && (
        <div className="s-counter">
          <p key={shown} className={`s-counter__num${calls === 0 ? '' : ' s-counter__num--used'}`}>{calls}</p>
          <div className="s-counter__side">
            <p className="s-counter__label">Model calls<br />in the latest run</p>
            <p className="s-counter__level">
              <span className="s-counter__at">{fmtTime(current.at)} <span aria-hidden="true">↓</span></span>
              <LevelTag level={current.run.level} size="sm" />
              <span>{current.run.automation} · {current.run.ok ? LEVEL_WORD[current.run.level] : 'the page did not load; no model was asked'}</span>
            </p>
            {own ? (
              <p className="s-counter__tally">On this device: <b>{noModel} of {runs.length}</b> runs used no model</p>
            ) : (
              <p className="s-counter__tally"><a href="#ledger">Your real split: the Activity ledger, on this device <span aria-hidden="true">↓</span></a></p>
            )}
          </div>
        </div>
      )}
      <ol className="s-log">
        {lines.map((l, i) => (
          <li key={l.key} className={`s-log__line${i === 0 ? ' s-log__line--new' : ''}${l.run.ok ? '' : ' s-log__line--fail'}`}>
            <span className="s-log__t">{fmtTime(l.at)}</span>
            <span className="s-log__lv"><LevelTag level={l.run.level} size="sm" /></span>
            <span className="s-log__au">{l.run.automation}</span>
            <span className="s-log__ms">{took(l.run)}</span>
            <span className="s-log__why">{l.run.ok ? '' : 'Failed: '}{l.run.reason}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------- 01 Levels: the type scale ----------

function Levels() {
  return (
    <section className="s-sec" id="levels" aria-labelledby="s-levels-h">
      <div className="s-wrap">
        <header className="s-sec__head">
          <p className="s-sec__no">01 / Three levels</p>
          <h2 id="s-levels-h" className="s-display s-h2 s-h2--levels"><span>Three levels.</span> <span>Always the <span className="s-acid">smallest.</span></span></h2>
          <p className="s-lede">
            Once tries the smallest level that works. The big model thinks once, at setup, and turns its answer into a rule;
            from then on no model is needed to check it. Word sizes show the order Once tries them, not measured shares.
            Your real split is in the ledger below.
          </p>
        </header>
        <LevelScale />
      </div>
    </section>
  );
}

// ---------- 02 Store: the price tag, then the four automations ----------

function Countdown({ still }: { still: boolean }) {
  const [left, setLeft] = useState(120);
  useEffect(() => {
    if (still) return;
    const t = setInterval(() => setLeft((s) => (s <= 1 ? 120 : s - 1)), 1000);
    return () => clearInterval(t);
  }, [still]);
  return <>{Math.floor(left / 60)}:{pad(left % 60)}</>;
}

function PriceTag({ still }: { still: boolean }) {
  return (
    <figure className="s-tag">
      <div className="s-tag__string" aria-hidden="true" />
      <div className="s-tag__card">
        <span className="s-tag__hole" aria-hidden="true" />
        <p className="s-tag__k">Price drop alert</p>
        <p className="s-tag__item">Blue enamel kettle · Demo Shop</p>
        <p className="s-tag__price"><span className="s-tag__cur">$</span>24<span className="s-tag__cents">.99</span></p>
        <p className="s-tag__stamp">$0 model fees</p>
        <p className="s-tag__rule">Below your $25.00 → alert sent. <b>Once.</b></p>
        <dl className="s-tag__rows">
          <div><dt>This check ran on</dt><dd>No model</dd></div>
          <div><dt>Sent to any model</dt><dd>Nothing</dd></div>
          <div><dt>Model fee</dt><dd>$0.00</dd></div>
          <div><dt>Next check in</dt><dd><Countdown still={still} /></dd></div>
        </dl>
      </div>
      <figcaption>Illustration: one check on our demo shop page.</figcaption>
    </figure>
  );
}

function Store({ still }: { still: boolean }) {
  return (
    <section className="s-sec s-sec--store" id="store" aria-labelledby="s-store-h">
      <div className="s-wrap">
        <div className="s-pain">
          <div>
            <p className="s-sec__no">02 / The store</p>
            <h2 id="s-store-h" className="s-display s-pain__h">
              Your automations shouldn’t send <span className="s-pain__hit">a bill</span> every 2 minutes.
            </h2>
            <p className="s-lede">A price check every 2 minutes is 720 checks a day. With Once, the cloud reads the page once and writes a rule. Every check after that runs with <strong>no model: no fee, nothing sent.</strong></p>
          </div>
          <PriceTag still={still} />
        </div>

        <div className="s-store__top">
          <p className="s-sec__sub">{CATALOG.length} automations, ready now. Each is a real recipe in the app.</p>
          <p className="s-legend">Each row: <b>setup</b> → <b>every run</b> → <b>if the page changes</b> · the level each one uses</p>
        </div>
        <ol className="s-store">
          {CATALOG.map((item, i) => (
            <li key={item.id} className="s-item">
              <span className="s-item__no">A/{pad(i + 1)}</span>
              <div className="s-item__main">
                <h3 className="s-item__t">{item.title}</h3>
                <p className="s-item__d">{item.blurb}</p>
                <p className="s-sr">How it runs: {item.howItRuns}</p>
              </div>
              <StoreSpecs id={item.id} />
              <RunPlan id={item.id} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ---------- 03 Heal ----------

const HEAL_LOG: { k: string; level: LedgerLevel; text: ReactNode; tone?: 'bad' | 'ok' }[] = [
  { k: 'Check', level: 'L0', text: <>Saved price rule: <b>not found</b>. The shop moved the price.</>, tone: 'bad' },
  { k: 'Heal', level: 'L1', text: <>Gemini Nano read the page on this device and re-found <b>$24.99</b>.</> },
  { k: 'Test', level: 'L0', text: <>Code tried the new rule on the live page. Passed.</> },
  { k: 'Saved', level: 'L0', text: <>Rule rewritten. The next check needs no model again.</>, tone: 'ok' },
];

function Heal({ still }: { still: boolean }) {
  const [ref, seen] = useSeen<HTMLOListElement>(still);
  return (
    <section className="s-sec" id="heal" aria-labelledby="s-heal-h">
      <div className="s-wrap">
        <header className="s-sec__head">
          <p className="s-sec__no">03 / Self-healing</p>
          <h2 id="s-heal-h" className="s-display s-h2">The site changed.<br /><span className="s-acid">Nano fixed the rule.</span></h2>
        </header>
        <div className="s-heal">
          <figure className="s-shop">
            <div className="s-shop__page" aria-hidden="true">
              <p className="s-shop__bar"><span>Demo Shop</span><span>layout v2</span></p>
              <p className="s-shop__title">Blue enamel kettle</p>
              <p className="s-shop__buy"><span className="s-shop__label">Price</span><span className="s-shop__amount">$24.99</span><span className="s-shop__avail">Available now</span></p>
              <p className="s-shop__desc">Stovetop kettle, 1.7 litres, cool-touch handle, whistle.</p>
            </div>
            <dl className="s-rules">
              <div className="s-rules__old"><dt>Old rule</dt><dd><del>main &gt; p.price:nth-of-type(1)</del> <span>not found</span></dd></div>
              <div className="s-rules__new"><dt>New rule</dt><dd><code>div.buybox &gt; span.amount:nth-of-type(2)</code> <span>test passed</span></dd></div>
            </dl>
            <figcaption>Illustration with our demo shop page after its redesign. Rule text is shown in the shape the app saves.</figcaption>
          </figure>
          <div>
            <ol ref={ref} className={`s-heallog${seen ? ' s-on' : ''}`}>
              {HEAL_LOG.map((h) => (
                <li key={h.k} className={h.tone ? `s-heallog--${h.tone}` : undefined}>
                  <span className="s-heallog__k">{h.k}</span>
                  <LevelTag level={h.level} size="sm" />
                  <span className="s-heallog__text">{h.text}</span>
                </li>
              ))}
              <li className="s-heallog--sent"><span className="s-heallog__k">Sent</span><span className="s-heallog__text">to the cloud: <b>nothing</b></span></li>
            </ol>
            <div className="s-healcount">
              <p className="s-healcount__num">0</p>
              <p className="s-healcount__label">Cloud calls to heal it</p>
              <p className="s-fine s-healcount__fine">The cloud is the last resort: used only if Nano cannot find it and you turned cloud help on for that automation.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------- 04 Ledger: NOTHING, then the live tally and an excerpt ----------

const SOURCE_NOTE: Record<Exclude<LedgerSource, 'empty'>, string> = {
  device: 'On this device, this browser: counted live from the Activity ledger the app keeps here.',
  fixture: 'Demo fixture data (dev only): seeded for screenshots, not real runs. Model answers are simulated.',
};

/** What a cloud row's payload was, in a few words: "4 page lines, 529 characters" or "2 calls, 432 characters". */
function sentSummary(r: SiteRun): string {
  const sent = r.sent ?? '';
  const parts = splitSent(sent, r.calls.L2);
  if (parts.length > 1) return `${parts.length} calls, ${sentChars(parts).toLocaleString('en-US')} characters`;
  const lines = parseSendPreview(sent)?.lines.length;
  return lines ? `${lines} page lines, ${sent.length} characters` : `${sent.length} characters`;
}

/** The model-call line under the level bar: calls, not runs, so it is kept apart from the run counts above it. */
function callsLine(ledger: LedgerEntry[], nano: number, cloud: number): string {
  const multi = ledger.filter((e) => e.calls.L2 > 1);
  const why = multi.length === 1 ? ` (one ${multi[0]!.step} used ${multi[0]!.calls.L2})` : multi.length > 1 ? ` (${multi.length} runs used more than one)` : '';
  return `Model calls: ${nano} on device · ${cloud} to the cloud${why}`;
}

/** What the excerpt's last column says a run sent: to no model at all, to Nano only (on this device), or to Gemini. */
function sentWhere(r: SiteRun): string {
  if (r.calls.L2 > 0) return '';
  return r.calls.L1 > 0 ? 'Sent to the cloud: nothing (Nano, on device)' : 'Sent to any model: nothing';
}

const LEVELS: LedgerLevel[] = ['L0', 'L1', 'L2'];

function Ledger({ source, ledger, samples }: { source: LedgerSource; ledger: LedgerEntry[]; samples: SiteRun[] }) {
  const t = summarizeLedger(ledger);
  // The big figures are all runs, counted once at the level each used, so they add up to the total and match the bar.
  const byLevel = { L0: 0, L1: 0, L2: 0 };
  for (const e of ledger) byLevel[e.level]++;
  // Seeded fixture rows never ran either, so like samples they show no time.
  const rows: SiteRun[] = source === 'empty' ? samples : source === 'fixture' ? ledger.map((e) => ({ ...e, sample: true as const })) : ledger;
  // Newest five, plus the newest row that sent something to the cloud, with what it sent shown under the list.
  const recent = rows.slice(-5).reverse();
  const cloud = [...rows].reverse().find((r) => r.sent !== undefined);
  const excerpt = cloud && !recent.includes(cloud) ? [...recent, cloud] : recent;
  const tally: [string, number, string?][] = [['Runs', t.runs], ['No model', byLevel.L0, 's-acid'], ['On device', byLevel.L1], ['Cloud', byLevel.L2, 's-orange']];
  const cloudParts = cloud?.sent !== undefined ? splitSent(cloud.sent, cloud.calls.L2) : [];

  return (
    <section id="ledger" aria-labelledby="s-ledger-h">
      <div className="s-nothing">
        <div className="s-wrap">
          <p className="s-sec__no s-nothing__no">04 / Page content sent to the cloud</p>
          <h2 id="s-ledger-h" className="s-display s-nothing__word">Nothing.</h2>
          <p className="s-nothing__sub">Unless you say so.</p>
          <p className="s-nothing__fine">
            Checks send nothing to any model. Heals run on Gemini Nano, on this device. The cloud gets page text only when
            you press Allow at setup, or turn on cloud help for one automation, and every word it gets is in the ledger.
            Loading the page itself is an ordinary web request, as in any browser tab.
          </p>
        </div>
      </div>
      <div className="s-sec s-sec--tight">
        <div className="s-wrap">
          <header className="s-sec__head s-sec__head--row">
            <h3 className="s-dataline">every word sent, shown.</h3>
            <p className="s-lede">The Activity ledger records the level of every run and why. Cloud rows carry the exact text that was sent. Before setup sends anything, you see the list and press Allow. Say no, and Gemini Nano sets it up on the device instead.</p>
          </header>
          {source === 'empty' ? (
            <div className="s-noruns">
              <p className="s-noruns__line">On this device: no runs yet.</p>
              <a className="s-btn s-btn--acid" href={APP}>Launch the app <span aria-hidden="true">→</span></a>
              <p className="s-noruns__fine">Run a real check there: no model, nothing sent. This ledger then counts your own runs, in this browser only.</p>
            </div>
          ) : (
            <>
              <div className="s-tally" role="group" aria-label={source === 'device' ? 'Your runs by level, on this device' : 'Runs by level, demo fixture'}>
                {tally.map(([k, v, cls]) => (
                  <div key={k}><span className="s-tally__k">{k}</span><span className={`s-tally__v${cls ? ` ${cls}` : ''}`}>{v}</span></div>
                ))}
              </div>
              <div className="s-tallybar" aria-hidden="true">
                {LEVELS.filter((l) => byLevel[l] > 0).map((l) => <span key={l} className={`s-tallybar__seg s-tallybar__seg--${l.toLowerCase()}`} style={{ flexGrow: byLevel[l] }} />)}
              </div>
              <p className="s-tally__calls">{callsLine(ledger, t.nanoCalls, t.cloudCalls)}</p>
              <p className="s-tally__src">{SOURCE_NOTE[source]}</p>
            </>
          )}

          <p className="s-excerpt__label">{source === 'empty' ? 'Sample ledger rows · illustrative, not real runs' : source === 'fixture' ? 'Ledger excerpt · demo fixture (dev only)' : 'Ledger excerpt · your newest runs, on this device'}</p>
          <ol className="s-excerpt">
            {excerpt.map((r, i) => (
              <li key={`${r.at}-${i}`} className={`s-row${r.ok ? '' : ' s-row--fail'}`}>
                <span className="s-row__t">{fmtTime(r.at)}</span>
                <span className="s-row__lv"><LevelTag level={r.level} size="sm" />{r.simulated && <SimTag />}</span>
                <span className="s-row__au">{r.automation} · {r.step}</span>
                <span className="s-row__ms">{took(r)}</span>
                <span className="s-row__why">{r.ok ? '' : 'Failed: '}{r.reason}</span>
                {r.sent !== undefined ? (
                  <a className="s-row__left s-row__left--sent" href="#s-sent">Sent to Gemini: {sentSummary(r)} <span aria-hidden="true">↓</span></a>
                ) : (
                  <span className="s-row__left">{sentWhere(r) || 'Sent to Gemini: text not recorded'}</span>
                )}
              </li>
            ))}
          </ol>
          {cloud?.sent !== undefined && (
            <div className="s-row__sent" id="s-sent" tabIndex={-1}>
              <p className="s-row__sentk">Sent to Gemini in the cloud · {cloud.automation} · {cloud.step} · {fmtTime(cloud.at)}</p>
              {cloudParts.length > 1 ? (
                <SentCalls parts={cloudParts} step={cloud.step} />
              ) : (
                <SendPreview
                  text={cloud.sent}
                  head={(n, chars) => (n === null ? `Exact text sent · ${chars} characters` : `${n} page lines, exactly as sent`)}
                  rawLabel="Text that was sent" listLabel="Page lines that were sent"
                />
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------- 05 Create ----------

const BUILD_LOG: { level?: LedgerLevel; text: ReactNode }[] = [
  { level: 'L2', text: 'Gemini in the cloud planned the steps' },
  { level: 'L2', text: 'Gemini in the cloud drafted the recipe' },
  { level: 'L0', text: 'Validator checked steps, permissions and schema: ok' },
  { level: 'L1', text: 'You tried a sample bill on Gemini Nano, on this device: passed the checks' },
  { text: <>Ready: <b>My bill reminder</b> · built with 2 cloud calls · runs on Gemini Nano, 0 cloud calls</> },
];

function Create({ still }: { still: boolean }) {
  const [ref, seen] = useSeen<HTMLDivElement>(still);
  const [typed, setTyped] = useState(0);
  const text = DEFAULT_DESCRIPTION;
  useEffect(() => {
    if (!seen) return;
    if (still) { setTyped(text.length); return; }
    const t = setInterval(() => setTyped((n) => { if (n + 3 >= text.length) clearInterval(t); return Math.min(text.length, n + 3); }), 16);
    return () => clearInterval(t);
  }, [seen, still, text.length]);
  const done = typed >= text.length;

  return (
    <section className="s-sec" id="create" aria-labelledby="s-create-h">
      <div className="s-wrap s-create">
        <header className="s-sec__head">
          <p className="s-sec__no">05 / Create with cloud</p>
          <h2 id="s-create-h" className="s-display s-h2 s-stack">
            <span className="s-stack__l s-stack__l--you">Describe it.</span>
            <span className="s-stack__l s-stack__l--l2">Cloud builds it.</span>
            <span className="s-stack__l s-stack__l--l0">Device runs it.</span>
          </h2>
          <p className="s-lede">Write what you want in plain words. Gemini in the cloud plans and drafts a recipe, a validator checks every step, and you can try it on Gemini Nano, on your device, before you keep it.</p>
          <a className="s-btn s-btn--acid" href={CREATE}>Build one with cloud <span aria-hidden="true">→</span></a>
        </header>
        <div ref={ref} className="s-term" role="group" aria-label="Example of creating an automation">
          <p className="s-term__h"><span>Create</span><span className="s-term__src">Sample run · illustrative</span></p>
          <div className="s-term__body">
            <p className="s-term__prompt">
              <span className="s-acid" aria-hidden="true">&gt; </span>
              <span className="s-sr">{text}</span>
              <span aria-hidden="true">{text.slice(0, typed)}</span>
              {!done && <span className="s-caret" aria-hidden="true" />}
            </p>
            <ol className={`s-term__out${done ? ' s-on' : ''}`}>
              {BUILD_LOG.map((b, i) => (
                <li key={i} className={b.level ? undefined : 's-term__done'}>{b.level && <LevelTag level={b.level} size="sm" />}<span>{b.text}</span></li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
