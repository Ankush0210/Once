// Fixtures for the studio-a tests (D6–D9): the whole side panel app with fake Studio services, so pages run
// inside the real shell (routes, Studio gate, the single dialog layer and toasts).
import type { AppServices } from '../src/sidepanel/state/services';
import type { StudioServices } from '../src/sidepanel/state/studio-test-services';
import { fakeAppServices, renderApp } from './shell-fixtures';
import { fakeServices, flush, type Mounted } from './studio-b-fixtures';

export function studioApp(over: Partial<AppServices> = {}, studio: StudioServices = fakeServices()) {
  return fakeAppServices({ studio, ...over });
}

export async function renderStudio(path: string, app: AppServices = studioApp()): Promise<Mounted> {
  const v = await renderApp(path, app);
  await flush(10);
  return v;
}

/** Waits real time (autosave debounce), letting React settle. */
export async function settle(ms = 450): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
  await flush(10);
}

export const heading = (el: ParentNode, level = 'main h1') => el.querySelector(level)?.textContent ?? '';
