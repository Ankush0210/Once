// Toasts for the side panel: short status lines any page can show (`toasts.show('Saved')`). Errors stay until
// dismissed; everything else goes after 5 s. At most three are on screen.
import type { Tone } from '@once/ui';

export const TOAST_MS = 5_000;
export const TOASTS_MAX = 3;

export interface ToastItem { id: number; tone: Tone; text: string; timeoutMs?: number }

export interface Toaster {
  show(text: string, opts?: { tone?: Tone; timeoutMs?: number }): number;
  dismiss(id: number): void;
  /** Stable between changes (safe for useSyncExternalStore). */
  list(): readonly ToastItem[];
  subscribe(fn: () => void): () => void;
}

export function createToaster(): Toaster {
  let items: readonly ToastItem[] = [];
  let seq = 0;
  const subs = new Set<() => void>();
  const set = (next: readonly ToastItem[]) => { items = next; subs.forEach((f) => f()); };
  return {
    show(text, opts = {}) {
      const tone = opts.tone ?? 'info';
      const timeoutMs = opts.timeoutMs ?? (tone === 'danger' ? undefined : TOAST_MS);
      const item: ToastItem = { id: ++seq, tone, text, ...(timeoutMs ? { timeoutMs } : {}) };
      set([...items, item].slice(-TOASTS_MAX));
      return item.id;
    },
    dismiss: (id) => { if (items.some((t) => t.id === id)) set(items.filter((t) => t.id !== id)); },
    list: () => items,
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
