// Side panel shell: main nav (with the Inbox badge), the routed page, the global confirm/consent dialog host (B9)
// and toasts. The router comes from the caller: HashRouter in main.tsx, MemoryRouter in tests.
import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import type { ImageRef } from '@once/spec';
import { ConfirmDialog, ConsentDialog, Screenshot, Toast } from '@once/ui';
import type { BuildCall } from '@once/builder';
import { AppRoutes } from './routes';
import type { DialogItem } from './state/dialogs';
import { useInboxCount } from './state/inbox-count';
import { usePanelRoute } from './state/panel-route';
import { useUpdateCheck } from './pages/library/updates';
import { AppServicesProvider, useCurrentDialog, useServices, useToastList, type AppServices } from './state/services';
import type { ToastItem } from './state/toasts';

export const NAV = [
  { to: '/store', label: 'Store' },
  { to: '/library', label: 'Library' },
  { to: '/activity', label: 'Activity' },
  { to: '/inbox', label: 'Inbox' },
  { to: '/studio', label: 'Studio' },
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/settings', label: 'Settings' },
] as const;

export function App({ services }: { services: AppServices }) {
  return (
    <AppServicesProvider value={services}>
      <Shell />
    </AppServicesProvider>
  );
}

function Shell() {
  const inbox = useInboxCount();
  const { store } = useServices();
  usePanelRoute();
  useUpdateCheck(store);
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  // Move focus to the new page on navigation so keyboard and screen-reader users start at its content.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    main.current?.focus();
  }, [pathname]);

  return (
    <div className="sp-app">
      <a className="sp-skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>Skip to content</a>
      <header className="sp-header">
        {/* The panel's home is the Once app (once.html); this shell holds the store, library, Studio and settings. */}
        <a className="sp-once" href="once.html#/app/mine"><span aria-hidden="true">←</span> Once</a>
        <nav aria-label="Main">
          <ul className="sp-nav">
            {NAV.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to}>
                  {n.label}
                  {n.to === '/inbox' && inbox > 0 && (
                    <span className="sp-badge" data-testid="inbox-badge">
                      {inbox}<span className="once-sr-only"> open</span>
                    </span>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" ref={main} tabIndex={-1} className="sp-main">
        <AppRoutes />
      </main>
      <ConnectionStatus />
      <DialogLayer />
      <ToastLayer />
    </div>
  );
}

function ConnectionStatus() {
  const { ping } = useServices();
  const [status, setStatus] = useState('Connecting…');
  useEffect(() => {
    if (!ping) return;
    let live = true;
    void ping().then((r) => {
      if (live) setStatus(r.ok ? 'Connected to the service worker and the offscreen runner.' : `Not connected: ${r.error.message}`);
    });
    return () => { live = false; };
  }, [ping]);
  if (!ping) return null;
  return <p role="status" data-testid="connection" className="sp-conn once-muted">{status}</p>;
}

// ---- Dialogs (B9) ----------------------------------------------------------------------------------------

/** Shows the first waiting confirm or consent request; answers go back through the dialog host. */
export function DialogLayer() {
  const { dialogs } = useServices();
  const item = useCurrentDialog(dialogs);
  if (!item) return null;
  if (item.kind === 'confirm') return <ConfirmView key={item.id} item={item} />;
  if (item.kind === 'consent') return <ConsentView key={item.id} item={item} />;
  return <BuildConsentView key={item.id} item={item} />;
}

function useRecipeTitle(recipeId: string | undefined) {
  const { recipeTitle } = useServices();
  const [title, setTitle] = useState<string | undefined>();
  useEffect(() => {
    if (!recipeId || !recipeTitle) return;
    let live = true;
    void recipeTitle(recipeId).then((t) => { if (live) setTitle(t); }, () => undefined);
    return () => { live = false; };
  }, [recipeId, recipeTitle]);
  return title ?? recipeId;
}

function ConfirmView({ item }: { item: Extract<DialogItem, { kind: 'confirm' }> }) {
  const { dialogs, screens } = useServices();
  const { ask } = item;
  const title = useRecipeTitle(ask.recipeId);
  const [shot, setShot] = useState<ImageRef | undefined>();
  useEffect(() => {
    if (!ask.screenshotId || !screens) return;
    let live = true;
    void screens.get(ask.screenshotId).then((s) => { if (live) setShot(s); }, () => undefined);
    return () => { live = false; };
  }, [ask.screenshotId, screens]);
  return (
    <ConfirmDialog
      open title="Confirm this step" confirmLabel="Yes, do it" cancelLabel="Cancel"
      onConfirm={() => dialogs.answer(item.id, true)} onCancel={() => dialogs.answer(item.id, false)}
    >
      {title && <p className="once-muted">{title}</p>}
      <p><strong>{ask.summary}</strong></p>
      {ask.preview && <pre className="once-preview" tabIndex={0} aria-label="Details">{ask.preview}</pre>}
      {shot && <Screenshot image={shot} alt="The page before this step" caption="The page right now" />}
    </ConfirmDialog>
  );
}

function ConsentView({ item }: { item: Extract<DialogItem, { kind: 'consent' }> }) {
  const { dialogs, quotaFor } = useServices();
  const { ask } = item;
  const title = useRecipeTitle(ask.recipeId);
  const [quota, setQuota] = useState<{ used: number; limit: number } | undefined>();
  useEffect(() => {
    if (!quotaFor) return;
    let live = true;
    void quotaFor(ask).then((q) => { if (live) setQuota(q); }, () => undefined);
    return () => { live = false; };
  }, [ask, quotaFor]);
  return (
    <ConsentDialog
      open recipeTitle={title ?? ask.recipeId} purpose={ask.purpose} preview={ask.preview} reason={ask.reason}
      {...(quota ? { quota } : {})}
      onDecide={(d) => dialogs.answer(item.id, d)}
    />
  );
}

const BUILD_TEXT: Record<BuildCall, string> = {
  plan: 'plan your automation', draft: 'write the recipe', recording: 'turn your recording into a recipe',
  tests: 'write test cases', fix: 'suggest a fix', moderate: 'check the listing against the store policy',
};

function BuildConsentView({ item }: { item: Extract<DialogItem, { kind: 'build' }> }) {
  const { dialogs } = useServices();
  const { ask } = item;
  return (
    <ConfirmDialog
      open title="Send to cloud AI?" tone="primary" confirmLabel="Send" cancelLabel="Don't send"
      onConfirm={() => dialogs.answer(item.id, true)} onCancel={() => dialogs.answer(item.id, false)}
    >
      <p>Studio wants to use cloud AI to {BUILD_TEXT[ask.call]}.</p>
      <p><strong>Why:</strong> {ask.reason}</p>
      <p>Exactly what will be sent:</p>
      <pre className="once-preview" tabIndex={0} aria-label="Text that will be sent">{ask.preview}</pre>
    </ConfirmDialog>
  );
}

// ---- Toasts ------------------------------------------------------------------------------------------------

export function ToastLayer() {
  const { toasts } = useServices();
  const items = useToastList(toasts);
  if (!items.length) return null;
  return (
    <div className="sp-toasts">
      {items.map((t) => <ToastRow key={t.id} item={t} dismiss={toasts.dismiss} />)}
    </div>
  );
}

function ToastRow({ item, dismiss }: { item: ToastItem; dismiss: (id: number) => void }) {
  const onDismiss = useCallback(() => dismiss(item.id), [dismiss, item.id]);
  return <Toast tone={item.tone} onDismiss={onDismiss} {...(item.timeoutMs ? { timeoutMs: item.timeoutMs } : {})}>{item.text}</Toast>;
}
