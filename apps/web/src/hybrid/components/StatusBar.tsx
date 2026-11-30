// Header status: two compact pills (Gemini Nano, Cloud AI) that open a details panel with the reasons, the models in
// use and "Check again"; "Prepare Nano" stays next to the pills when the model can be downloaded.
import { Button } from '@once/ui';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AppDeps, NanoStatus } from '../app-deps';
import { StatusChip, Tile, type StatusTone } from './bits';
import { OIcon, type OIconName } from './icons';

const NANO_TEXT: Record<NanoStatus['state'], string> = {
  available: 'Ready',
  downloadable: 'Not downloaded yet',
  downloading: 'Downloading',
  unavailable: 'Not available',
};
// The cloud check only reads the config (API key, project); a real call can still fail, and then says why.
const CLOUD_TEXT = { ok: 'Configured', no: 'Not available' };
const POLL_MS = 5000;
interface Look { tone: StatusTone; icon: OIconName | 'spin' }
const NANO_LOOK: Record<NanoStatus['state'], Look> = {
  available: { tone: 'success', icon: 'check' },
  downloadable: { tone: 'warn', icon: 'download' },
  downloading: { tone: 'warn', icon: 'spin' },
  unavailable: { tone: 'danger', icon: 'x' },
};
const CHECKING: Look = { tone: 'neutral', icon: 'spin' };

export interface StatusBarProps {
  deps: AppDeps;
  onStatus?: (s: { nanoReady: boolean; cloudReady: boolean }) => void;
}

/** One pill: the level icon, a short name, then the state as an icon plus words (the words hide visually on narrow screens). */
function Pill({ level, name, look, text }: { level: 'l1' | 'l2'; name: ReactNode; look: Look; text: string }) {
  return (
    <span className={`o-spill o-spill--${look.tone}`}>
      <span className={`o-spill__lvl o-spill__lvl--${level}`}><OIcon name={level === 'l1' ? 'laptop' : 'cloud'} size={14} /></span>
      <span className="o-spill__name">{name}</span>
      <span className="o-spill__state">
        {look.icon === 'spin' ? <span className="o-spin" aria-hidden="true" /> : <OIcon name={look.icon} size={14} />}
        <span className="o-spill__word">{text}</span>
      </span>
    </span>
  );
}

export function StatusBar({ deps, onStatus }: StatusBarProps) {
  const [nano, setNano] = useState<NanoStatus | null>(null);
  const [cloud, setCloud] = useState<{ ok: boolean; reason?: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [prepError, setPrepError] = useState<string>();
  const [announce, setAnnounce] = useState('');
  const [open, setOpen] = useState(false);
  const lastSaid = useRef<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popId = useId();

  const refresh = useCallback(() => {
    void Promise.all([deps.nano.status(), deps.cloudStatus()]).then(([n, c]) => {
      setNano(n);
      setCloud(c);
      onStatus?.({ nanoReady: n.state === 'available', cloudReady: c.ok });
      // Announce changes only: not the first check on load, and not a check that found nothing new.
      const said = `Gemini Nano: ${NANO_TEXT[n.state]}. Cloud AI: ${c.ok ? CLOUD_TEXT.ok : CLOUD_TEXT.no}.`;
      if (lastSaid.current !== null && said !== lastSaid.current) setAnnounce(said);
      lastSaid.current = said;
    });
  }, [deps, onStatus]);
  useEffect(refresh, [refresh]);

  // A download started elsewhere (or by an earlier Prepare) finishes on its own; check again until it does.
  useEffect(() => {
    if (nano?.state !== 'downloading' || progress !== null) return;
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [nano?.state, progress, refresh]);

  // The details panel closes on a click outside it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  async function prepare() {
    setPrepError(undefined);
    setProgress(0);
    setAnnounce('Preparing Gemini Nano. This can take a few minutes.');
    try {
      await deps.nano.prepare(setProgress);
    } catch (e) {
      setPrepError(e instanceof Error ? e.message : String(e));
    }
    setProgress(null);
    refresh();
  }

  const nanoLook = nano ? NANO_LOOK[nano.state] : CHECKING;
  const nanoText = nano ? NANO_TEXT[nano.state] : 'Checking…';
  const cloudLook: Look = !cloud ? CHECKING : cloud.ok ? { tone: 'success', icon: 'check' } : { tone: 'danger', icon: 'x' };
  const cloudText = !cloud ? 'Checking…' : cloud.ok ? CLOUD_TEXT.ok : CLOUD_TEXT.no;

  return (
    <section
      ref={rootRef} className="o-status" aria-label="AI status"
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); triggerRef.current?.focus(); } }}
    >
      <p className="once-sr-only" aria-live="polite">{announce}</p>
      <div className="o-status__bar">
        <button ref={triggerRef} type="button" className="o-statusbtn" aria-expanded={open} aria-controls={popId} onClick={() => setOpen((o) => !o)}>
          <Pill level="l1" name={<><span className="once-sr-only">Gemini </span>Nano</>} look={nanoLook} text={nanoText} />
          <Pill level="l2" name={<>Cloud<span className="once-sr-only"> AI</span></>} look={cloudLook} text={cloudText} />
          <span className="once-sr-only">, status details</span>
          <span className="o-statusbtn__chev"><OIcon name="chevron-down" size={14} /></span>
        </button>
        {(nano?.state === 'downloadable' || nano?.state === 'downloading') && (
          <Button size="sm" variant="primary" onClick={() => void prepare()} disabled={progress !== null}>
            {progress === null ? 'Prepare Nano' : `Preparing… ${Math.round(progress * 100)}%`}
          </Button>
        )}
      </div>
      {prepError && <p role="alert" className="o-error o-status__alert">Could not prepare Nano: {prepError}</p>}
      <div id={popId} className="o-statuspop" hidden={!open}>
        <div className="o-status__item">
          <div className="o-status__row">
            <Tile icon="laptop" level="L1" size="sm" />
            <span className="o-status__label">Gemini Nano (on device)</span>
            <StatusChip tone={nanoLook.tone} icon={nanoLook.icon}>{nanoText}</StatusChip>
          </div>
          {nano?.reason && nano.state !== 'available' && <span className="o-status__why">{nano.reason}</span>}
        </div>
        <div className="o-status__item">
          <div className="o-status__row">
            <Tile icon="cloud" level="L2" size="sm" />
            <span className="o-status__label">Cloud AI</span>
            <StatusChip tone={cloudLook.tone} icon={cloudLook.icon}>{cloudText}</StatusChip>
          </div>
          {cloud?.ok && <span className="o-status__why">Settings found. A cloud call can still fail; the run then says why.</span>}
          {cloud && !cloud.ok && cloud.reason && <span className="o-status__why">{cloud.reason}</span>}
        </div>
        <div className="o-status__models">
          <p className="o-status__caps">Models</p>
          <dl>
            <dt>Build</dt><dd>{deps.policy.builderModel}</dd>
            <dt>Setup and cloud help</dt><dd>{deps.policy.cloudModel}</dd>
            <dt>Runs</dt><dd>Gemini Nano</dd>
          </dl>
        </div>
        <div className="o-status__foot">
          <Button size="sm" variant="ghost" onClick={refresh}><OIcon name="refresh" />Check again</Button>
        </div>
      </div>
    </section>
  );
}
