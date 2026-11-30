// Messages from the web store (LLD §15, `externally_connectable` [VERIFY]), only from the store's own origins:
// PING (is the extension installed?), OPEN_INSTALL (open the side panel's install screen for a recipe), for the
// hybrid page's price checks READ_PAGE / HAS_SITE / ASK_SITE (sw/read-page.ts), and for its "Move to the Once
// extension" IMPORT_INSTALLS / HAS_INSTALLS (the side panel asks the person, src/once/ImportConfirm.tsx). PING and
// OPEN_INSTALL replies match apps/web/src/extension.ts: { ok: true, version? } or { ok: false, error }; the others match
// apps/web/src/hybrid/site-bridge.ts and apps/web/src/hybrid/platform/move-bridge.ts.
import { z } from 'zod';
import { RecipeIdSchema } from '@once/spec';
import { ALLOW_LOCALHOST, firebaseConfig } from '../shared/env';
import { HyIdSchema } from '../shared/messages';
import { MAX_URL_LENGTH } from '../shared/site-access';
import { local, session } from '../shared/storage';
import { IMPORT_GRACE_MS, IMPORT_MAX_CHARS, IMPORT_MAX_INSTALLS, IMPORT_TTL_MS, ImportListSchema } from '../once/import-schema';
import { parseRows } from '../once/merge';
import { routeToOnce } from '../shared/once-route';
import { LOCAL_ONCE_PAGE, LOCAL_STORE_ORIGINS, storeOriginsFor } from '../shared/store-origins';
import { askSite, hasSite, readPage, type ReadReply, type SiteReply } from './read-page';
import { renderPage } from './render-page';

/** The store's hosting origins for a real project, plus the local web store in dev and test builds. */
export function storeOrigins(projectId = firebaseConfig.projectId, local = ALLOW_LOCALHOST): string[] {
  return storeOriginsFor(projectId, local);
}

const Address = z.string().max(MAX_URL_LENGTH);
const ExternalSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('PING') }).strict(),
  z.object({ t: z.literal('OPEN_INSTALL'), recipeId: RecipeIdSchema }).strict(),
  // Read one product page through the person's browser, a page they allowed (sw/read-page.ts).
  // render: read it after its own scripts ran, in a tab of the person's Chrome (sw/render-page.ts).
  z.object({ t: z.literal('READ_PAGE'), url: Address, render: z.literal(true).optional() }).strict(),
  z.object({ t: z.literal('HAS_SITE'), url: Address }).strict(),
  z.object({ t: z.literal('ASK_SITE'), url: Address }).strict(),
  // Each install is checked strictly below (ImportListSchema), so a bad one gets a plain answer.
  z.object({ t: z.literal('IMPORT_INSTALLS'), installs: z.array(z.unknown()).max(IMPORT_MAX_INSTALLS) }).strict(),
  z.object({ t: z.literal('HAS_INSTALLS'), ids: z.array(HyIdSchema).max(100) }).strict(),
]);

// In dev and test builds any local server can sit on a store port, so page reads are taken only from the Once page
// itself on the Vite dev server (LOCAL_ONCE_PAGE).
function mayRead(origin: string, sender: chrome.runtime.MessageSender): boolean {
  if (!LOCAL_STORE_ORIGINS.includes(origin)) return true;
  if (origin !== LOCAL_ONCE_PAGE.origin || !sender.url) return false;
  try { return new URL(sender.url).pathname === LOCAL_ONCE_PAGE.path; } catch { return false; }
}

type Reply = { ok: true; version?: string } | { ok: false; error: string } | ReadReply | SiteReply | { ok: true; have: string[]; waiting: boolean };

/** Opens the side panel in the sender's window. Call it first, before any await, so the click's user gesture still counts. */
function openPanel(sender: chrome.runtime.MessageSender): Promise<void> {
  const windowId = sender.tab?.windowId;
  try {
    return windowId === undefined ? Promise.reject(new Error('no window')) : chrome.sidePanel.open({ windowId });
  } catch (e) {
    return Promise.reject(e);
  }
}

/**
 * Opens the side panel on the install screen for one recipe. The panel's default path stays as it is: the panel opens
 * at its usual page and navigates once to the route left in session storage (sidepanel/state/panel-route.ts). Without
 * a panel (no window, or Chrome refused) the install screen opens in a tab instead.
 */
async function openInstall(recipeId: string, sender: chrome.runtime.MessageSender): Promise<Reply> {
  const path = `/install/${recipeId}`;
  // [VERIFY onMessageExternal carries the click's gesture]
  const opened = openPanel(sender);
  try {
    await opened;
    await session.set('panelRoute', { path, at: Date.now() });
  } catch {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`sidepanel.html#${path}`), active: true });
  }
  return { ok: true };
}

const fresh = (v: { state: string; at: number } | undefined, now: number, grace = 0) => v?.state === 'waiting' && now - v.at < IMPORT_TTL_MS + grace;

/** Keeps the page's installs for the person to confirm in the side panel (one question at a time); nothing is saved yet. */
async function importInstalls(raw: unknown, origin: string, sender: chrome.runtime.MessageSender): Promise<Reply> {
  const opened = openPanel(sender);
  opened.catch(() => {});
  if (JSON.stringify(raw).length > IMPORT_MAX_CHARS) return { ok: false, error: 'Those automations are too large to move.' };
  const p = ImportListSchema.safeParse((raw as { installs: unknown }).installs);
  if (!p.success) return { ok: false, error: 'Once could not read those automations.' };
  const now = Date.now();
  if (fresh(await session.get('hyImport'), now)) return { ok: false, error: 'Once is already asking about other automations. Answer that first.' };
  await session.set('hyImport', { id: crypto.randomUUID(), origin, installs: p.data, at: now, state: 'waiting' });
  // The question is in the Once app (once.html): a panel left on sidepanel.html goes back there to show it.
  await routeToOnce('/app/mine', now);
  try { await opened; } catch { await chrome.tabs.create({ url: chrome.runtime.getURL('once.html#/app/mine'), active: true }); }
  return { ok: true };
}

async function hasInstalls(ids: string[]): Promise<Reply> {
  const stored = new Set(parseRows(await local.get('once.installs.v1')).map((r) => r.id));
  return { ok: true, have: ids.filter((id) => stored.has(id)), waiting: fresh(await session.get('hyImport'), Date.now(), IMPORT_GRACE_MS) };
}

export async function handleExternal(
  raw: unknown, sender: chrome.runtime.MessageSender, origins = storeOrigins(), local = ALLOW_LOCALHOST,
): Promise<Reply> {
  const origin = sender.origin ?? (sender.url ? new URL(sender.url).origin : '');
  if (!origins.includes(origin)) return { ok: false, error: 'This site may not talk to Once.' };
  const m = ExternalSchema.safeParse(raw);
  if (!m.success) return { ok: false, error: 'Unknown request.' };
  if (m.data.t === 'PING') return { ok: true, version: chrome.runtime.getManifest().version };
  if (m.data.t === 'OPEN_INSTALL') return openInstall(m.data.recipeId, sender);
  if (!mayRead(origin, sender)) return { ok: false, error: 'Only the Once page may ask Once to read pages.' };
  if (m.data.t === 'IMPORT_INSTALLS') return importInstalls(raw, origin, sender);
  if (m.data.t === 'HAS_INSTALLS') return hasInstalls(m.data.ids);
  if (m.data.t === 'READ_PAGE') return m.data.render ? renderPage(m.data.url, local) : readPage(m.data.url, local);
  if (m.data.t === 'HAS_SITE') return hasSite(m.data.url, local);
  return askSite(m.data.url, local);
}

export function initExternal(): void {
  chrome.runtime.onMessageExternal?.addListener((raw, sender, respond) => {
    void handleExternal(raw, sender).then(respond, () => respond({ ok: false, error: 'Once could not handle the request.' }));
    return true;
  });
}
