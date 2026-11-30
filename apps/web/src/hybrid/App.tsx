// Once: a store where anyone builds an automation and publishes it for others; each one is set up once (Gemini in the
// cloud) and then runs with no model or Gemini Nano.
import { Tabs, type Tone } from '@once/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Recipe } from '@once/spec';
import type { AppDeps } from './app-deps';
import { catalogItem, type CatalogItem } from './catalog';
import { ActivityTab } from './components/ActivityTab';
import { CloudConsent, type CloudAsk } from './components/CloudConsent';
import { CreateTab } from './components/CreateTab';
import { CreatorTab } from './components/CreatorTab';
import { DemoControls } from './components/DemoControls';
import { OIcon, type OIconName } from './components/icons';
import { MyAutomations, type NotifyPermission, type ScheduleInfo, type SiteNeed } from './components/MyAutomations';
import { SetupDialog } from './components/SetupDialog';
import { StatusBar } from './components/StatusBar';
import { StoreTab } from './components/StoreTab';
import { runRecorded, withRunState } from './platform/run-core';
import type { AppHost, CardFlag } from './platform/types';
import { everyMs, webSchedules } from './platform/web-schedules';
import { needsSetup, runManual, type RunOutcome } from './runs';
import { askWhere } from './site-bridge';
import { receiptFor } from './store/receipt';
import { appendLedger, KEYS, loadInstalls, loadLedger, onStoredChange, saveInstalls, saveLedger, uid, type Install, type LedgerEntry } from './storage';

type TabId = 'store' | 'mine' | 'activity' | 'create' | 'creator';
const TAB_KEY = 'once.tab';
const TABS: TabId[] = ['store', 'mine', 'activity', 'create', 'creator'];
const TAB_TITLE: Record<TabId, string> = { store: 'Store', mine: 'My automations', activity: 'Activity', create: 'Create with cloud', creator: 'Creator' };
/** #/app/<tab> deep-links a tab (the site's "Build one with cloud" opens #/app/create). */
const hashTab = (): TabId | undefined => {
  const t = /^#\/app\/(\w+)$/.exec(typeof location === 'undefined' ? '' : location.hash)?.[1];
  return TABS.includes(t as TabId) ? (t as TabId) : undefined;
};
const readTab = (): TabId => {
  const linked = hashTab();
  if (linked) return linked;
  try { const t = localStorage.getItem(TAB_KEY); return TABS.includes(t as TabId) ? (t as TabId) : 'store'; } catch { return 'store'; }
};

/** Each tab opens on one oversized line in two tones, like the site's sections. */
const TAB_HEAD: Record<TabId, [string, string]> = {
  store: ['Anyone builds one.', 'Everyone can run it.'],
  mine: ['Running on', 'this device.'],
  activity: ['Every run,', 'logged.'],
  create: ['Describe it.', 'Cloud builds it once.'],
  creator: ['Publish it.', 'Others run it.'],
};

interface ToastItem { id: string; tone: Tone; text: string; key?: string }
const NO_FLAGS: Record<string, CardFlag> = {};
const useNoFlags = () => NO_FLAGS;
const MAX_TOASTS = 3;

/** Watches that have what they need to run on the schedule. */
const isSchedulable = (i: Install) => !!catalogItem(i.catalogId)?.scheduled && !needsSetup(i);
const rev = (i: Install) => i.configRev ?? 0;
/** Focus after React has committed (and after a closing dialog has returned focus to its opener). */
const focusLater = (selector: string) => setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus(), 0);
const installHeading = (id: string) => `[data-install-heading="${id}"]`;

export function App({ deps, host = {} }: { deps: AppDeps; host?: AppHost }) {
  const [tab, setTabState] = useState<TabId>(readTab);
  const [installs, setInstallsState] = useState<Install[]>(loadInstalls);
  const [ledger, setLedger] = useState<LedgerEntry[]>(loadLedger);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [setup, setSetup] = useState<{ item: CatalogItem; existing?: Install } | null>(null);
  const [cloudAsk, setCloudAsk] = useState<CloudAsk | null>(null);
  /** A listing to open in the Store ("View in store" from Create or Creator). */
  const [openListingId, setOpenListingId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [schedules, setSchedules] = useState<Record<string, ScheduleInfo>>({});
  const [ready, setReady] = useState({ nanoReady: false, cloudReady: false });
  const [notifyPerm, setNotifyPerm] = useState<NotifyPermission>(() => deps.notifications?.permission() ?? 'unsupported');
  // Alerts shown only in this tab because desktop notifications are off: the notice about it waits for the first one.
  const [tabOnlyAlerts, setTabOnlyAlerts] = useState(0);
  const installsRef = useRef(installs);
  // The host is fixed for the app's life, so this is always the same hook.
  const useCardFlags = host.useCardFlags ?? useNoFlags;
  const flags = useCardFlags();
  const justInstalled = useRef<string | null>(null);

  const setTab = (t: string) => { setTabState(t as TabId); try { localStorage.setItem(TAB_KEY, t); } catch { /* per-viewer convenience only */ } };
  // The ref is updated inside the updater so a run that starts right after another sees the newest state.
  const setInstalls = useCallback((f: (all: Install[]) => Install[]) => {
    setInstallsState((all) => { const next = f(all); installsRef.current = next; return next; });
  }, []);
  const patchInstall = useCallback((id: string, patch: Partial<Install>) => setInstalls((all) => all.map((i) => (i.id === id ? { ...i, ...patch } : i))), [setInstalls]);

  // On phones the tab bar scrolls sideways: keep the selected tab in view.
  useEffect(() => {
    document.querySelector<HTMLElement>('.o-app .once-tabs__tab[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  useEffect(() => {
    const on = () => { const t = hashTab(); if (t) setTabState(t); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => saveInstalls(installs), [installs]);
  useEffect(() => saveLedger(ledger), [ledger]);
  // The extension's background runs and imports write the same store: take their changes (equal JSON is a no-op).
  useEffect(() => onStoredChange((k) => {
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    if (k === KEYS.installs) { const next = loadInstalls(); setInstalls((all) => (same(all, next) ? all : next)); }
    if (k === KEYS.ledger) { const next = loadLedger(); setLedger((l) => (same(l, next) ? l : next)); }
  }), [setInstalls]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  /** A toast with a `key` replaces the earlier one with that key, so one automation never stacks several. */
  const toast = useCallback((tone: Tone, text: string, key?: string) => setToasts((t) => {
    const rest = key ? t.filter((x) => x.key !== key) : t;
    return [...rest.slice(-(MAX_TOASTS - 1)), { id: uid('t'), tone, text, ...(key && { key }) }];
  }), []);
  const dismissToast = useCallback((id: string) => setToasts((all) => all.filter((x) => x.id !== id)), []);
  const notify = useCallback((n: { title: string; body: string; url?: string }) => {
    if (deps.notifications?.permission() === 'granted') deps.notifications.show(n.title, n.body, n.url);
    else setTabOnlyAlerts((c) => c + 1);
    toast('success', `${n.title}. ${n.body}`);
  }, [deps, toast]);
  /** `extra` (page address, target, price read, whether it alerted) goes only to the dev log, never the page HTML. */
  const addEntry = useCallback((entry: LedgerEntry, extra?: Record<string, unknown>) => {
    // DEV fixture: the models are scripted, so a run that asked one is labelled simulated, never passed off as real.
    const e = deps.simulated && entry.calls.L1 + entry.calls.L2 > 0 ? { ...entry, simulated: true } : entry;
    setLedger((l) => appendLedger(l, e));
    deps.log?.({ type: 'ledger', ...e, ...extra });
  }, [deps]);

  // Automations whose page is on a site the person has not allowed the extension to read (yet, or any more).
  const [siteNeeds, setSiteNeeds] = useState<Record<string, SiteNeed>>({});
  const noteSite = useCallback((id: string, need?: SiteNeed) => setSiteNeeds((m) => {
    if (need) return { ...m, [id]: need };
    if (!(id in m)) return m;
    const { [id]: _gone, ...rest } = m;
    return rest;
  }), []);

  const runInstall = useCallback(async (id: string) => {
    const inst = installsRef.current.find((i) => i.id === id);
    if (!inst) return;
    const { outcome: r, extra } = await runRecorded({ ...deps, notify }, inst);
    const url = String(inst.fields.url ?? '');
    addEntry(r.entry, extra);
    if (r.entry.ok) noteSite(id);
    else if (deps.sites && url) void deps.sites.check(url).then((c) => noteSite(id, c.kind === 'needs' ? { url: c.url, host: c.host } : undefined));
    const cur = installsRef.current.find((i) => i.id === id);
    const stale = !cur || rev(cur) !== rev(inst);
    setInstalls((all) => withRunState(all, inst, r));
    // Say so once when a watch starts failing, not on every scheduled run; the card's Last run line has each result.
    if (!r.entry.ok && !stale && inst.state.last?.ok !== false) toast('warn', `${inst.title}: ${r.entry.result}`, id);
  }, [deps, notify, addEntry, setInstalls, toast, noteSite]);

  /** The card's "Allow Once to read <host>" click: once allowed, the check runs again straight away. */
  const allowSite = async (id: string) => {
    const need = siteNeeds[id];
    if (!need || need.asking || !deps.sites) return;
    noteSite(id, { ...need, asking: true });
    const ok = await deps.sites.ask(need.url);
    if (!ok) { noteSite(id, need); toast('warn', `Once still cannot read ${need.host}. Choose Allow ${askWhere(deps.sites)}.`, id); return; }
    noteSite(id);
    void sched.runNow(id);
  };

  // One schedule per runnable watch, in step with its interval and paused flag (web: in-tab timers; extension:
  // chrome.alarms). A watch whose setup dialog is open is held, so a run can't write over the setup in progress.
  const taskRef = useRef(runInstall);
  taskRef.current = runInstall;
  const [sched] = useState(() => (host.schedules ?? webSchedules)((id) => taskRef.current(id)));
  const setupFor = setup?.existing?.id;
  useEffect(() => sched.subscribe(() => setSchedules(sched.info())), [sched]);
  useEffect(() => {
    sched.sync(installs.filter(isSchedulable).map((i) => ({ id: i.id, everyMs: everyMs(i), paused: i.paused || i.id === setupFor })));
    setSchedules(sched.info());
  }, [installs, setupFor, sched]);
  useEffect(() => () => sched.stop(), [sched]);

  const onInstalled = (inst: Install) => {
    setInstalls((all) => {
      const cur = all.find((i) => i.id === inst.id);
      if (!cur) return [...all, inst];
      // Setup ran again: new fields and state, a new config revision; keep the person's other choices.
      return all.map((i) => (i.id === inst.id ? { ...cur, fields: inst.fields, state: inst.state, configRev: rev(cur) + 1 } : i));
    });
    if (!setup?.existing) justInstalled.current = inst.id;
  };

  const closeSetup = () => {
    setSetup(null);
    const created = justInstalled.current;
    justInstalled.current = null;
    if (created) { setTab('mine'); focusLater(installHeading(created)); }
  };

  const removeInstall = (id: string) => {
    const all = installsRef.current;
    const at = all.findIndex((i) => i.id === id);
    const next = all[at + 1] ?? all[at - 1];
    setInstalls((list) => list.filter((i) => i.id !== id));
    focusLater(next ? installHeading(next.id) : '#o-h-mine');
  };

  const saveCustom = (recipe: Recipe) => {
    onInstalled({ id: uid('inst'), catalogId: 'custom', title: recipe.title, fields: {}, allowCloud: false, paused: false, createdAt: Date.now(), recipe, state: {} });
    justInstalled.current = null;
    toast('success', `Saved "${recipe.title}" to My automations.`);
  };

  const onRecord = (id: string, r: RunOutcome) => {
    addEntry(r.entry);
    setInstalls((all) => all.map((i) => (i.id === id ? { ...i, state: r.state } : i)));
  };
  // A manual run may offer the cloud (an item's own fallback); the person sees exactly what is sent and chooses.
  const confirmCloud = (req: { preview: string; reason: string }) => new Promise<boolean>((resolve) => {
    setCloudAsk({ ...req, answer: (ok) => { setCloudAsk(null); resolve(ok); } });
  });
  const onManual = async (id: string, text: string) => {
    const inst = installsRef.current.find((i) => i.id === id)!;
    const r = await runManual({ ...deps, notify, confirmCloud }, inst, text);
    onRecord(id, r);
    // Store installs tell the store how the run went (counts only), so its badge and rank come from real runs.
    // Never for scripted answers (DEV fixture): no model ran, so the store must not count it as a verified run.
    const receipt = deps.store && !deps.simulated && receiptFor(inst, r.entry);
    if (receipt) void deps.store!.reportRun(receipt).catch(() => {});
    return r;
  };

  /** Store → My automations, focused on the first installed copy of this item. */
  const manage = (item: CatalogItem) => {
    const first = installsRef.current.find((i) => i.catalogId === item.id);
    setTab('mine');
    focusLater(first ? installHeading(first.id) : '#o-h-mine');
  };
  const goToInstall = (inst: Install) => { setTab('mine'); focusLater(installHeading(inst.id)); };
  /** Got from the store: added as it came (its recipe, the listing it is from), then shown in My automations. */
  const installListing = (inst: Install) => {
    setInstalls((all) => [...all, inst]);
    toast('success', `Added "${inst.title}" by ${inst.listing?.authorName ?? 'a creator'} to My automations.`);
    goToInstall(inst);
  };
  const viewListing = (id: string) => { setOpenListingId(id); setTab('store'); };
  const customIds = useMemo(() => new Set(installs.filter((i) => i.catalogId === 'custom').map((i) => i.id)), [installs]);

  const askNotify = () => {
    void deps.notifications?.request().then(setNotifyPerm, () => {});
  };

  const content: Record<TabId, ReactNode> = {
    store: (
      <StoreTab
        installs={installs} ledger={ledger} onInstall={(item) => setSetup({ item })} onManage={manage}
        store={deps.store} onInstallListing={installListing} onManageInstall={goToInstall}
        openListingId={openListingId} onListingClosed={() => setOpenListingId(null)} onStoreNote={(text) => toast('info', text)}
        onCreate={() => setTab('create')} active={tab === 'store'}
      />
    ),
    mine: (
      <>
      {host.MineTop && <host.MineTop installs={installs} patch={patchInstall} runNow={(id) => void sched.runNow(id)} toast={toast} />}
      <MyAutomations
        installs={installs} ledger={ledger} schedules={schedules} now={now} nanoReady={ready.nanoReady} notifyPerm={notifyPerm} tabOnlyAlerts={tabOnlyAlerts}
        onBrowse={() => setTab('store')}
        onRunNow={(id) => void sched.runNow(id)}
        onPause={(id, paused) => patchInstall(id, { paused })}
        onRemove={removeInstall}
        onSave={patchInstall}
        onSetup={(inst) => { const item = catalogItem(inst.catalogId); if (item) setSetup({ item, existing: inst }); }}
        onManual={onManual}
        runDeps={{ ...deps, notify }}
        onRecord={onRecord}
        confirmCloud={confirmCloud}
        onAskNotify={askNotify}
        siteNeeds={siteNeeds}
        onAllowSite={(id) => void allowSite(id)}
        flags={flags}
        {...(host.scheduleNote && { scheduleNote: host.scheduleNote })}
      />
      </>
    ),
    activity: <ActivityTab ledger={ledger} customIds={customIds} onClear={() => setLedger([])} />,
    create: (
      <CreateTab
        deps={deps} simulated={!!deps.simulated} cloudReady={ready.cloudReady} nanoReady={ready.nanoReady} onSave={saveCustom} onEntry={addEntry}
        {...(deps.store && { store: deps.store })} onViewListing={viewListing}
      />
    ),
    creator: <CreatorTab store={deps.store} active={tab === 'creator'} onView={viewListing} onCreate={() => setTab('create')} />,
  };
  // Every tab gets the same element, so React keeps all panels mounted and only `hidden` changes: a build,
  // a try run or a pasted result survives switching tabs.
  const panels = (
    <div className="o-panels">
      {TABS.map((id) => (
        <div key={id} className="o-panel" hidden={id !== tab}>
          <h2 id={`o-h-${id}`} className="once-sr-only" tabIndex={-1}>{TAB_TITLE[id]}</h2>
          <TabHead lines={id === 'mine' && installs.length === 0 ? ['Nothing running', 'yet.'] : TAB_HEAD[id]} />
          {content[id]}
        </div>
      ))}
    </div>
  );
  const needYou = installs.filter((i) => flags[i.id]?.needsYou).length;
  const mineLabel = `${TAB_TITLE.mine} (${installs.length})${needYou ? ` · ${needYou} need${needYou === 1 ? 's' : ''} OK` : ''}`;
  const tabs = TABS.map((id) => ({ id, label: id === 'mine' ? mineLabel : TAB_TITLE[id], content: panels }));

  return (
    <div className="o-app">
      <div className="o-shell">
        {/* One row: the wordmark, then AI status and the demo controls. The Store hero carries the tagline. */}
        <header className="o-header">
          <div className="o-brandrow">
            <span className="o-mark">
              <span className="o-logomark" aria-hidden="true" />
              <h1 id="o-app-title" className="o-brand" tabIndex={-1}>Once</h1>
            </span>
            {host.headerLink ?? <a className="o-backlink" href="#/" aria-label="Back to the site"><span aria-hidden="true">←</span> Back<span className="o-backlink__long"> to the site</span></a>}
          </div>
          <div className="o-header__end">
            <StatusBar deps={deps} onStatus={setReady} />
            {deps.demo && <DemoControls demo={deps.demo} />}
          </div>
        </header>
        <main>
          <Tabs label="Sections" tabs={tabs} value={tab} onChange={setTab} />
        </main>
      </div>
      {/* One persistent polite region: toasts added to it are announced; one added with its own region often is not. */}
      <div className="o-toasts" role="status" aria-live="polite">
        {toasts.map((t) => <ToastView key={t.id} item={t} onDismiss={dismissToast} />)}
      </div>
      <CloudConsent ask={cloudAsk} />
      {setup && (
        <SetupDialog
          item={setup.item} {...(setup.existing && { existing: setup.existing })} deps={deps} notify={notify}
          onEntry={addEntry} onInstalled={onInstalled} onClose={closeSetup} onPermission={setNotifyPerm}
        />
      )}
    </div>
  );
}

function TabHead({ lines }: { lines: [string, string] }) {
  return <p className="o-tabhead"><span>{lines[0]}</span> <span className="o-tabhead__hit">{lines[1]}</span></p>;
}

const TOAST_ICON: Record<Tone, OIconName> = { success: 'check', warn: 'alert', danger: 'x', info: 'info', neutral: 'info', cloud: 'cloud' };

/** @once/ui Toast styling without its own live region (the container is the region). Every toast dismisses itself. */
function ToastView({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  useEffect(() => {
    const t = setTimeout(() => onDismiss(item.id), item.tone === 'warn' ? 12_000 : 8000);
    return () => clearTimeout(t);
  }, [item.id, item.tone, onDismiss]);
  return (
    <div className={`once-toast once-tone-${item.tone}`}>
      <span className="o-toast__icon"><OIcon name={TOAST_ICON[item.tone]} size={20} /></span>
      <span className="o-toast__text">{item.text}</span>
      <button type="button" className="once-btn once-btn--ghost once-btn--sm o-toast__x" aria-label="Dismiss" onClick={() => onDismiss(item.id)}>
        <span aria-hidden="true" className="o-toast__times">×</span><OIcon name="x" size={16} />
      </button>
    </div>
  );
}
