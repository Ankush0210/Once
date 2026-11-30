// The locator engine (LLD §7.1): L0 stored locator → L1 on-device pick → L2 cloud pick from the page
// outline. A failed L0 marks the binding stale; an accepted L1/L2 pick is kept in `pending` for heal.
import {
  buildPickPrompt, decideConsent, PickSchema, readPicks, type AIClient, type ConsentAnswer, type ConsentRequest,
  type ConsentStore, type QuotaStore,
} from '@once/ai';
import {
  err, ok, onceError, type Binding, type Fingerprint, type Level, type Locator, type Result, type TargetDef,
} from '@once/spec';
import type { Located, LocatorEngine, Outline, RunContext } from '../context';
import { fromDescription, roleCompatible, score, type WeakFingerprint } from './fingerprint';

/** L0 accepts the stored locator's single match at this score (LLD §7.1). */
export const L0_MIN_SCORE = 0.8;
/** An L1 pick must look this much like the target; L2 picks only need a compatible role. */
export const PICK_MIN_SCORE = 0.6;
/** How long a page may take to settle before a re-locate reads it, and the quiet time that counts as settled. */
export const SETTLE_TIMEOUT_MS = 2_000;
export const SETTLE_QUIET_MS = 300;
const PREVIEW_CHARS = 500;

/** A re-located target's new locator, proposed for heal (LLD §8.2). */
export interface PendingLocator { locator: Locator; fingerprint: Fingerprint; level: Level; at: number }
/** By binding id, then target key. */
export type PendingLocators = Record<string, Record<string, PendingLocator>>;

export interface LocatorDeps {
  device: AIClient;
  cloud: AIClient;
  consent: { store: ConsentStore; ask: (req: ConsentRequest) => Promise<ConsentAnswer> };
  quota: QuotaStore;
  online?: () => boolean;
  /** Called after a binding's staleCount changes, so the caller can save it. */
  onStale?: (b: Binding) => Promise<void>;
  /** Where accepted picks are recorded. Defaults to a fresh in-memory map (engine.pending). */
  pending?: PendingLocators;
}

/** What the engine reports besides the Located result: model calls, what left the device and why. */
export interface LocateInfo extends Located {
  calls: { L1: number; L2: number };
  leftDevice: boolean;
  sentPreview?: string;
  reason: string;
}

export interface LocatorEngineImpl extends LocatorEngine {
  resolve(targetKey: string, ctx: RunContext, tabId: number): Promise<Result<LocateInfo>>;
  readonly pending: PendingLocators;
}

/** Extra facts on a failed resolve, in `error.detail`. */
export interface LocateFailure { calls: { L1: number; L2: number }; leftDevice: boolean; sentPreview?: string; reason: string }

/** On re-locate the identity attributes are what changed, so the pick is compared on everything else. */
const withoutIds = (fp: Fingerprint): WeakFingerprint => {
  const { testId: _t, idAttr: _i, nameAttr: _n, ...rest } = fp;
  return rest;
};

export function createLocatorEngine(deps: LocatorDeps): LocatorEngineImpl {
  const pending: PendingLocators = deps.pending ?? {};
  const staleMarked = new Set<string>();      // once per run and binding

  async function markStale(ctx: RunContext, b: Binding): Promise<void> {
    const key = `${ctx.runId}\u0000${b.bindingId}`;
    if (staleMarked.has(key)) return;
    staleMarked.add(key);
    b.staleCount++;
    if (b.staleCount >= ctx.policy().healAfterFailures) b.status = 'stale';
    await deps.onStale?.(b);
  }

  async function resolve(targetKey: string, ctx: RunContext, tabId: number): Promise<Result<LocateInfo>> {
    const calls = { L1: 0, L2: 0 };
    const reasons: string[] = [];
    const sent: { preview?: string } = {};    // set once the outline leaves the device
    const trace = () => ({
      calls, leftDevice: sent.preview !== undefined, reason: reasons.join(' → '), ...(sent.preview ? { sentPreview: sent.preview } : {}),
    });
    const fail = (message: string): Result<LocateInfo> => {
      const detail: LocateFailure = trace();
      return err(onceError('TARGET_NOT_FOUND', message, { detail }));
    };
    const done = (r: Omit<LocateInfo, 'calls' | 'leftDevice' | 'reason' | 'sentPreview'>): Result<LocateInfo> => ok({ ...r, ...trace() });

    const t: TargetDef | undefined = ctx.recipe.targets?.[targetKey];
    if (!t) return fail(`unknown target "${targetKey}"`);
    const b = ctx.bindings[t.binding];
    const entry = b?.locators?.[targetKey];

    // Pages that draw their controls after the load event (most app pages) look empty or changed for a moment.
    // Before anything is judged a miss, the page gets a short wait for its DOM to go quiet. A wait that runs out
    // is fine: the page is read as it is.
    const settle = async () => {
      try {
        await ctx.tabs.waitFor(tabId, { state: 'stable', quietMs: SETTLE_QUIET_MS }, SETTLE_TIMEOUT_MS);
      } catch {
        // a failed wait never fails the resolve
      }
    };

    // L0: the stored locator, checked against the stored fingerprint. A stale binding is tried too:
    // the query is free and the fingerprint check keeps it honest.
    if (b && entry) {
      const stored = async (): Promise<Result<LocateInfo> | string> => {
        const hs = await ctx.tabs.query(tabId, entry.locator);
        if (t.many && hs.length > 0) {
          reasons.push(`stored locator matched ${hs.length}`);
          return done({ handles: hs, level: 'L0', score: 1, name: entry.fingerprint.name });
        }
        const s = hs.length === 1 ? score(hs[0]!.fingerprint, entry.fingerprint) : 0;
        if (!t.many && hs.length === 1 && s >= L0_MIN_SCORE) {
          reasons.push('stored locator matched');
          return done({ handles: hs, level: 'L0', score: s, name: hs[0]!.fingerprint.name });
        }
        return `stored locator failed (${hs.length === 1 ? `score ${s.toFixed(2)}` : `${hs.length} matches`})`;
      };
      let r = await stored();
      // A miss on a page that is still drawing must not mark the binding stale or call a model.
      if (typeof r === 'string') {
        await settle();
        r = await stored();
      }
      if (typeof r !== 'string') return r;
      reasons.push(r);
      await markStale(ctx, b);
    } else {
      reasons.push('no stored locator');
      await settle();
    }

    // An earlier pick for this target (this run or before heal) is reused without a model call.
    const prior = b ? pending[b.bindingId]?.[targetKey] : undefined;
    if (prior && !t.many) {
      const hs = await ctx.tabs.query(tabId, prior.locator);
      const s = hs.length === 1 ? score(hs[0]!.fingerprint, prior.fingerprint) : 0;
      if (s >= L0_MIN_SCORE) {
        reasons.push(`reused the earlier ${prior.level} pick`);
        return done({ handles: hs, level: prior.level, score: s, name: hs[0]!.fingerprint.name });
      }
    }

    // L1 / L2: pick from the outline.
    const policy = ctx.policy();
    let outline: Outline;
    try {
      outline = await ctx.tabs.outline(tabId, 'interactive');
    } catch (e) {
      reasons.push(`outline failed (${e instanceof Error ? e.message : String(e)})`);
      return fail(`could not read the page to find "${t.description}"`);
    }
    const item = {
      key: targetKey, description: t.description, ...(t.role ? { role: t.role } : {}),
      ...(entry ? { previous: { name: entry.fingerprint.name, role: entry.fingerprint.role, near: entry.fingerprint.near } } : {}),
    };
    const prompt = buildPickPrompt({ outline, items: [item] });
    const expected: WeakFingerprint = entry ? withoutIds(entry.fingerprint) : fromDescription(t);

    const tryLevel = async (client: AIClient): Promise<Result<LocateInfo> | null> => {
      const level = client.level;
      calls[level]++;
      const r = await client.generate(prompt, PickSchema, { signal: ctx.signal, temperature: 0 });
      if (!r.ok) { reasons.push(`${level} pick failed (${r.error.code})`); return null; }
      const picks = readPicks(r.value.json, outline, [targetKey]);
      const cid = picks.ok ? picks.value[targetKey] : 'none';
      if (!cid || cid === 'none') { reasons.push(`${level} picked none`); return null; }
      let picked: Awaited<ReturnType<RunContext['tabs']['fingerprintOf']>>;
      try {
        picked = await ctx.tabs.fingerprintOf(tabId, cid);
      } catch {
        reasons.push(`${level} pick ${cid} is gone`);
        return null;
      }
      const fp = picked.fingerprint;
      if (!roleCompatible(t.role, fp.role)) { reasons.push(`${level} pick rejected (role ${fp.role}, expected ${t.role})`); return null; }
      const s = score(fp, expected);
      if (level === 'L1' && s < PICK_MIN_SCORE) { reasons.push(`${level} pick rejected ("${fp.name}", score ${s.toFixed(2)})`); return null; }
      reasons.push(`${level} picked "${fp.name}"`);
      if (b) (pending[b.bindingId] ??= {})[targetKey] = { locator: picked.locator, fingerprint: fp, level, at: ctx.now() };
      return done({ handles: [picked.handle], level, score: s, name: fp.name });
    };

    const deviceOk = outline.estTokens <= policy.deviceTokenLimit && await deps.device.available();
    if (!deviceOk) reasons.push(outline.estTokens > policy.deviceTokenLimit ? 'page too long for on-device AI' : 'on-device AI unavailable');
    if (deviceOk) {
      const r = await tryLevel(deps.device);
      if (r) return r;
    }

    // Cloud: permission, recipe opt-out, policy, network, quota, then consent (purpose 'relocate').
    const cloudAllowed = ctx.recipe.permissions.includes('cloud.ai') && ctx.recipe.cloud?.allow !== false
      && policy.cloudEnabled && (deps.online?.() ?? ctx.host.online());
    if (!cloudAllowed) { reasons.push('cloud AI not allowed'); return fail(`could not find "${t.description}" on the page`); }
    // No consent dialog for a model that can't answer (e.g. a local demo- project without cloud AI).
    if (!await deps.cloud.available()) { reasons.push('cloud AI unavailable'); return fail(`could not find "${t.description}" on the page`); }
    if (!await deps.quota.allow('run')) { reasons.push('cloud AI limit reached'); return fail(`could not find "${t.description}" on the page`); }
    const req: ConsentRequest = {
      purpose: 'relocate', recipeId: ctx.recipe.id, stepId: targetKey,
      preview: prompt.userText.slice(0, PREVIEW_CHARS), reason: `find "${t.description}"`,
    };
    if (!await decideConsent(req, { ...deps.consent, background: ctx.mode === 'background' })) {
      reasons.push('consent declined');
      return fail(`could not find "${t.description}" on the page (cloud AI was not allowed)`);
    }
    await deps.quota.spend('run');
    sent.preview = req.preview;
    const r = await tryLevel(deps.cloud);
    return r ?? fail(`could not find "${t.description}" on the page`);
  }

  return { resolve, pending };
}
