// Step kind → handler. Code kinds are built in. Act kinds are registered by the act module
// (registerStep), so the runner never imports it and tests can plug in a fake executor.
import { catalogEntry, type CodeKind } from '@once/spec';
import type { StepHandler } from './context';
import { captureTab } from './steps/capture';
import { compare } from './steps/compare';
import { copy } from './steps/copy';
import { diff } from './steps/diff';
import { downloadCsv } from './steps/download-csv';
import { fetchPage } from './steps/fetch-page';
import { inbox } from './steps/inbox';
import { makeIcs } from './steps/make-ics';
import { notify } from './steps/notify';
import { readPage } from './steps/read-page';
import { readSelection } from './steps/read-selection';
import { regex } from './steps/regex';
import { show } from './steps/show';
import { storeGet, storeSet } from './steps/store';
import { closeTabs, listTabs } from './steps/tabs';
import { template } from './steps/template';

export const CODE_STEPS: Record<CodeKind, StepHandler> = {
  'code.read_page': readPage,
  'code.read_selection': readSelection,
  'code.fetch_page': fetchPage,
  'code.diff': diff,
  'code.compare': compare,
  'code.template': template,
  'code.regex': regex,
  'code.store_get': storeGet,
  'code.store_set': storeSet,
  'code.notify': notify,
  'code.inbox': inbox,
  'code.show': show,
  'code.make_ics': makeIcs,
  'code.download_csv': downloadCsv,
  'code.copy': copy,
  'code.list_tabs': listTabs,
  'code.close_tabs': closeTabs,
  'code.capture_tab': captureTab,
};

const handlers = new Map<string, StepHandler>(Object.entries(CODE_STEPS));

/**
 * Registers the handler for a code or act kind from the catalog and returns a function that restores the
 * previous one. AI kinds go through the router, never the registry.
 */
export function registerStep(kind: string, handler: StepHandler): () => void {
  const family = catalogEntry(kind)?.family;
  if (family !== 'code' && family !== 'act') throw new Error(`registerStep: "${kind}" is not a code or act kind in the catalog`);
  const before = handlers.get(kind);
  handlers.set(kind, handler);
  return () => {
    if (before) handlers.set(kind, before);
    else handlers.delete(kind);
  };
}

/**
 * Registers several handlers at once, e.g. every act kind from the act module:
 * `registerSteps(ACT_STEPS)` at extension start. Returns one function that restores them all.
 */
export function registerSteps(map: Readonly<Partial<Record<string, StepHandler>>>): () => void {
  const undo: (() => void)[] = [];
  try {
    for (const [kind, h] of Object.entries(map)) if (h) undo.push(registerStep(kind, h));
  } catch (e) {
    undo.reverse().forEach((u) => u());
    throw e;
  }
  return () => undo.reverse().forEach((u) => u());
}

export const stepHandler = (kind: string): StepHandler | undefined => handlers.get(kind);
