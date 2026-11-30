// How the Once page reads a product page. Pages on this site (the demo pages) are fetched directly. Any other site is
// read by the Once extension in the person's own Chrome (READ_PAGE, apps/extension/src/sw/read-page.ts), and only after
// the person allowed that one product page in the extension's own window (ASK_SITE, then HAS_SITE is polled). A page
// whose own scripts fill in the price is read with `render` (apps/extension/src/sw/render-page.ts).
import { pageRuntime, type ExternalRuntime } from '../extension';

export const INSTALL_HELP =
  'Install the Once extension to read other sites: run pnpm build:ext, choose "Load unpacked" in chrome://extensions and pick apps/extension/dist, then set VITE_EXTENSION_ID to its id (the dev build, pnpm --filter @once/extension exec vite build --mode development, has a fixed id this page already knows)';

export type SiteCheck = { kind: 'ok' } | { kind: 'needs'; url: string; host: string } | { kind: 'no-extension'; message: string };

export interface SiteAccess {
  /** Whether the page at `url` can be read now; `needs` names the page and site the person must allow. */
  check(url: string): Promise<SiteCheck>;
  /** Opens the extension's "Allow Once to read this page on <host>?" window; true once the person allowed it. */
  ask(url: string, signal?: AbortSignal): Promise<boolean>;
  /** Where the person answers: the extension's small window (the web page, the default) or Chrome's own prompt (its side panel). */
  prompt?: 'window' | 'chrome';
}

/** "in the Once window" or "in Chrome's prompt", for copy about a site OK. */
export const askWhere = (sites?: SiteAccess): string => (sites?.prompt === 'chrome' ? "in Chrome's prompt" : 'in the Once window');

export interface BridgeOptions {
  extensionId: string | undefined;
  pageOrigin: string;
  fetchSame(url: string): Promise<string>;
  runtime?: () => ExternalRuntime | undefined;
  /** A little over the extension's own 15 s read timeout. */
  readTimeoutMs?: number;
  /** One tab read takes at most 30 s in the extension; this page sends them one at a time, so this covers only one. */
  renderTimeoutMs?: number;
  pollMs?: number;
  askTimeoutMs?: number;
}

const EXTENSION_ID = /^[a-p]{32}$/;
/** Id of the dev extension build (fixed by the public key in apps/extension/dev-key.ts; a test keeps them equal). */
export const DEV_EXTENSION_ID = 'lkpgfpjgdnmpkilgjebhdbkdmghladpg';

/** VITE_EXTENSION_ID when set; on the dev server `?ext=<id>` or else the dev build's fixed id. */
export function extensionIdFrom(envId: string | undefined, dev: boolean, search: string): string | undefined {
  if (envId) return EXTENSION_ID.test(envId) ? envId : undefined;
  if (!dev) return undefined;
  const q = new URLSearchParams(search).get('ext');
  return q && EXTENSION_ID.test(q) ? q : DEV_EXTENSION_ID;
}

const hostOf = (pattern: string) => pattern.replace(/^[a-z]+:\/\//, '').replace(/\/\*$/, '');
const sentence = (s: string) => s.replace(/\.\s*$/, '');

export function createSiteBridge(o: BridgeOptions) {
  const runtime = o.runtime ?? pageRuntime;
  const readTimeoutMs = o.readTimeoutMs ?? 20_000;

  function send(msg: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
    const rt = runtime();
    // Three different fixes, so three different messages.
    if (!o.extensionId) return Promise.reject(new Error(`this page does not know the Once extension's id yet: copy the id from chrome://extensions and open this page once as ${o.pageOrigin}/hybrid.html?ext=<id>#/app (${INSTALL_HELP})`));
    if (!rt) return Promise.reject(new Error('Chrome is not letting this page talk to the Once extension: check the extension is loaded and turned on in chrome://extensions, then reload this page'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the Once extension did not answer in time')), timeoutMs);
      try {
        rt.sendMessage(o.extensionId!, msg, (res) => {
          clearTimeout(timer);
          if (rt.lastError) return reject(new Error(`the Once extension with id ${o.extensionId} did not answer (${rt.lastError.message ?? 'no reply'}): check that id matches the one in chrome://extensions and that the extension is turned on, then reload this page`));
          if (!res || typeof res !== 'object') return reject(new Error(INSTALL_HELP));
          resolve(res as Record<string, unknown>);
        });
      } catch {
        clearTimeout(timer);
        reject(new Error(INSTALL_HELP));
      }
    });
  }

  const parse = (url: string): URL => {
    try { return new URL(url); } catch { throw new Error('that is not a web address'); }
  };
  const isSame = (u: URL) => u.origin === o.pageOrigin;

  // Tab reads go to the extension one at a time (it runs them one at a time too), so each one's timeout starts when
  // its turn does: several automations due together no longer time out waiting behind each other.
  let tabReads: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
    const p = tabReads.then(f);
    tabReads = p.catch(() => {});
    return p;
  };

  /**
   * `render`: the extension reads the page after its own scripts ran, in a tab of the person's Chrome. Pages on this
   * site are static, so they are always fetched as they are.
   */
  async function readPage(url: string, opts: { render?: boolean } = {}): Promise<{ html: string; finalUrl: string; rendered?: boolean }> {
    const u = parse(url);
    if (isSame(u)) return { html: await o.fetchSame(url), finalUrl: url };
    const r = opts.render
      ? await inTurn(() => send({ t: 'READ_PAGE', url: u.href, render: true }, o.renderTimeoutMs ?? 60_000))
      : await send({ t: 'READ_PAGE', url: u.href }, readTimeoutMs);
    if (r.ok === false) {
      if (r.error === 'needs-permission' && typeof r.origin === 'string') throw new Error(`Once needs your OK to read ${hostOf(r.origin)}`);
      throw new Error(typeof r.message === 'string' ? sentence(r.message.slice(0, 300)) : 'the Once extension could not read it');
    }
    if (r.ok !== true || typeof r.html !== 'string' || typeof r.status !== 'number') throw new Error('the Once extension gave an unexpected answer');
    if (r.status < 200 || r.status > 299) throw new Error(`the server answered ${r.status}`);
    return { html: r.html, finalUrl: typeof r.finalUrl === 'string' ? r.finalUrl : u.href, ...(r.rendered === true && { rendered: true }) };
  }

  const renders = (url: string): boolean => {
    try { return !isSame(new URL(url)); } catch { return false; }
  };

  const granted = async (url: string): Promise<boolean> => {
    const r = await send({ t: 'HAS_SITE', url }, 3000);
    return r.ok === true && r.granted === true;
  };

  const sites: SiteAccess = {
    async check(url) {
      let u: URL;
      try { u = new URL(url); } catch { return { kind: 'ok' }; } // fetchPage says why
      if (isSame(u)) return { kind: 'ok' };
      let r: Record<string, unknown>;
      try { r = await send({ t: 'HAS_SITE', url: u.href }, 3000); } catch (e) {
        return { kind: 'no-extension', message: e instanceof Error ? e.message : INSTALL_HELP };
      }
      // A page the extension won't ask for (not https): the read itself says why.
      if (r.ok !== true || r.granted === true) return { kind: 'ok' };
      return { kind: 'needs', url: u.href, host: u.host };
    },
    async ask(url, signal) {
      try {
        // A window still open from an earlier ask (opened: false) may still be answered, so poll either way.
        const first = await send({ t: 'ASK_SITE', url }, 3000);
        if (first.ok !== true) return false;
        if (first.granted === true) return true;
        const until = Date.now() + (o.askTimeoutMs ?? 120_000);
        while (!signal?.aborted && Date.now() < until) {
          await new Promise((r) => setTimeout(r, o.pollMs ?? 1000));
          if (signal?.aborted) return false;
          if (await granted(url)) return true;
        }
        return false;
      } catch {
        return false;
      }
    },
  };

  return { readPage, renders, fetchPage: async (url: string) => (await readPage(url)).html, sites };
}
