// The Once app's background runner in the offscreen document (it has the DOM the page reader needs). HY_RUN is
// answered at once and runs in turn, one install at a time. At start it checks whether Gemini Nano answers here
// [VERIFY: the Prompt API in offscreen documents]; the service worker sends Nano work to an open panel when it does not.
import { ok } from '@once/spec';
import { setHybridKV } from '@hybrid/platform/kv';
import type { FirebaseHandle } from '../shared/firebase';
import type { Handlers } from '../shared/messages';
import { session } from '../shared/storage';
import { runUnattended } from './background';
import { extensionDeps, notifySw } from './deps';
import { chromeKV, type ChromeKV } from './kv';
import { locks } from './schedules';

export function onceOffscreenHandlers(started: Promise<FirebaseHandle>, kv: ChromeKV = chromeKV()): Handlers {
  setHybridKV(kv);
  const ready = (async () => {
    await kv.load();
    const deps = extensionDeps('offscreen', (await started).fb);
    const s = await deps.nano.status();
    await session.set('hyOffscreenNano', { ok: s.state === 'available', ...(s.reason && { reason: s.reason }), at: Date.now() });
    return deps;
  })();
  let turn: Promise<unknown> = Promise.resolve();
  return {
    HY_RUN(m) {
      turn = turn
        .then(async () => runUnattended(m.id, { ctx: 'offscreen', deps: { ...await ready, notify: notifySw }, kv, ...locks('offscreen') }))
        .catch((e: unknown) => console.warn(`[once] background run of ${m.id} failed`, e));
      return ok({ accepted: true });
    },
  };
}
