// The app's Store: automations people published (CreatorsShelf), then Once's own in the same numbered rows as the
// site's store (A/01, title, spec table, run plan), with an action column. Rows split by 1px rules; no cards, no icon boxes.
import { Button } from '@once/ui';
import { useState } from 'react';
import { CATALOG, catalogItem, type CatalogItem } from '../catalog';
import { ledgerSource } from '../marketing/runs-source';
import type { Install, LedgerEntry } from '../storage';
import type { HybridStore } from '../store/types';
import { LevelScale, RunPlan, StoreSpecs } from './brand';
import { CreatorsShelf } from './CreatorsShelf';
import { ListingDialog } from './ListingDialog';
import { OIcon } from './icons';

const pad = (n: number) => String(n).padStart(2, '0');

/** This browser's own split, read from the ledger; the DEV fixture's seeded rows are labelled as such. */
function ledgerLine(ledger: LedgerEntry[]): string {
  const source = ledgerSource(ledger);
  if (source === 'empty') return 'On this device: no runs yet';
  const none = ledger.filter((e) => e.level === 'L0').length;
  return `${source === 'fixture' ? 'Demo fixture (dev only)' : 'On this device'}: ${ledger.length} ${ledger.length === 1 ? 'run' : 'runs'} · ${none} with no model`;
}

/** The store's opening under the tab headline: what the platform is, its two ways in, the live split, the levels. */
function StoreHead({ ledger, onCreate }: { ledger: LedgerEntry[]; onCreate?: (() => void) | undefined }) {
  const browse = () => {
    const h = document.querySelector<HTMLElement>('[data-creators-heading]');
    h?.scrollIntoView?.({ block: 'start' });
    h?.focus();
  };
  return (
    <section className="o-storehead" aria-label="How the store works">
      <div className="o-storehead__lead">
        <p className="o-lede">
          Anyone can build an automation here with cloud help and publish it. Everyone else gets it from the store and runs it on
          their own device, where most runs need no model at all. Creators can set a fee (test mode in this version: no real money moves).
        </p>
        <div className="once-row">
          <Button variant="primary" className="o-storehead__cta" onClick={browse}>Browse creators&apos; automations <span aria-hidden="true">↓</span></Button>
          {onCreate && <Button className="o-storehead__cta" onClick={onCreate}>Publish your own <span aria-hidden="true">→</span></Button>}
        </div>
        <p className="o-storehead__live"><span className="o-storehead__dot" aria-hidden="true" />{ledgerLine(ledger)}</p>
      </div>
      <LevelScale compact />
    </section>
  );
}

export interface StoreTabProps {
  installs: Install[];
  /** The Activity ledger, for the live "on this device" line. */
  ledger?: LedgerEntry[];
  onInstall: (item: CatalogItem) => void;
  /** Go to this item's installed automation in My automations. */
  onManage: (item: CatalogItem) => void;
  /** The store people publish to; without it the creators' section says it is not connected. */
  store?: HybridStore | undefined;
  /** A listing got from the store, ready to add to My automations. */
  onInstallListing?: ((inst: Install) => void) | undefined;
  /** Go to a store install in My automations. */
  onManageInstall?: ((inst: Install) => void) | undefined;
  /** Opens this listing ("View in store" from Create or Creator). */
  openListingId?: string | null | undefined;
  onListingClosed?: (() => void) | undefined;
  /** A note for the app's toast, e.g. the store could not count an install. */
  onStoreNote?: ((text: string) => void) | undefined;
  /** "Publish your own": go to Create with cloud. */
  onCreate?: (() => void) | undefined;
  /** This tab is the one shown (every panel stays mounted). */
  active?: boolean;
}

export function StoreTab(p: StoreTabProps) {
  const { installs, ledger, onInstall, onManage, store, openListingId, active = true } = p;
  const [viewing, setViewing] = useState<string | null>(null);
  const shown = store ? viewing ?? openListingId ?? null : null;
  const price = catalogItem('price-drop')!;
  const priceRunning = installs.some((i) => i.catalogId === price.id);
  const close = (focusBack: boolean) => {
    setViewing(null);
    p.onListingClosed?.();
    // A listing just published is not on the shelf until its search runs again: then the section heading takes focus.
    if (focusBack && shown) {
      setTimeout(() => (document.querySelector<HTMLElement>(`[data-listing-view="${CSS.escape(shown)}"]`) ?? document.querySelector<HTMLElement>('[data-creators-heading]'))?.focus(), 0);
    }
  };
  return (
    <div>
      {store && shown && (
        <ListingDialog
          store={store} id={shown} onClose={() => close(true)} onNote={p.onStoreNote}
          onInstallListing={(inst) => { close(false); p.onInstallListing?.(inst); }}
        />
      )}
      {/* Kept mounted while a listing is open, so the search and its results are still there on the way back. */}
      <div hidden={!!shown}>
        <StoreHead ledger={ledger ?? []} onCreate={p.onCreate} />
        <CreatorsShelf store={store} installs={installs} onView={setViewing} onManage={p.onManageInstall} visible={active && !shown} />
        <h2 className="s-sec__t o-made__h">Made by Once</h2>
        <p className="s-sec__sub o-store__sub">{CATALOG.length} automations · each row: setup → every run → if the page changes</p>
        {priceRunning ? (
          <Button className="o-made__start" onClick={() => onManage(price)}>See your price alert running <span aria-hidden="true">→</span></Button>
        ) : (
          <Button className="o-made__start" onClick={() => onInstall(price)}>Start with a price drop alert <span aria-hidden="true">→</span></Button>
        )}
        <ol className="s-store o-store" aria-label="Automations">
          {CATALOG.map((item, i) => {
            const count = installs.filter((x) => x.catalogId === item.id).length;
            return (
              <li key={item.id} className={`s-item o-store-row${count > 0 ? ' o-store-row--installed' : ''}`}>
                <span className="s-item__no">A/{pad(i + 1)}</span>
                <div className="s-item__main">
                  <h3 className="s-item__t o-store-row__t">{item.title}</h3>
                  <p className="o-creator-row__by">Made by Once</p>
                  <p className="s-item__d">{item.blurb}</p>
                  <p className="once-sr-only">How it runs: {item.howItRuns}</p>
                </div>
                <StoreSpecs id={item.id} />
                <div className="o-store-row__side">
                  <RunPlan id={item.id} />
                  <div className="o-store-row__actions">
                    {count > 0 && <p className="o-store-row__count"><OIcon name="check" size={14} />Installed{count > 1 ? ` ×${count}` : ''}</p>}
                    {count > 0 ? (
                      <>
                        <Button onClick={() => onManage(item)} aria-label={`Manage ${item.title}`}><OIcon name="sliders" />Manage</Button>
                        <Button variant="ghost" onClick={() => onInstall(item)} aria-label={`Add a second ${item.title}`}>Add a second one</Button>
                      </>
                    ) : (
                      <Button variant="primary" onClick={() => onInstall(item)} aria-label={`Install ${item.title}`}>Install <span aria-hidden="true">→</span></Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
