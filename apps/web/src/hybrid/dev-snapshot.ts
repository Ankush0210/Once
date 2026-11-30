// Dev server only: sends a copy of a page where Once found no price to /__page-snapshot (apps/web/page-snapshot-plugin.ts).
// main.tsx wires it behind import.meta.env.DEV, so production builds never send one.
import type { PageSnapshot } from './configure-price';

/** Under the endpoint's 3 MB body limit once JSON-escaped. */
export const MAX_SNAPSHOT_CHARS = 2_000_000;

export function snapshotSender(dev: boolean, post: typeof fetch = (...a) => fetch(...a)): ((s: PageSnapshot) => void) | undefined {
  if (!dev) return undefined;
  return (s) => {
    const body = JSON.stringify({ url: s.url, mode: s.mode, reason: s.reason.slice(0, 2000), html: s.html.slice(0, MAX_SNAPSHOT_CHARS) });
    void post('/__page-snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
  };
}
