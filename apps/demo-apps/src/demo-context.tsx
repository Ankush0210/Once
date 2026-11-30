import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LAYOUT_KEY, STATE_KEY, readLayout, readState, writeLayout, writeState, type DemoState, type Layout } from './state';

interface DemoContextValue {
  layout: Layout;
  state: DemoState;
  setLayout(layout: Layout): void;
  update(fn: (s: DemoState) => DemoState): void;
}

const DemoContext = createContext<DemoContextValue | null>(null);

// `layout`/`state` props pin the values (static snapshots); otherwise they come from localStorage.
export function DemoProvider(props: { layout?: Layout; state?: DemoState; children: ReactNode }) {
  const [layout, setLayoutState] = useState<Layout>(() => props.layout ?? readLayout());
  const [state, setState] = useState<DemoState>(() => props.state ?? readState());

  // Follow changes made in other tabs (e.g. /demo/control) so the layout switch is live.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LAYOUT_KEY || e.key === null) setLayoutState(readLayout());
      if (e.key === STATE_KEY || e.key === null) setState(readState());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setLayout = useCallback((l: Layout) => {
    writeLayout(l);
    setLayoutState(l);
  }, []);

  const update = useCallback((fn: (s: DemoState) => DemoState) => {
    setState((prev) => {
      const next = fn(prev);
      writeState(next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ layout, state, setLayout, update }), [layout, state, setLayout, update]);
  return <DemoContext.Provider value={value}>{props.children}</DemoContext.Provider>;
}

export function useDemo(): DemoContextValue {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error('useDemo must be used inside DemoProvider');
  return ctx;
}

export const BASE = '/demo';
