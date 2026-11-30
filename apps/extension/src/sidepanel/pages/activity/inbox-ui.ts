// Inbox page helpers (E9): the actions each item kind offers, the InboxDeps the page gives B9's actOnInbox, and the
// count on the toolbar icon.
import type { InboxDecision, InboxDeps } from '../../../run/inbox-actions';
import type { HealResult } from '../../../run/deps';
import { bindingsKey } from '../../../shared/keys';
import type { InboxItem, InboxKind } from '../../../shared/inbox';
import { local } from '../../../shared/storage';
import type { AppServices } from '../../state/services';

export interface InboxAction { decision: InboxDecision; label: string; primary?: boolean }

export const KIND_TEXT: Record<InboxKind, string> = {
  approval: 'Approval needed', heal: 'Repair needed', sign_in: 'Sign-in needed', queued_step: 'Waiting step',
  pending_ai: 'Waiting for on-device AI', info: 'For your information',
};

export function actionsFor(item: Pick<InboxItem, 'kind'>): InboxAction[] {
  switch (item.kind) {
    case 'approval': return [{ decision: 'approve', label: 'Approve', primary: true }, { decision: 'reject', label: 'Reject' }];
    case 'heal': return [{ decision: 'approve', label: 'Repair now', primary: true }, { decision: 'reject', label: 'Keep as is' }];
    case 'sign_in': return [{ decision: 'approve', label: 'Open the site to sign in', primary: true }, { decision: 'retry', label: 'Retry' }, { decision: 'dismiss', label: 'Dismiss' }];
    case 'queued_step':
    case 'pending_ai': return [{ decision: 'retry', label: 'Retry now', primary: true }, { decision: 'reject', label: 'Dismiss' }];
    case 'info': return [{ decision: 'approve', label: 'Mark as done', primary: true }];
  }
}

/** Heal in the foreground through the panel's configurer (consent for cloud through the dialog host). */
export async function healWith(s: Pick<AppServices, 'configurer' | 'configurerReason'>, recipeId: string, bindingId: string): Promise<HealResult> {
  if (!s.configurer) return { ok: false, message: s.configurerReason ?? 'Repair is not available in this build.' };
  const inst = (await local.get('installed'))?.[recipeId];
  const binding = (await local.get(bindingsKey(recipeId)))?.[bindingId];
  if (!inst || !binding) return { ok: false, message: 'There is nothing to repair: it was uninstalled or set up again.' };
  const r = await s.configurer.heal(binding, inst.recipe);
  if (!r.ok) return { ok: false, message: r.error.message };
  await local.update(bindingsKey(recipeId), (prev = {}) => ({ ...prev, [bindingId]: r.value }));
  return { ok: true, message: 'Repaired' };
}

export function inboxDeps(s: Pick<AppServices, 'runs' | 'configurer' | 'configurerReason' | 'heal'>, over: Partial<InboxDeps> = {}): InboxDeps {
  return {
    runs: s.runs,
    heal: (recipeId, bindingId) => (s.heal ? s.heal(recipeId, bindingId) : healWith(s, recipeId, bindingId)),
    openTab: async (url) => { await chrome.tabs.create({ url }); },
    online: () => navigator.onLine,
    ...over,
  };
}

export const badgeText = (open: number): string => (open <= 0 ? '' : open > 99 ? '99+' : String(open));

/** The open count on the toolbar icon. The service worker should call this too, so it updates while the panel is closed. */
export async function syncActionBadge(open: number): Promise<void> {
  try {
    await chrome.action?.setBadgeText({ text: badgeText(open) });
  } catch { /* not available in this context */ }
}
