import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem { id: string; label: string; content: ReactNode }

export interface TabsProps {
  /** Accessible name of the tab list. */
  label: string;
  tabs: TabItem[];
  /** Controlled selection; leave out to let Tabs keep its own. */
  value?: string;
  initial?: string;
  onChange?: (id: string) => void;
}

/** WAI-ARIA tabs: roving tabindex, arrows wrap, Home/End, selection follows focus. */
export function Tabs({ label, tabs, value, initial, onChange }: TabsProps) {
  const [own, setOwn] = useState(initial ?? tabs[0]?.id);
  const selected = value ?? own;
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const current = tabs.find((t) => t.id === selected) ?? tabs[0];

  const select = (id: string, focus = false) => {
    setOwn(id);
    onChange?.(id);
    if (focus) refs.current[id]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const n = tabs.length;
    const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(tabs[to]!.id, true);
  };

  return (
    <div className="once-tabs">
      <div role="tablist" aria-label={label} className="once-tabs__list">
        {tabs.map((t, i) => {
          const on = t.id === current?.id;
          return (
            <button
              key={t.id} ref={(el) => { refs.current[t.id] = el; }} type="button" role="tab" className="once-tabs__tab"
              id={`${base}-tab-${t.id}`} aria-controls={`${base}-panel-${t.id}`} aria-selected={on} tabIndex={on ? 0 : -1}
              onClick={() => select(t.id)} onKeyDown={(e) => onKeyDown(e, i)}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {current && (
        <div role="tabpanel" id={`${base}-panel-${current.id}`} aria-labelledby={`${base}-tab-${current.id}`} tabIndex={0} className="once-tabs__panel">
          {current.content}
        </div>
      )}
    </div>
  );
}
