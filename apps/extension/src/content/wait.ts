// waitFor (LLD §7.4, act.wait): visible / hidden (a handle or css), url, text, or DOM stable for 300 ms.
// Checks on every DOM change and on a short poll (for CSS and URL changes that don't mutate the DOM).
import { isVisible } from '@once/runtime/act/fingerprint';
import { err, ok, onceError, type Result } from '@once/spec';
import type { WaitCond } from '../shared/messages';
import type { Handles } from './handles';
import { inOverlay } from './overlay';

export const STABLE_MS = 300;
const POLL_MS = 50;

const isOurs = (n: Node) => n instanceof Element && inOverlay(n);
const ours = (r: MutationRecord) =>
  isOurs(r.target) || (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].length > 0 && [...r.addedNodes, ...r.removedNodes].every(isOurs));

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Substring match, or a glob when the value has `*`. */
export function urlMatches(href: string, pattern: string): boolean {
  if (!pattern.includes('*')) return href.includes(pattern);
  const re = new RegExp(pattern.split('*').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'));
  return re.test(href);
}

function shown(doc: Document, cond: WaitCond, handles: Handles): boolean {
  if (cond.handle) {
    const el = handles.get(cond.handle);
    return !!el && isVisible(el);
  }
  try {
    return [...doc.querySelectorAll(cond.css!)].some((el) => !inOverlay(el) && isVisible(el));
  } catch {
    return false;
  }
}

export function waitFor(doc: Document, cond: WaitCond, timeoutMs: number, handles: Handles): Promise<Result<void>> {
  if ((cond.state === 'visible' || cond.state === 'hidden') && !cond.handle && !cond.css) {
    return Promise.resolve(err(onceError('STEP_FAILED', `wait ${cond.state} needs an element`)));
  }
  if ((cond.state === 'url' || cond.state === 'text') && !cond.value) {
    return Promise.resolve(err(onceError('STEP_FAILED', `wait ${cond.state} needs a value`)));
  }
  const view = doc.defaultView ?? globalThis;
  const start = Date.now();
  let lastChange = start;

  const met = (): boolean => {
    switch (cond.state) {
      case 'visible': return shown(doc, cond, handles);
      case 'hidden': return !shown(doc, cond, handles);
      case 'url': return urlMatches(doc.location?.href ?? '', cond.value!);
      case 'text': return norm(doc.body?.textContent ?? '').includes(norm(cond.value!));
      case 'stable': return Date.now() - lastChange >= STABLE_MS;
    }
  };

  return new Promise((resolve) => {
    let done = false;
    const finish = (r: Result<void>) => {
      if (done) return;
      done = true;
      observer.disconnect();
      view.clearInterval(timer);
      resolve(r);
    };
    const check = () => {
      if (met()) finish(ok(undefined));
      else if (Date.now() - start >= timeoutMs) {
        finish(err(onceError('TIMEOUT', `waited ${timeoutMs} ms for ${cond.state}${cond.value ? ` "${cond.value}"` : ''}`)));
      }
    };
    const observer = new view.MutationObserver((records) => {
      if (records.every(ours)) return;                  // our highlight box isn't a page change
      lastChange = Date.now();
      if (cond.state !== 'stable') check();
    });
    observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const timer = view.setInterval(check, POLL_MS);
    if (cond.state !== 'stable') check();
  });
}
