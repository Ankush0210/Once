import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Result } from '@once/spec';
import type { StoreError } from '@once/store-client';
import type { StoreApi, WebUser } from './api';
import type { WebEnv } from './env';
import type { ExternalRuntime } from './extension';
import type { ForegroundRunner } from './studio/foreground';

export interface AppDeps {
  api: StoreApi;
  env: WebEnv;
  /** Studio fallback runs (studio/runner.ts webRunner in main.tsx). Optional so page tests can leave it out. */
  runner?: ForegroundRunner;
  /** chrome.runtime of the page (tests pass a fake). */
  extension?: ExternalRuntime;
}

const Deps = createContext<AppDeps | null>(null);

export function DepsProvider({ deps, children }: { deps: AppDeps; children: ReactNode }) {
  return <Deps.Provider value={deps}>{children}</Deps.Provider>;
}

export function useDeps(): AppDeps {
  const d = useContext(Deps);
  if (!d) throw new Error('DepsProvider is missing');
  return d;
}

export function useUser(): WebUser | null {
  const { api } = useDeps();
  const [user, setUser] = useState(api.user());
  useEffect(() => {
    setUser(api.user());
    return api.onUser(setUser);
  }, [api]);
  return user;
}

export type Loaded<T> = { status: 'loading' } | { status: 'ok'; value: T } | { status: 'error'; error: StoreError };

/** Runs `load` when `key` changes; `reload()` runs it again. */
export function useLoad<T>(load: () => Promise<Result<T, StoreError>>, key: string): [Loaded<T>, () => void] {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [n, setN] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    void latest.current().then((r) => {
      if (live) setState(r.ok ? { status: 'ok', value: r.value } : { status: 'error', error: r.error });
    });
    return () => { live = false; };
  }, [key, n]);
  return [state, () => setN((x) => x + 1)];
}
