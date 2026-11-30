// One store listing, opened from the Store tab: what it does, where it runs, then Get (free) or Buy · test mode
// (paid; createTestOrder, no money moves). Shown in place in the tab rather than as a modal: the buy confirmation
// and the sign-in each open their own dialog, and two @once/ui dialogs at once would fight over focus.
// Installing here takes the recipe the store validated on publish; the page never runs code from it (engine.ts).
import { Button, ConfirmDialog, formatPrice, PermissionList } from '@once/ui';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { badgeText, setupCostText, triggerText } from '../../listing-view';
import { openInstallScreen } from '../items/act/handoff';
import { uid, type Install } from '../storage';
import { KIND_WHY, TEXT_SOURCES, whereItRuns, type Placement } from '../store/placement';
import type { HybridStore, ListingView } from '../store/types';
import { ListingFacts } from './CreatorsShelf';
import { OIcon } from './icons';
import { StoreSignIn, useStoreUser } from './StoreSignIn';

export interface ListingDialogProps {
  store: HybridStore;
  id: string;
  onClose: () => void;
  onInstallListing?: ((inst: Install) => void) | undefined;
  /** A note to show after this view has gone (the app's toast). */
  onNote?: ((text: string) => void) | undefined;
}

export const EXTENSION_NEEDED = "This one runs in the Once extension, not on this page. Install the Once extension and turn it on, then try again.";

type Load = { s: 'loading' } | { s: 'error'; message: string } | { s: 'done'; v: ListingView };
type Msg = { ok: boolean; text: string } | null;

export function ListingDialog({ store, id, onClose, onInstallListing, onNote }: ListingDialogProps) {
  const ids = useId();
  const user = useStoreUser(store);
  const [load, setLoad] = useState<Load>({ s: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const msgRef = useRef<HTMLParagraphElement>(null);

  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoad({ s: 'loading' });
    const r = await store.listing(id);
    setLoad(r.ok ? { s: 'done', v: r.value } : { s: 'error', message: r.error.message });
  }, [store, id]);
  useEffect(() => { void reload(); }, [reload]);
  // Ownership and entitlement belong to the account: a sign-in, sign-out or switch while this is open loads it again.
  const who = user ? `${user.uid}:${user.google}` : '';
  const seenWho = useRef(who);
  useEffect(() => {
    if (seenWho.current === who) return;
    seenWho.current = who;
    setMsg(null);
    void reload(true);
  }, [who, reload]);
  useEffect(() => { headRef.current?.focus(); }, [id]);

  const title = load.s === 'done' ? load.v.listing.title : 'Store listing';
  return (
    <section className="o-listing" aria-labelledby={`${ids}-h`}>
      <Button variant="ghost" onClick={onClose}><span aria-hidden="true">←</span> Back to the store</Button>
      <h2 id={`${ids}-h`} ref={headRef} tabIndex={-1} className="s-sec__t o-listing__t">{title}</h2>
      {load.s === 'loading' && <p className="once-muted" aria-live="polite">Loading the listing…</p>}
      {load.s === 'error' && (
        <p className="o-error" role="alert">
          <OIcon name="alert" size={14} />Could not open this listing: {load.message}{' '}
          <Button size="sm" onClick={() => void reload()}>Try again</Button>
        </p>
      )}
      {load.s === 'done' && detail(load.v)}
      <p ref={msgRef} tabIndex={-1} aria-live="polite" className={msg && !msg.ok ? 'o-error' : 'once-muted'}>{msg?.text}</p>
    </section>
  );

  function detail({ listing: l, version, owned, mine }: ListingView) {
    const paid = l.price.amount > 0;
    const notEntitled = !version.ok && version.error.code === 'NOT_ENTITLED';
    const locked = paid && !mine && (!owned || notEntitled);
    const recipe = version.ok ? version.value.recipe : undefined;
    const kindWhy = KIND_WHY[l.kind];
    const place: Placement | undefined = recipe ? whereItRuns(recipe) : kindWhy ? { where: 'extension', why: kindWhy } : undefined;
    const shownOnly = place?.where === 'page' && recipe!.steps.some((s) => !s.kind.startsWith('ai.') && !TEXT_SOURCES.has(s.kind));

    const installHere = async () => {
      if (!version.ok || busy) return;
      setBusy(true);
      const inst: Install = {
        id: uid('inst'), catalogId: 'custom', title: l.title, fields: {}, allowCloud: false, paused: false, createdAt: Date.now(),
        recipe: version.value.recipe, listing: { id: l.id, version: version.value.version, authorName: l.authorName, price: l.price }, state: {},
      };
      onInstallListing?.(inst);
      // Best effort: the install is already made; only the store's count can be missing.
      const r = await store.recordInstall(l.id, version.value.version);
      setBusy(false);
      if (!r.ok) onNote?.(`Added to My automations. The store's install count was not recorded: ${r.error.message}`);
    };

    const installInExtension = async () => {
      // Called straight from the click: Chrome opens the side panel only on a user gesture.
      const r = await openInstallScreen(l.id);
      // The hand-off's own error is for developers (build steps, extension ids): the dev console has it; a store
      // visitor gets the next step.
      if (!r.ok && import.meta.env.DEV) console.info(`Once extension hand-off: ${r.error}`);
      setMsg(r.ok ? { ok: true, text: 'Opened the install screen in the Once extension.' } : { ok: false, text: EXTENSION_NEEDED });
    };

    const buy = async () => {
      setConfirming(false);
      setBusy(true);
      const r = await store.buy(l.id);
      setBusy(false);
      if (!r.ok) { setMsg({ ok: false, text: `The test order did not go through: ${r.error.message}` }); return; }
      setMsg({ ok: true, text: 'Test order recorded. No money moved. You can install it now.' });
      await reload(true);
      msgRef.current?.focus();
    };

    const verb = paid ? 'Install' : 'Get';
    return (
      <>
        <p className="o-creator-row__by">by {l.authorName} · {l.kind} · {l.category}</p>
        {mine && <p className="o-note"><OIcon name="info" size={16} />This is yours. People see it in the store like this.</p>}
        <p>{l.description}</p>
        <ListingFacts l={l} />
        {l.badge && <p className="once-muted">{badgeText(l.badge)}</p>}
        <dl className="o-listing__facts">
          <dt>When it runs</dt><dd>{triggerText(l.trigger)}</dd>
          <dt>Setup</dt><dd>{setupCostText(l)}</dd>
          <dt>Where it runs</dt>
          <dd>{!place ? 'Shown once you own it.' : place.where === 'page' ? 'Runs on this page with Gemini Nano' : `Needs the Once extension: ${place.why}`}</dd>
        </dl>
        {shownOnly && <p className="once-muted">Code steps that save or copy are shown, not done, on this page.</p>}
        <h3 className="o-listing__h">Permissions</h3>
        <PermissionList permissions={l.permissions} sites={l.sites} />
        {!version.ok && !notEntitled && <p className="o-error"><OIcon name="alert" size={14} />Its steps could not be loaded: {version.error.message}</p>}
        {paid && <p className="o-note o-note--warn o-testmode"><strong>Test mode: no real money moves.</strong></p>}
        <div className="o-store-row__actions">
          {locked ? (
            user?.google
              ? <Button variant="primary" disabled={busy} onClick={() => setConfirming(true)}>Buy · test mode</Button>
              : <StoreSignIn store={store} why="Buying needs a Google sign-in." />
          ) : place?.where === 'page' ? (
            <Button variant="primary" disabled={busy} onClick={() => void installHere()}>{verb}</Button>
          ) : place ? (
            <Button variant="primary" onClick={() => void installInExtension()}>{verb} in the Once extension</Button>
          ) : null}
        </div>
        <ConfirmDialog
          open={confirming} title={`Buy ${l.title} in test mode?`} confirmLabel="Record test order"
          onConfirm={() => void buy()} onCancel={() => setConfirming(false)}
        >
          <p>A {formatPrice(l.price.amount, l.price.currency)} test order is recorded. No money moves.</p>
        </ConfirmDialog>
      </>
    );
  }
}
