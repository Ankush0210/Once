// Highlight overlay (LLD §7.4, §11.9): a box around the element with a label, in a shadow root so the
// page's CSS can't restyle it. It ignores the mouse, follows scrolling, and `null` removes it.
import { overlay, type Overlay } from './overlay';

const CSS = `
.box{position:fixed;box-sizing:border-box;border:2px solid #7c3aed;border-radius:4px;background:rgba(124,58,237,.12);
  transition:all .12s ease-out}
.label{position:absolute;left:-2px;bottom:100%;margin-bottom:2px;max-width:320px;overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap;padding:2px 6px;border-radius:4px;background:#7c3aed;color:#fff;font:600 12px/1.4 system-ui,sans-serif}
.label.below{bottom:auto;top:100%;margin:2px 0 0}`;

const state = new WeakMap<Document, { ui: Overlay; el: Element; stop: () => void }>();

function place(box: HTMLElement, label: HTMLElement, el: Element): void {
  const r = el.getBoundingClientRect();
  Object.assign(box.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
  label.classList.toggle('below', r.top < 24);
}

export function highlight(doc: Document, el: Element | null, label?: string): void {
  const prev = state.get(doc);
  prev?.stop();
  if (!el) { prev?.ui.remove(); state.delete(doc); return; }

  const ui = overlay(doc, 'highlight', CSS);
  const box = doc.createElement('div');
  box.className = 'box';
  const tag = doc.createElement('div');
  tag.className = 'label';
  tag.textContent = label ?? '';                    // text only: a label never becomes markup
  if (label) box.appendChild(tag);
  ui.root.appendChild(box);
  (el as HTMLElement).scrollIntoView?.({ block: 'center', inline: 'nearest' });
  place(box, tag, el);

  const view = doc.defaultView;
  const follow = () => place(box, tag, el);
  view?.addEventListener('scroll', follow, true);
  view?.addEventListener('resize', follow);
  const stop = () => { view?.removeEventListener('scroll', follow, true); view?.removeEventListener('resize', follow); };
  state.set(doc, { ui, el, stop });
}

/** The highlighted element and its label (tests and debugging). */
export function highlighted(doc: Document): { el: Element; label: string } | null {
  const s = state.get(doc);
  return s && s.ui.host.isConnected ? { el: s.el, label: s.ui.root.querySelector('.label')?.textContent ?? '' } : null;
}
