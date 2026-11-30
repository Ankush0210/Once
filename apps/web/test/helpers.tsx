import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createRequire } from 'node:module';
import { MemoryRouter } from 'react-router-dom';
import { afterEach } from 'vitest';
import type { AppDeps } from '../src/context';
import { AppRoutes, ROUTER_FUTURE } from '../src/routes';
import { fakeApi, type FakeApi } from './fake-api';

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

export interface Mounted { el: HTMLElement; api: FakeApi }

export async function mount(path: string, deps: Partial<AppDeps> & { api?: FakeApi } = {}): Promise<Mounted> {
  const api = deps.api ?? fakeApi();
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  const full: AppDeps = { env: { extensionUrl: '/get-extension', allowLocalhost: true, dev: true }, ...deps, api };
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE}>
        <AppRoutes deps={full} />
      </MemoryRouter>,
    );
  });
  await settle();
  return { el, api };
}

/** Lets pending promises and effects finish. */
export async function settle(times = 3) {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

export const text = (el: Element) => el.textContent ?? '';

export function byRole(role: string, name: string | RegExp, scope: ParentNode = document): HTMLElement {
  const sel: Record<string, string> = {
    button: 'button', link: 'a[href]', heading: 'h1,h2,h3,h4', textbox: 'input:not([type]),input[type=text],input[type=search],input[type=email],textarea',
    combobox: 'select', checkbox: 'input[type=checkbox]',
  };
  const all = [...scope.querySelectorAll<HTMLElement>(sel[role] ?? role)];
  const label = (e: HTMLElement) =>
    e.getAttribute('aria-label') ?? (e.id ? document.querySelector(`label[for="${e.id}"]`)?.textContent : null) ?? e.closest('label')?.textContent ?? e.textContent ?? '';
  const hit = all.find((e) => (typeof name === 'string' ? label(e).trim() === name : name.test(label(e))));
  if (!hit) throw new Error(`No ${role} named ${String(name)}. Have: ${all.map(label).join(' | ')}`);
  return hit;
}

export async function click(e: HTMLElement) {
  await act(async () => { e.click(); });
  await settle();
}

/** Sets an input's value the way React sees it. */
export async function type(e: HTMLElement, value: string) {
  const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(e, value);
    e.dispatchEvent(new Event(e instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
}

const req = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'));
const axe = req('axe-core') as {
  run: (ctx: Element, opts: object) => Promise<{ violations: { id: string; impact: string; nodes: { html: string }[] }[] }>;
};

/** axe in happy-dom; color-contrast needs real layout (the UI kit's token test covers contrast). */
export async function seriousIssues(): Promise<string[]> {
  const r = await axe.run(document.body, { resultTypes: ['violations'], rules: { 'color-contrast': { enabled: false } } });
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`);
}
