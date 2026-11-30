// Inbox processing (B9, PLAN §10): what each inbox decision does.
// - approval: approve or reject → RESUME (the paused run continues in its tab, or stops and closes it).
// - heal: approve → heal the binding in the foreground; reject → dismissed (on-device AI re-locates each run).
// - sign_in: approve → open the site so the person can sign in; retry → run the recipe again.
// - queued_step / pending_ai: retry → run the recipe again (offline steps only once the network is back).
import { err, ok, onceError, type Json, type Result } from '@once/spec';
import { listInbox, setInboxStatus, type InboxItem } from '../shared/inbox';
import { local } from '../shared/storage';
import type { HealResult } from './deps';

export type InboxDecision = 'approve' | 'reject' | 'retry' | 'dismiss';

export interface InboxDeps {
  runs: {
    start(recipeId: string, opts: { mode: 'foreground'; inputs?: Record<string, Json>; triggerUrl?: string }): Promise<Result<{ runId: string }>>;
    resume(runId: string, decision: 'approve' | 'reject'): Promise<Result<{ runId: string }>>;
  };
  heal(recipeId: string, bindingId: string): Promise<HealResult>;
  openTab(url: string): Promise<void>;
  online(): boolean;
}

const field = (data: Json | undefined, k: string): string | undefined => {
  const v = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, Json>)[k] : undefined;
  return typeof v === 'string' ? v : undefined;
};

/** The page to sign in on: the item's url, else the recipe's first declared site (without the wildcard). */
export async function signInUrl(item: InboxItem): Promise<string | undefined> {
  if (item.url) return item.url;
  const site = (await local.get('installed'))?.[item.recipeId]?.recipe.sites?.[0]?.replace(/\*.*$/, '');
  return site && /^https?:\/\//.test(site) ? site : undefined;
}

const done = async (item: InboxItem, message: string): Promise<Result<string>> => {
  await setInboxStatus(item.id, 'done');
  return ok(message);
};

async function rerun(item: InboxItem, deps: InboxDeps): Promise<Result<string>> {
  const d = item.data && typeof item.data === 'object' && !Array.isArray(item.data) ? item.data.inputs : undefined;
  const inputs = d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, Json>) : undefined;
  const triggerUrl = field(item.data, 'triggerUrl');
  const r = await deps.runs.start(item.recipeId, { mode: 'foreground', ...(inputs ? { inputs } : {}), ...(triggerUrl ? { triggerUrl } : {}) });
  if (!r.ok) return r;
  if (item.runId) await local.update('queue', (q = []) => q.filter((x) => x.runId !== item.runId));
  return done(item, `started run ${r.value.runId}`);
}

/** Applies one decision to one open item. Returns what happened, in plain words. */
export async function actOnInbox(item: InboxItem, decision: InboxDecision, deps: InboxDeps): Promise<Result<string>> {
  if (item.status !== 'open') return err(onceError('STEP_FAILED', 'this item was already handled'));
  if (decision === 'dismiss') {
    await setInboxStatus(item.id, 'dismissed');
    return ok('dismissed');
  }
  switch (item.kind) {
    case 'approval': {
      const runId = field(item.data, 'runId') ?? item.runId;
      if (!runId || decision === 'retry') return err(onceError('STEP_FAILED', 'approve or reject this request'));
      const r = await deps.runs.resume(runId, decision);
      if (!r.ok && r.error.code !== 'APPROVAL_EXPIRED') return r;
      return done(item, r.ok ? (decision === 'approve' ? 'approved; the run continues' : 'rejected; the run stopped') : r.error.message);
    }
    case 'heal': {
      if (decision === 'reject') { await setInboxStatus(item.id, 'dismissed'); return ok('kept as is'); }
      const bindingId = field(item.data, 'bindingId');
      if (!bindingId) return err(onceError('STEP_FAILED', 'this heal request has no binding'));
      const h = await deps.heal(field(item.data, 'recipeId') ?? item.recipeId, bindingId);
      return h.ok ? done(item, h.message) : err(onceError('STEP_FAILED', h.message));
    }
    case 'sign_in': {
      if (decision === 'retry') return rerun(item, deps);
      if (decision === 'reject') { await setInboxStatus(item.id, 'dismissed'); return ok('dismissed'); }
      const url = await signInUrl(item);
      if (!url) return err(onceError('STEP_FAILED', 'no site to open for sign-in'));
      await deps.openTab(url);
      return ok('sign in on the page, then choose Retry');      // the item stays open for Retry
    }
    case 'queued_step':
    case 'pending_ai':
      if (decision === 'reject') { await setInboxStatus(item.id, 'dismissed'); return ok('dismissed'); }
      if (!deps.online()) return err(onceError('OFFLINE_QUEUED', 'still offline; it will be retried when the network is back'));
      return rerun(item, deps);
    case 'info':
      return done(item, 'done');
  }
}

/** Back online: re-runs recipes whose steps waited for the network (not those waiting for consent). */
export async function retryOffline(deps: InboxDeps): Promise<string[]> {
  if (!deps.online()) return [];
  const queue = (await local.get('queue')) ?? [];
  const offline = new Set(queue.filter((q) => q.reason.startsWith('offline')).map((q) => q.runId));
  const started: string[] = [];
  const seen = new Set<string>();
  for (const item of await listInbox({ status: 'open', kind: 'queued_step' })) {
    if (!item.runId || !offline.has(item.runId) || seen.has(item.recipeId)) continue;
    seen.add(item.recipeId);
    const r = await rerun(item, deps);
    if (r.ok) started.push(item.recipeId);
  }
  return started;
}
