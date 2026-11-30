// Inbox items (LLD §11.4): what needs the user. Storage here; approval/heal/sign-in handling is B9.
import { z } from 'zod';
import { JsonSchema } from '@once/spec';
import { local, appendRing, INBOX_MAX } from './storage';
import { WebUrlSchema } from './messages';

export const INBOX_KINDS = ['approval', 'heal', 'sign_in', 'queued_step', 'pending_ai', 'info'] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];
export const INBOX_STATUSES = ['open', 'done', 'dismissed'] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

export const InboxItemInputSchema = z.object({
  kind: z.enum(INBOX_KINDS),
  recipeId: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  body: z.string().max(2000).optional(),
  runId: z.string().max(128).optional(),
  stepId: z.string().max(32).optional(),
  url: WebUrlSchema.optional(),
  screenshotId: z.string().max(128).optional(),
  expiresAt: z.number().optional(),
  data: JsonSchema.optional(),
}).strict();
export type InboxItemInput = z.infer<typeof InboxItemInputSchema>;
export type InboxItem = InboxItemInput & { id: string; at: number; status: InboxStatus };

/** Validates and stores an item; returns its id. Throws on a malformed item (a programming error). */
export async function addInboxItem(input: InboxItemInput, now = Date.now()): Promise<string> {
  const item: InboxItem = { ...InboxItemInputSchema.parse(input), id: `i_${crypto.randomUUID()}`, at: now, status: 'open' };
  await appendRing('inbox', [item], INBOX_MAX);
  return item.id;
}

/** Newest first. */
export async function listInbox(filter: { status?: InboxStatus; kind?: InboxKind } = {}): Promise<InboxItem[]> {
  const items = (await local.get('inbox')) ?? [];
  return items.filter((x) => (!filter.status || x.status === filter.status) && (!filter.kind || x.kind === filter.kind)).reverse();
}

export async function setInboxStatus(id: string, status: InboxStatus): Promise<boolean> {
  let found = false;
  await local.update('inbox', (items = []) => items.map((x) => (x.id === id ? ((found = true), { ...x, status }) : x)));
  return found;
}

export async function removeInboxItem(id: string): Promise<void> {
  await local.update('inbox', (items = []) => items.filter((x) => x.id !== id));
}
