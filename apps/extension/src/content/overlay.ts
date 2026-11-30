// Our own UI inside web pages (highlight box, recorder banner). Each lives in a shadow root on a
// custom element, so page CSS can't reach it (`all: initial`) and outline/query skip it.

export const OVERLAY_TAG = 'once-overlay';

export interface Overlay { host: HTMLElement; root: ShadowRoot; remove(): void }

/** Creates (or reuses) the overlay host named `name` at the end of <html>. */
export function overlay(doc: Document, name: string, css: string): Overlay {
  let host = doc.querySelector<HTMLElement>(`${OVERLAY_TAG}[data-name="${name}"]`);
  if (!host?.shadowRoot) {
    host?.remove();
    host = doc.createElement(OVERLAY_TAG);
    host.setAttribute('data-name', name);
    host.attachShadow({ mode: 'open' });
    doc.documentElement.appendChild(host);
  }
  const root = host.shadowRoot!;
  root.innerHTML = `<style>:host{all:initial;position:fixed;inset:0 auto auto 0;z-index:2147483647;pointer-events:none}${css}</style>`;
  const h = host;
  return { host: h, root, remove: () => h.remove() };
}

/** True when the event came from inside one of our overlays. */
export function fromOverlay(e: Event): boolean {
  return e.composedPath().some((n) => n instanceof Element && n.localName === OVERLAY_TAG);
}

/** True when `el` is (inside) one of our overlay hosts. */
export function inOverlay(el: Element): boolean {
  return !!el.closest(OVERLAY_TAG);
}
