// Publish a Create-tab recipe to the store: listing details, Free or a creator-set fee (test mode only, no payment
// fields), and the Nano runs attached as the test report. The publishRecipe function re-runs the gate server side.
import { Button, Dialog } from '@once/ui';
import { useId, useState } from 'react';
import { CATEGORIES, type Category, type Recipe } from '@once/spec';
import { priceCents, priceLockedReason } from '@once/store-client/listing-form';
import type { StoreError, StoreErrorCode } from '@once/store-client/types';
import { summarize, type RunReport } from '../engine';
import { publishRequestFrom, testReportFromRuns } from '../store/report';
import type { HybridStore } from '../store/types';
import { useStoreUser } from './StoreSignIn';
import { OIcon } from './icons';

const NEXT: Partial<Record<StoreErrorCode, string>> = {
  UNAUTHENTICATED: 'Sign in with Google, then publish again.',
  GOOGLE_REQUIRED: 'Sign in with Google, then publish again.',
  BANNED: 'This account cannot publish. Contact the store team.',
  INVALID_RECIPE: 'Describe it differently and build it again.',
  HOSTILE: 'Describe it differently and build it again.',
  UNUSED_PERMISSION: 'Describe it differently and build it again.',
  INVALID_ARGUMENT: 'Check the title, description and fee.',
  REPORT_MISMATCH: 'Run it on Nano again, then publish.',
  LOW_PASS_RATE: 'More runs must pass the checks. Try other inputs, or build it again, then run it on Nano.',
  DRY_RUN_REQUIRED: 'This kind needs a dry-run test in the extension Studio.',
  MODERATION_REJECTED: 'Change the title or description so they follow the store policy.',
  MODERATION_UNAVAILABLE: 'The policy check is down. Try again in a few minutes.',
  DUPLICATE: "This matches another creator's listing. Make yours different.",
  ID_TAKEN: 'Another creator owns this id.',
  VERSION_EXISTS: 'This version is already in the store.',
  SELLER_NOT_ELIGIBLE: 'Publish it free for now.',
  RATE_LIMITED: 'You have published a lot this hour. Try again later.',
  APP_CHECK: 'The store could not verify this page. Reload it and try again.',
};

const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A fresh id for a taken one: `<id>-<4 random>`, still at most 64 characters. */
export const newRecipeId = (id: string, rand = Math.random): string =>
  `${id.slice(0, 59)}-${Array.from({ length: 4 }, () => ALNUM[Math.floor(rand() * ALNUM.length)]).join('')}`;
export const bumpPatch = (v: string): string => v.replace(/^(\d+)\.(\d+)\.(\d+).*$/, (_m, a, b, c) => `${a}.${b}.${Number(c) + 1}`);

const label = (c: string) => c[0]!.toUpperCase() + c.slice(1);

export interface PublishDialogProps {
  open: boolean;
  onClose(): void;
  store: HybridStore;
  recipe: Recipe;
  runs: RunReport[];
  /** Scripted models (DEV fixture): the badge says "fake AI (local)". */
  simulated: boolean;
  /** A changed recipe (new id or version) that must be tested again before it can be published. */
  onRetest(recipe: Recipe): void;
  onPublished(id: string): void;
  onViewListing?(id: string): void;
}

export function PublishDialog({ open, onClose, store, recipe, runs, simulated, onRetest, onPublished, onViewListing }: PublishDialogProps) {
  const ids = { title: useId(), desc: useId(), cat: useId(), fee: useId(), free: useId(), paid: useId() };
  const user = useStoreUser(store);
  const [title, setTitle] = useState(recipe.title.slice(0, 60));
  const [description, setDescription] = useState(recipe.description.slice(0, 400));
  const [category, setCategory] = useState<Category>(recipe.category);
  const [paid, setPaid] = useState(false);
  const [fee, setFee] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<StoreError>();
  const [published, setPublished] = useState<string>();
  const [grant, setGrant] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});

  const locked = priceLockedReason({ uid: user?.uid ?? null, googleLinked: !!user?.google, profile: user ? { sellerEligible: user.sellerEligible } : undefined });
  const cents = paid ? priceCents(fee) : 0;
  const feeError = paid && (cents === null || cents === 0) ? 'Type an amount from 0.01 to 1000, like 2.50.' : undefined;
  // An empty fee is not wrong yet, but Publish waits for it: say what is missing.
  const feeHint = paid && !fee.trim() ? 'Type a fee to publish, like 2.50.' : feeError;

  /** Local emulators only (demoStore grantSeller): selling is normally earned by other people's verified runs. */
  async function grantSelling() {
    setGrant({ busy: true });
    const r = await store.grantSeller();
    setGrant(r.ok ? { done: true } : { error: r.error.message });
  }
  const s = summarize(runs);
  const ready = !!title.trim() && !!description.trim() && !feeError && !(paid && locked) && runs.length > 0;

  async function publish() {
    setBusy(true);
    setError(undefined);
    const report = await testReportFromRuns(recipe, runs, Date.now());
    const r = await store.publish(publishRequestFrom(recipe, { title, description, category, price: paid ? fee : '' }, report, simulated));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setPublished(r.value.id);
    onPublished(r.value.id);
  }

  if (published) {
    return (
      <Dialog
        open={open} title="Published" onClose={onClose}
        description={`"${title.trim()}" is in the store. Anyone can find it and run it on their own device.`}
        footer={<>
          <Button onClick={onClose}>Close</Button>
          {onViewListing && <Button variant="primary" onClick={() => { onClose(); onViewListing(published); }}>View in store</Button>}
        </>}
      />
    );
  }

  const retest = error?.code === 'ID_TAKEN' ? { text: 'Use a new id and test again', next: () => ({ ...recipe, id: newRecipeId(recipe.id) }) }
    : error?.code === 'VERSION_EXISTS' ? { text: `Use version ${bumpPatch(recipe.version)} and test again`, next: () => ({ ...recipe, version: bumpPatch(recipe.version) }) }
      : undefined;

  return (
    <Dialog
      open={open} title="Publish to the store" onClose={onClose}
      description="Others can find it in the store and run it on their own device."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => void publish()} disabled={busy || !ready}>
          {busy && <span className="o-spin" aria-hidden="true" />}{busy ? 'Publishing…' : 'Publish'}
        </Button>
      </>}
    >
      <div className="once-field">
        <label htmlFor={ids.title}>Title</label>
        <input id={ids.title} type="text" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="once-field">
        <label htmlFor={ids.desc}>Short description</label>
        <textarea id={ids.desc} rows={3} maxLength={400} className="o-input" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="once-field">
        <label htmlFor={ids.cat}>Category</label>
        <select id={ids.cat} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}
        </select>
      </div>
      <fieldset className="once-field o-price-field">
        <legend>Price</legend>
        <div className="once-check">
          <input id={ids.free} type="radio" name={ids.free} checked={!paid} onChange={() => setPaid(false)} />
          <label htmlFor={ids.free}>Free</label>
        </div>
        <div className="once-check">
          <input id={ids.paid} type="radio" name={ids.free} checked={paid} disabled={!!locked} onChange={() => setPaid(true)} />
          <label htmlFor={ids.paid}>Set a fee</label>
        </div>
        {paid && !locked && (
          <div className="once-field">
            <label htmlFor={ids.fee}>Fee in US dollars (up to $1,000)</label>
            <input
              id={ids.fee} type="text" inputMode="decimal" autoComplete="off" placeholder="2.50" value={fee}
              onChange={(e) => setFee(e.target.value)} aria-invalid={!!feeError && !!fee.trim()} aria-describedby={feeHint ? `${ids.fee}-err` : undefined}
            />
            {feeHint && <p id={`${ids.fee}-err`} className={fee.trim() ? 'o-error o-small' : 'once-muted o-small'}>{feeHint}</p>}
          </div>
        )}
        <p className="o-note"><OIcon name="tag" /><strong>Test mode: no real money moves.</strong></p>
        {locked && <p className="once-muted o-small">{locked}</p>}
        {locked && store.emulators && user?.google && (
          <div className="o-grant">
            <Button size="sm" onClick={() => void grantSelling()} disabled={grant.busy}>Let this account sell (local demo only)</Button>
            <p className="once-muted o-small">Only on the local emulators, so the fee and a test-mode sale can be shown without real runs.</p>
            {grant.error && <p role="alert" className="o-error o-small">{grant.error}</p>}
          </div>
        )}
        {grant.done && !locked && <p className="o-small" role="status">Selling is on for this account: granted for the local demo, not earned by verified runs.</p>}
      </fieldset>
      <div className="o-publish-report">
        <p className="o-small"><strong>Test summary attached (counts only)</strong></p>
        <p className="o-small">
          {s.runs} {s.runs === 1 ? 'run' : 'runs'} · {s.ok} passed the checks · {s.onDevice} fully on device · {s.deviceCalls} Nano calls · {s.cloudCalls} cloud calls
          {simulated && ' · simulated answers, labelled "fake AI (local)" in the store'}
        </p>
      </div>
      <p className="o-small o-iconline"><OIcon name="shield" size={14} />
        Publishing makes these public: title, description, category, price, your display name, the recipe&apos;s steps and instructions, and this test summary (counts only). Your test inputs and Nano&apos;s answers stay on this device. The store&apos;s policy check reads the title, description and recipe.
      </p>
      {error && (
        <div role="alert" className="o-publish-error">
          <p className="o-error o-small"><OIcon name="alert" size={14} />{error.message}</p>
          <p className="o-small">{NEXT[error.code] ?? 'Try again. If it keeps failing, check that the store is running.'}</p>
          {retest && <Button size="sm" onClick={() => onRetest(retest.next())}>{retest.text}</Button>}
        </div>
      )}
    </Dialog>
  );
}
