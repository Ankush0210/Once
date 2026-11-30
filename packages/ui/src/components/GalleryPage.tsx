import { useState } from 'react';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card } from './Card';
import { ConfirmDialog } from './ConfirmDialog';
import { ConsentDialog, type ConsentDecision } from './ConsentDialog';
import { Dialog } from './Dialog';
import { DiffView } from './DiffView';
import { EmptyState } from './EmptyState';
import { JsonEditor } from './JsonEditor';
import { LevelBadge, LevelShare } from './LevelBadge';
import { ListingCard, type ListingSummary } from './ListingCard';
import { PermissionList } from './PermissionList';
import { PriceTag } from './PriceTag';
import { Provenance } from './Provenance';
import { QuotaMeter } from './QuotaMeter';
import { Rating } from './Rating';
import { RiskBadge } from './RiskBadge';
import { Screenshot } from './Screenshot';
import { Skeleton } from './Skeleton';
import { Stars } from './Stars';
import { StepDiagram, type DiagramStep } from './StepDiagram';
import { Tabs } from './Tabs';
import { Toast } from './Toast';

// Invented sample data for review only.
const LISTINGS: ListingSummary[] = [
  {
    id: 'price-stock-alert', title: 'Price and stock alert', description: 'Checks a product page and tells you when it is back in stock or below your price.',
    authorName: 'Once team', kind: 'watch', category: 'shopping', price: { amount: 0, currency: 'USD' },
    rating: { count: 12, sum: 55 }, badge: { levelShare: { L0: 0.86, L1: 0.12, L2: 0.02 } },
  },
  {
    id: 'shop-reorder', title: 'Reorder my usual items', description: 'Finds each item on your list in the shop, adds it to the cart and stops at checkout for you.',
    authorName: 'Once team', kind: 'act', category: 'shopping', price: { amount: 299, currency: 'USD' }, rating: { count: 0, sum: 0 },
  },
];

const STEPS: DiagramStep[] = [
  { id: 'open', kind: 'act.open', level: 'L0', risk: 'read', label: 'Open the shop' },
  { id: 'find', kind: 'act.sequence', level: 'L1', risk: 'interact', label: 'Find each item and add it' },
  { id: 'review', kind: 'ai.summarize', level: 'L2', risk: 'read', label: 'Summarize the cart' },
  { id: 'order', kind: 'act.click', level: 'L0', risk: 'commit', label: 'Place the order' },
];

const BEFORE = '{\n  "kind": "act.click",\n  "target": "addToCart"\n}';
const AFTER = '{\n  "kind": "act.click",\n  "target": "addToBasket",\n  "timeoutMs": 8000\n}';
// 1x1 transparent PNG.
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function setTheme(theme: 'light' | 'dark') {
  document.documentElement.dataset.theme = theme;
}

/** Every @once/ui component with sample data, for review and the axe check (mounted at /ui in web dev). */
export function GalleryPage() {
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [consent, setConsent] = useState(false);
  const [last, setLast] = useState('');
  const [toast, setToast] = useState(true);
  const [stars, setStars] = useState(4);
  const [json, setJson] = useState('{\n  "id": "page-watcher",\n  "version": "1.0.0"\n}');

  return (
    <main className="once-gallery">
      <header className="once-row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Once UI kit</h1>
        <div className="once-row">
          <Button size="sm" onClick={() => setTheme('light')}>Light theme</Button>
          <Button size="sm" onClick={() => setTheme('dark')}>Dark theme</Button>
        </div>
      </header>

      <section>
        <h2>Buttons</h2>
        <div className="once-row">
          <Button variant="primary">Install</Button>
          <Button>Dry run</Button>
          <Button variant="danger">Uninstall</Button>
          <Button variant="ghost">Cancel</Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
        </div>
      </section>

      <section>
        <h2>Badges</h2>
        <div className="once-row">
          <LevelBadge level="L0" /><LevelBadge level="L1" /><LevelBadge level="L2" /><LevelBadge level="skipped" />
          <RiskBadge risk="read" /><RiskBadge risk="interact" /><RiskBadge risk="commit" />
          <Badge tone="warn">Stale badge</Badge><Badge tone="info">New</Badge>
        </div>
        <LevelShare share={{ L0: 0.86, L1: 0.12, L2: 0.02 }} />
      </section>

      <section>
        <h2>Step diagram</h2>
        <StepDiagram steps={STEPS} />
      </section>

      <section>
        <h2>Dialogs</h2>
        <div className="once-row">
          <Button onClick={() => setDialog(true)}>Open dialog</Button>
          <Button onClick={() => setConfirm(true)}>Open confirm</Button>
          <Button onClick={() => setConsent(true)}>Open consent</Button>
        </div>
        {last && <p role="status">Last choice: {last}</p>}
        <Dialog
          open={dialog} title="Edit inputs" description="These are saved on this computer only." onClose={() => setDialog(false)}
          footer={<Button variant="primary" onClick={() => setDialog(false)}>Done</Button>}
        >
          <label className="once-field">
            Shop address
            <input defaultValue="http://localhost:5174/demo/shop" />
          </label>
        </Dialog>
        <ConfirmDialog
          open={confirm} title="Place the order?" confirmLabel="Place order"
          onConfirm={() => { setConfirm(false); setLast('confirmed'); }} onCancel={() => { setConfirm(false); setLast('cancelled'); }}
        >
          This buys 3 items for <PriceTag amount={2410} /> at Demo Shop.
        </ConfirmDialog>
        <ConsentDialog
          open={consent} recipeTitle="Bill to calendar" purpose="run" reason="On-device AI is not available on this computer."
          preview={'Invoice 2026-118\nAmount due: $84.00\nDue date: 12 Dec 2026'} quota={{ used: 3, limit: 20 }}
          onDecide={(d: ConsentDecision) => { setConsent(false); setLast(JSON.stringify(d)); }}
        />
      </section>

      <section>
        <h2>Toast</h2>
        {toast ? <Toast tone="success" onDismiss={() => setToast(false)}>Saved. The next run is at 9:00.</Toast> : <Button onClick={() => setToast(true)}>Show toast</Button>}
        <Toast tone="danger">The run stopped: the Add to cart button moved.</Toast>
      </section>

      <section>
        <h2>Tabs</h2>
        <Tabs
          label="Studio sections"
          tabs={[
            { id: 'build', label: 'Build', content: 'Describe what the automation should do.' },
            { id: 'tests', label: 'Tests', content: '10 of 12 cases pass.' },
            { id: 'debug', label: 'Debug', content: 'Step through a run.' },
          ]}
        />
      </section>

      <section>
        <h2>JSON editor</h2>
        <JsonEditor label="Recipe JSON" value={json} onChange={(t) => setJson(t)} />
      </section>

      <section>
        <h2>Diff</h2>
        <DiffView label="Proposed fix" before={BEFORE} after={AFTER} />
      </section>

      <section>
        <h2>Listing cards</h2>
        <div className="once-grid">
          {LISTINGS.map((l) => <ListingCard key={l.id} listing={l} href={`#/l/${l.id}`} />)}
          <div className="once-card"><Skeleton lines={4} label="Loading listings" /></div>
        </div>
      </section>

      <section>
        <h2>Ratings and price</h2>
        <div className="once-row">
          <Stars rating={{ count: 12, sum: 55 }} />
          <Stars rating={{ count: 0, sum: 0 }} />
          <PriceTag amount={0} /><PriceTag amount={499} />
        </div>
        <Rating label="Your rating" value={stars} onChange={setStars} />
      </section>

      <section>
        <h2>Permissions and provenance</h2>
        <div className="once-grid">
          <Card title="This automation can">
            <PermissionList permissions={['act.sites', 'cloud.ai', 'notify']} sites={['http://localhost:5174/demo/shop/*']} />
          </Card>
          <Card title="Provenance">
            <Provenance authorName="Once team" version="1.2.0" contentHash={'3f9a'.repeat(16)} firstPublishedAt="2026-11-28T00:00:00Z" parent={{ id: 'page-watcher', version: '1.0.0' }} />
          </Card>
        </div>
      </section>

      <section>
        <h2>Quota meter</h2>
        <QuotaMeter label="Cloud AI calls today" used={14} limit={20} />
      </section>

      <section>
        <h2>Screenshot</h2>
        <Screenshot image={{ mime: 'image/png', data: PIXEL }} alt="Sample screenshot placeholder" caption="Step 3: cart" />
      </section>

      <section>
        <h2>Empty state</h2>
        <EmptyState title="No automations yet" action={<Button variant="primary">Browse the store</Button>}>
          Install one from the store to start.
        </EmptyState>
      </section>
    </main>
  );
}
