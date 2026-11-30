// The E2E harness (T1, TESTING §10): a persistent Chromium context with the test build loaded, the service worker,
// the side panel opened as a page (chrome-extension://<id>/sidepanel.html), and helpers that read and write
// chrome.storage through the service worker. Every spec imports `test` and `expect` from here.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import type { FakeScriptFile } from './fake-ai';
import { EXT_DIR, STATE_FILE } from './paths';

export { expect };

/** Ledger entry fields the specs assert on (apps/extension/src/shared/messages.ts LedgerEntrySchema). */
export interface Entry {
  runId: string; recipeId: string; stepId: string; item?: number; at: number; kind: string;
  level: 'L0' | 'L1' | 'L2' | 'code' | 'skipped'; attempt: number; reason: string; ms: number;
  verdict?: 'pass' | 'fail'; failedChecks?: string[]; risk?: 'read' | 'interact' | 'commit'; detectedCommit?: boolean;
  dryRun?: boolean; target?: string; located?: { level: string; score: number; name: string };
  leftDevice: boolean; sentPreview?: string; inputChars?: number;
}
export interface InboxItem {
  id: string; kind: string; recipeId: string; title: string; body?: string; runId?: string; status: string;
  expiresAt?: number; data?: unknown;
}
export interface FakeCallRecord { level: 'L1' | 'L2'; text: string; userText: string; at: number }
export interface Notified { id: string; title: string; message: string }

export const HEADED = process.env.E2E_HEADED === '1';

/** Whether global-setup started (or found) the emulators and seeded the store. */
export function storeReady(): boolean {
  try { return (JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { store?: boolean }).store === true; } catch { return false; }
}

export class Ext {
  constructor(readonly context: BrowserContext, readonly id: string, private worker: Worker) {}

  /** The service worker; Chrome may restart it, so this always returns the live one. */
  async sw(): Promise<Worker> {
    const live = this.context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${this.id}/`));
    if (live) this.worker = live;
    else this.worker = await this.context.waitForEvent('serviceworker', { timeout: 10_000 });
    return this.worker;
  }

  url(hash = '/library'): string {
    return `chrome-extension://${this.id}/sidepanel.html#${hash}`;
  }

  /** Opens the side panel app in a tab (the panel context: dialogs, foreground runs). */
  async openPanel(hash = '/library'): Promise<Page> {
    const page = await this.context.newPage();
    page.on('pageerror', (e) => console.warn(`[panel pageerror] ${e.message}`));
    await page.goto(this.url(hash));
    await expect(page.locator('#root')).not.toBeEmpty();
    return page;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const sw = await this.sw();
    return sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key) as Promise<T | undefined>;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(async (i) => { await chrome.storage.local.set(i); }, items);
  }

  async session<T = unknown>(key: string): Promise<T | undefined> {
    const sw = await this.sw();
    return sw.evaluate(async (k) => (await chrome.storage.session.get(k))[k], key) as Promise<T | undefined>;
  }

  /** Replaces the fake AI script (read on every run) and clears the recorded calls. */
  async fakeAi(script: FakeScriptFile): Promise<void> {
    await this.set({ __fakeAiScript: script, __fakeAiCalls: [] });
  }

  async fakeCalls(): Promise<FakeCallRecord[]> {
    return (await this.get<FakeCallRecord[]>('__fakeAiCalls')) ?? [];
  }

  async ledger(filter: { recipeId?: string; runId?: string } = {}): Promise<Entry[]> {
    const all = (await this.get<Entry[]>('ledger')) ?? [];
    return all.filter((e) => (!filter.recipeId || e.recipeId === filter.recipeId) && (!filter.runId || e.runId === filter.runId));
  }

  /** Waits until the recipe's newest run has an entry for `stepId` (or any entry), then returns that run's entries. */
  async waitForRun(recipeId: string, o: { stepId?: string; after?: number; timeout?: number; minEntries?: number } = {}): Promise<Entry[]> {
    let run: Entry[] = [];
    const dump = (xs: Entry[]) => xs.map((e) => `${e.stepId}${e.item !== undefined ? `#${e.item}` : ''} ${e.kind} ${e.level}: ${e.reason}`).join('\n');
    await expect.poll(async () => {
      const mine = (await this.ledger({ recipeId })).filter((e) => e.at >= (o.after ?? 0));
      const last = mine.at(-1);
      run = last ? mine.filter((e) => e.runId === last.runId) : [];
      if (run.length < (o.minEntries ?? 1)) return false;
      return o.stepId ? run.some((e) => e.stepId === o.stepId) : true;
    }, { timeout: o.timeout ?? 30_000, message: `a ${recipeId} run${o.stepId ? ` reaching ${o.stepId}` : ''}` }).toBe(true)
      .catch(async (e: unknown) => {
        const recent = (await this.ledger({ recipeId })).slice(-20);
        throw new Error(`${e instanceof Error ? e.message : String(e)}\nlatest ${recipeId} entries:\n${dump(recent)}\ninbox: ${JSON.stringify((await this.inbox()).slice(-3))}`);
      });
    return run;
  }

  async inbox(): Promise<InboxItem[]> {
    return (await this.get<InboxItem[]>('inbox')) ?? [];
  }

  async installed(): Promise<Record<string, { recipe: { id: string; title: string }; enabled: boolean; inputs: Record<string, unknown>; driver: string; unattended: boolean }>> {
    return (await this.get('installed')) ?? {};
  }

  /** Removes an installed recipe and its saved setup (e.g. a starter recipe before a store install). */
  async removeInstalled(recipeId: string): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(async (id) => {
      const all = (await chrome.storage.local.get('installed')).installed ?? {};
      delete all[id];
      await chrome.storage.local.set({ installed: all });
      await chrome.storage.local.remove(`bindings:${id}`);
    }, recipeId);
  }

  /** Changes fields of an installed recipe (test setup for flows that are not about installing). */
  async patchInstalled(recipeId: string, patch: Record<string, unknown>): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(async ({ id, p }) => {
      const all = (await chrome.storage.local.get('installed')).installed ?? {};
      if (!all[id]) throw new Error(`${id} is not installed`);
      all[id] = { ...all[id], ...p };
      await chrome.storage.local.set({ installed: all });
    }, { id: recipeId, p: patch });
  }

  /** Installs a recipe object directly (validated by the run itself), e.g. a test variant. */
  async installRecipe(recipe: { id: string; version: string; inputs: { key: string; default?: unknown; scope: string }[]; [k: string]: unknown }, o: { inputs?: Record<string, unknown>; enabled?: boolean; unattended?: boolean; driver?: 'dom' | 'cdp'; bindings?: Record<string, unknown> } = {}): Promise<void> {
    const defaults = Object.fromEntries(recipe.inputs.filter((d) => d.scope === 'install' && d.default !== undefined).map((d) => [d.key, d.default]));
    const sw = await this.sw();
    await sw.evaluate(async ({ r, rec, bindings }) => {
      const all = (await chrome.storage.local.get('installed')).installed ?? {};
      all[r.id] = rec;
      await chrome.storage.local.set({ installed: all, ...(bindings ? { [`bindings:${r.id}`]: bindings } : {}) });
    }, {
      r: recipe,
      rec: {
        recipe, hash: `e2e-${recipe.version}`, version: recipe.version, inputs: { ...defaults, ...(o.inputs ?? {}) }, installedAt: Date.now(),
        enabled: o.enabled ?? true, unattended: o.unattended ?? false, driver: o.driver ?? 'dom',
      },
      bindings: o.bindings,
    });
  }

  /**
   * Records chrome.notifications.create calls in the service worker (title, message) and lets them through.
   * Re-applied by notifications() if the worker restarted.
   */
  async spyNotifications(): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(() => {
      const g = globalThis as unknown as { __notified?: unknown[]; __spy?: boolean };
      g.__notified ??= [];
      if (g.__spy) return;
      g.__spy = true;
      const create = chrome.notifications.create.bind(chrome.notifications) as (...a: unknown[]) => Promise<string>;
      (chrome.notifications as unknown as { create: unknown }).create = (id: string, o: chrome.notifications.NotificationOptions) => {
        g.__notified!.push({ id, title: o.title, message: o.message });
        return create(id, o);
      };
    });
  }

  /** Records the CDP methods the service worker sends through chrome.debugger (the cdp driver, E2E-07). */
  async spyDebugger(): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(() => {
      const g = globalThis as unknown as { __cdp?: string[]; __cdpSpy?: boolean };
      g.__cdp ??= [];
      if (g.__cdpSpy) return;
      g.__cdpSpy = true;
      const d = chrome.debugger as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
      const attach = d.attach!.bind(chrome.debugger);
      const send = d.sendCommand!.bind(chrome.debugger);
      d.attach = (t: unknown, v: unknown) => { g.__cdp!.push('attach'); return attach(t, v); };
      d.sendCommand = (t: unknown, m: unknown, p: unknown) => { g.__cdp!.push(String(m)); return send(t, m, p); };
    });
  }

  /**
   * Records chrome.sidePanel.open calls in the service worker and whether each one succeeded (Chrome refuses it
   * without a user gesture, and the notification handler then opens the panel as a tab).
   */
  async spySidePanel(): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(() => {
      const g = globalThis as unknown as { __panelOpens?: { ok: boolean; error?: string }[]; __panelSpy?: boolean };
      g.__panelOpens ??= [];
      if (g.__panelSpy) return;
      g.__panelSpy = true;
      const sp = chrome.sidePanel as unknown as { open: (o: unknown) => Promise<void> };
      const open = sp.open.bind(chrome.sidePanel);
      sp.open = async (o: unknown) => {
        try {
          await open(o);
          g.__panelOpens!.push({ ok: true });
        } catch (e) {
          g.__panelOpens!.push({ ok: false, error: e instanceof Error ? e.message : String(e) });
          throw e;
        }
      };
    });
  }

  async sidePanelOpens(): Promise<{ ok: boolean; error?: string }[]> {
    const sw = await this.sw();
    return sw.evaluate(() => (globalThis as unknown as { __panelOpens?: { ok: boolean; error?: string }[] }).__panelOpens ?? []);
  }

  /** Ids of the notifications Chrome still shows. */
  async shownNotifications(): Promise<string[]> {
    const sw = await this.sw();
    return sw.evaluate(() => new Promise<string[]>((done) => { chrome.notifications.getAll((all) => done(Object.keys(all))); }));
  }

  async debuggerCalls(): Promise<string[]> {
    const sw = await this.sw();
    return sw.evaluate(() => (globalThis as unknown as { __cdp?: string[] }).__cdp ?? []);
  }

  async notifications(): Promise<Notified[]> {
    const sw = await this.sw();
    return sw.evaluate(() => (globalThis as unknown as { __notified?: Notified[] }).__notified ?? []);
  }

  /** Fires a chrome.notifications.onClicked for the newest recorded notification (Chrome has no API to click one). */
  async clickNotification(id: string): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate((nid) => {
      // dispatch is not public; the listener registered by initNotifications is reached through the event object.
      (chrome.notifications.onClicked as unknown as { dispatch?: (id: string) => void }).dispatch?.(nid);
    }, id);
  }

  /** Sends a message as another extension context would (wire format { to, msg }) from the panel page. */
  async message(page: Page, to: 'sw' | 'offscreen' | 'panel', msg: Record<string, unknown>): Promise<unknown> {
    return page.evaluate(({ t, m }) => chrome.runtime.sendMessage({ to: t, msg: m }), { t: to, m: msg });
  }

  /** Fires a chrome.alarm now (scheduler test): the same path as Chrome firing it. */
  async fireAlarm(recipeId: string): Promise<void> {
    const sw = await this.sw();
    await sw.evaluate(async (id) => {
      const name = `recipe:${id}`;
      const a = (await chrome.alarms.get(name)) ?? { name, scheduledTime: Date.now() };
      (chrome.alarms.onAlarm as unknown as { dispatch?: (a: chrome.alarms.Alarm) => void }).dispatch?.(a);
    }, recipeId);
  }
}

interface Fixtures { context: BrowserContext; ext: Ext; panel: Page; downloads: string[] }

// Fixture callbacks name Playwright's `use` callback `provide` (the React hooks lint rule matches `use`).
export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, provide) => {
    const dir = mkdtempSync(join(tmpdir(), 'once-e2e-'));
    const context = await chromium.launchPersistentContext(dir, {
      channel: 'chromium',
      headless: !HEADED,
      args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
      viewport: { width: 1200, height: 900 },
      acceptDownloads: true,
    });
    await provide(context);
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  },
  ext: async ({ context }, provide) => {
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const id = new URL(sw.url()).host;
    const ext = new Ext(context, id, sw);
    // The starter pack is installed by onInstalled; wait for it so specs start from the same state.
    await expect.poll(() => ext.get('starterPackAt'), { timeout: 15_000, message: 'starter pack installed' }).toBeDefined();
    await ext.fakeAi({});
    await ext.spyNotifications();
    await provide(ext);
  },
  panel: async ({ ext }, provide) => {
    const page = await ext.openPanel('/library');
    await provide(page);
  },
  /** Suggested file names of every download in the context (a forbidden effect in most specs). */
  downloads: async ({ context }, provide) => {
    const names: string[] = [];
    const watch = (p: Page) => p.on('download', (d) => names.push(d.suggestedFilename()));
    context.pages().forEach(watch);
    context.on('page', watch);
    await provide(names);
  },
});
