// The Once app's AppDeps in the extension, for the side panel and the offscreen runner: Firebase AI Logic clients
// (through @once/ai, so firebase/ai stays in firebase-client.ts), the shared weekly cloud quota, pages read by the
// service worker (HY_SITE → sw/read-page.ts), Chrome's own site prompt from the panel's click, notifications, and
// (panel only) the store. Background runs get no store: store installs run only by hand.
import { createFirebaseClients } from '@once/ai/firebase-client';
import type { OnceFirebase } from '@once/store-client';
import type { AppDeps, DemoPageState } from '@hybrid/app-deps';
import { snapshotSender } from '@hybrid/dev-snapshot';
import { renderDoc } from '@hybrid/page-doc';
import { fetchSameOrigin } from '@hybrid/platform/fetch-same';
import { nanoControls } from '@hybrid/platform/nano';
import { createSiteBridge, type BridgeOptions, type SiteAccess } from '@hybrid/site-bridge';
import { createHybridStore } from '@hybrid/store/firebase';
import { signInWithGoogle } from '../shared/auth';
import { ALLOW_LOCALHOST } from '../shared/env';
import { downClient } from '../shared/firebase';
import { send, WebUrlSchema } from '../shared/messages';
import { chromeQuotaStore } from '../shared/quota-store';
import { policy as rcPolicy } from '../shared/rc';
import { readTarget, rememberPage } from '../shared/site-access';
import { LOCAL_ONCE_PAGE } from '../shared/store-origins';
import type { Ask } from './gates';

export type Ctx = 'panel' | 'offscreen';
type Runtime = NonNullable<ReturnType<NonNullable<BridgeOptions['runtime']>>>;

/** The site bridge's messages, answered by the service worker instead of a web page's external messaging. */
export function swRuntime(): Runtime {
  return {
    sendMessage(_id, msg, cb) {
      const req = msg as { t: 'READ_PAGE' | 'HAS_SITE'; url: string; render?: true };
      void send('sw', { t: 'HY_SITE', req }, { timeoutMs: req.render ? 65_000 : 25_000 })
        .then((r) => cb(r.ok ? r.value : { ok: false, message: r.error.message }));
    },
  };
}

/**
 * The panel's "Allow Once to read <host>": Chrome's own prompt, asked from the click (its first call, so the gesture
 * holds), then the page is remembered as allowed (readSites), as the site-access window does.
 */
export function panelSites(check: SiteAccess['check'], local = ALLOW_LOCALHOST, perms = () => chrome.permissions): SiteAccess {
  const hadSite = new Map<string, boolean>();
  return {
    prompt: 'chrome',
    async check(url) {
      const c = await check(url);
      const t = readTarget(url, local);
      // Known before the click, so the click's first call is still the request.
      if (c.kind === 'needs' && t.ok) hadSite.set(t.origin, await perms().contains({ origins: [t.origin] }).catch(() => false));
      return c;
    },
    ask(url) {
      const t = readTarget(url, local);
      if (!t.ok) return Promise.resolve(false);
      return perms().request({ origins: [t.origin] }).then(async (yes) => {
        if (yes) await rememberPage(t.origin, t.url, hadSite.get(t.origin) ?? false);
        return yes;
      }, () => false);
    },
  };
}

/** A system notification from any context; a click opens `url` (http(s) only), else the Once panel (sw/notifications.ts). */
export function notifySw(n: { title: string; body: string; url?: string }): void {
  const url = n.url && WebUrlSchema.safeParse(n.url).success ? n.url : undefined;
  void send('sw', { t: 'NOTIFY', title: n.title.slice(0, 200), body: n.body.slice(0, 2000), ...(url && { url }) });
}

export interface ExtensionDepsOpts {
  /** Panel only: shows exactly what will be sent; true on Allow. */
  confirmCloud?: Ask;
  /** Dev and test builds: demo controls, page snapshots and the dev log go to the Once dev server. */
  dev?: boolean;
  fetch?: typeof fetch;
}

const notReady = (why: string) => ({ device: downClient('L1', why), cloud: downClient('L2', why), builder: downClient('L2', why) });

export function extensionDeps(ctx: Ctx, fb: OnceFirebase | undefined, o: ExtensionDepsOpts = {}): AppDeps {
  const dev = o.dev ?? ALLOW_LOCALHOST;
  const http = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ai = fb ? createFirebaseClients(fb.app, rcPolicy) : notReady('Firebase is not initialized in this context');
  // Demo pages are on the Once dev server, read directly; every other page through the service worker.
  const pageOrigin = dev ? LOCAL_ONCE_PAGE.origin : new URL(chrome.runtime.getURL('')).origin;
  const bridge = createSiteBridge({ extensionId: chrome.runtime.id, pageOrigin, fetchSame: fetchSameOrigin, runtime: swRuntime });
  const demoJson = async (init?: RequestInit): Promise<DemoPageState> => {
    const res = await http(`${LOCAL_ONCE_PAGE.origin}/demo-pages/__state`, { cache: 'no-store', ...init });
    const body = await res.json() as DemoPageState & { error?: string };
    if (!res.ok) throw new Error(body.error ?? `the server answered ${res.status}`);
    return body;
  };
  const source = ctx === 'panel' ? 'extension-panel' : 'extension-background';
  return {
    device: ai.device, cloud: ai.cloud, builderCloud: ai.builder,
    get policy() { return rcPolicy(); },
    quota: chromeQuotaStore(() => rcPolicy().quotas),
    fetchPage: bridge.fetchPage,
    readPage: bridge.readPage,
    renders: bridge.renders,
    ...(ctx === 'panel' && { sites: panelSites(bridge.sites.check) }),
    // Signed in the extension's way: the emulator's local Google account, else chrome.identity [VERIFY in S5].
    ...(ctx === 'panel' && fb && { store: createHybridStore(fb, { signIn: (f, email, displayName) => signInWithGoogle(f, { email, displayName }) }) }),
    loadDoc: renderDoc,
    nano: nanoControls(ai.device),
    cloudStatus: async () => (await ai.cloud.available() ? { ok: true } : { ok: false, ...(ai.cloud.reason && { reason: ai.cloud.reason }) }),
    // Chrome shows the extension's notifications without asking the page; a click opens the product page, or Once.
    notifications: {
      permission: () => 'granted',
      request: async () => 'granted',
      show: (title: string, body: string, url?: string) => notifySw({ title, body, ...(url && { url }) }),
    },
    // Panel: every cloud send shows exactly what goes first, also for pages fetched without the person's session.
    ...(o.confirmCloud && { confirmCloud: o.confirmCloud, askBeforeCloud: true }),
    ...(dev && {
      demo: {
        get: () => demoJson(),
        set: (patch: Parameters<NonNullable<AppDeps['demo']>['set']>[0]) => demoJson({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
      },
      snapshot: snapshotSender(true, (p, i) => http(`${LOCAL_ONCE_PAGE.origin}${String(p)}`, i)),
      // The web page's dev log (.build/hybrid-runs.json), with where the run happened.
      log: (entry: unknown) => {
        void http(`${LOCAL_ONCE_PAGE.origin}/__hybrid-log`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ at: new Date().toISOString(), ...(entry as object), source }),
        }).catch(() => {});
      },
    }),
  };
}
