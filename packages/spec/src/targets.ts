import { z } from 'zod';

/** Step, target, binding and input ids (LLD §1). */
export const ID_PATTERN = /^[a-z][a-zA-Z0-9_]{0,31}$/;
export const IdSchema = z.string().regex(ID_PATTERN, 'must match ^[a-z][a-zA-Z0-9_]{0,31}$');

export const ROLES = [
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'option', 'tab', 'menuitem',
  'listitem', 'row', 'cell', 'heading', 'img', 'generic',
] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

export const TargetDefSchema = z.object({
  description: z.string().min(1).max(160),
  role: RoleSchema.optional(),
  page: z.string().max(500).optional(),
  commit: z.boolean().optional(),
  many: z.boolean().optional(),
  binding: IdSchema,
}).strict();
export type TargetDef = z.infer<typeof TargetDefSchema>;

export const LocatorSchema = z.object({
  css: z.string().min(1).max(500),
  role: RoleSchema.optional(),
  name: z.string().max(200).optional(),
  nth: z.number().int().nonnegative().optional(),
  frame: z.number().int().nonnegative().optional(),
}).strict();
export type Locator = z.infer<typeof LocatorSchema>;

export const REGIONS = ['header', 'nav', 'main', 'aside', 'footer', 'dialog', 'unknown'] as const;

export const FingerprintSchema = z.object({
  role: RoleSchema,
  name: z.string().max(200),
  text: z.string().max(200),
  label: z.string().max(200).optional(),
  tag: z.string().max(40),
  type: z.string().max(40).optional(),
  placeholder: z.string().max(200).optional(),
  testId: z.string().max(200).optional(),
  idAttr: z.string().max(200).optional(),
  nameAttr: z.string().max(200).optional(),
  near: z.string().max(60),
  region: z.enum(REGIONS),
}).strict();
export type Fingerprint = z.infer<typeof FingerprintSchema>;
