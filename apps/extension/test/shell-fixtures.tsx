// Fixtures for side panel page tests: fake AppServices (store, runs, dialogs, toasts) and a router-mounted app.
// Page tests for E2–E11 can reuse these: `renderApp('/store/l/x', fakeAppServices({ store: fakeStore({...}) }))`.
import { MemoryRouter } from 'react-router-dom';
import { err, ok } from '@once/spec';
import { storeError } from '@once/store-client';
import { App } from '../src/sidepanel/App';
import { createDialogHost } from '../src/sidepanel/state/dialogs';
import { STORE_FN_NAMES, type AppServices, type RunOpts, type StoreApi } from '../src/sidepanel/state/services';
import { createToaster } from '../src/sidepanel/state/toasts';
import { flush, mount, type Mounted } from './studio-b-fixtures';

/** A StoreApi where every function not given returns UNAVAILABLE (as a Result, like the real one). */
export function fakeStore(over: Partial<StoreApi> = {}): StoreApi {
  const base = Object.fromEntries(STORE_FN_NAMES.map((k) => [k, async () => err(storeError('UNAVAILABLE', `fake store: ${k} not scripted`))]));
  return { ...base, fb: {} as StoreApi['fb'], local: true, ...over } as StoreApi;
}

export interface FakeRuns { started: { recipeId: string; opts: RunOpts }[]; resumed: { runId: string; decision: string }[] }

export function fakeAppServices(over: Partial<AppServices> = {}): AppServices & { runLog: FakeRuns } {
  const runLog: FakeRuns = { started: [], resumed: [] };
  return {
    store: null, storeReason: 'fake: no store',
    runs: {
      start: async (recipeId, opts) => { runLog.started.push({ recipeId, opts }); return ok({ runId: `r${runLog.started.length}` }); },
      resume: async (runId, decision) => { runLog.resumed.push({ runId, decision }); return ok({ runId }); },
    },
    builder: null, builderReason: 'fake: no builder',
    configurer: null, configurerReason: 'fake: no configurer',
    studio: null, studioReason: 'fake: no studio',
    dialogs: createDialogHost(),
    toasts: createToaster(),
    devPages: true,
    runLog,
    ...over,
  };
}

export async function renderApp(path: string, services: AppServices = fakeAppServices()): Promise<Mounted> {
  const view = await mount(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <App services={services} />
    </MemoryRouter>,
  );
  await flush(5);
  return view;
}
