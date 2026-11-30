// What the Studio fallback can run: foreground runs only, in this page, with no tabs (LLD §15).
import { isActStep, type Json, type Recipe } from '@once/spec';
import type { HostAdapter, RunResult } from '@once/runtime/context';

export interface ForegroundCheck { ok: boolean; blockers: string[]; notes: string[] }

const TAB_PERMISSIONS = ['tabs.read', 'tabs.manage', 'act.sites', 'act.unattended', 'act.driver.cdp'] as const;

export function foregroundCheck(r: Recipe): ForegroundCheck {
  const blockers: string[] = [];
  const notes: string[] = [];
  if (r.steps.some(isActStep)) blockers.push('Act steps open and use other sites. That needs the Once extension.');
  const tabPerms = r.permissions.filter((p) => (TAB_PERMISSIONS as readonly string[]).includes(p));
  if (tabPerms.length) blockers.push(`These permissions need the Once extension: ${tabPerms.join(', ')}.`);
  if (r.trigger.type === 'schedule') notes.push('Schedules run only in the extension. Here it runs once, now.');
  if (r.trigger.type === 'page_visit') notes.push('Page-visit triggers run only in the extension. Here it runs once, now, on the sample page.');
  if (r.permissions.includes('page.read')) notes.push('"The page" is the sample you paste below.');
  return { ok: blockers.length === 0, blockers, notes };
}

/** A foreground run in the web page. main.tsx provides webRunner (studio/runner.ts). */
export type ForegroundRunner = (args: {
  recipe: Recipe;
  inputs: Record<string, Json>;
  host: HostAdapter;
  signal: AbortSignal;
}) => Promise<RunResult>;
