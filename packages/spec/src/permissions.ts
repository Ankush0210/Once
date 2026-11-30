import { z } from 'zod';

export const PERMISSION_IDS = [
  'page.read', 'page.write', 'net.fetch', 'act.sites', 'act.unattended', 'act.driver.cdp',
  'storage.local', 'notify', 'download', 'clipboard.write', 'tabs.read', 'tabs.manage', 'cloud.ai',
] as const;
export const PermissionSchema = z.enum(PERMISSION_IDS);
export type Permission = z.infer<typeof PermissionSchema>;

export interface PermissionInfo {
  /** Chrome manifest permissions this maps to. */
  chrome: string[];
  /** True when requested at install time as optional permissions rather than declared up front. */
  optional: boolean;
  /** Where host permissions come from, if any. */
  hosts?: 'url_inputs' | 'sites' | 'page_visit';
  /** Plain words shown on the install screen. "…" is replaced by the host list. */
  text: string;
}

/** LLD §3.2. */
export const PERMISSIONS: Record<Permission, PermissionInfo> = {
  'page.read': { chrome: ['activeTab', 'scripting'], optional: false, hosts: 'page_visit', text: 'Read the page you run it on' },
  'page.write': { chrome: ['activeTab', 'scripting'], optional: false, text: 'Type into a field on the page (asks first)' },
  'net.fetch': { chrome: [], optional: true, hosts: 'url_inputs', text: 'Check these sites: …' },
  'act.sites': { chrome: ['tabs', 'scripting'], optional: true, hosts: 'sites', text: 'Open and use these sites for you: …' },
  'act.unattended': { chrome: [], optional: false, text: 'Run on its own on a schedule. It will ask before anything irreversible.' },
  'act.driver.cdp': { chrome: ['debugger'], optional: true, text: "Use Chrome's automation mode on these sites (shows a banner)" },
  'storage.local': { chrome: ['storage'], optional: false, text: 'Save data on this computer' },
  notify: { chrome: ['notifications'], optional: false, text: 'Show notifications' },
  download: { chrome: ['downloads'], optional: true, text: 'Save files (asks first)' },
  'clipboard.write': { chrome: ['clipboardWrite'], optional: true, text: 'Copy to clipboard (asks first)' },
  'tabs.read': { chrome: ['tabs'], optional: true, text: 'See your open tabs' },
  'tabs.manage': { chrome: ['tabs'], optional: true, text: 'Close tabs (asks first)' },
  'cloud.ai': { chrome: [], optional: false, text: "May use cloud AI when on-device AI can't (asks first)" },
};

/** Install-screen text, with "…" filled from the given hosts (or "the sites you enter" when unknown). */
export function describePermission(p: Permission, hosts: string[] = []): string {
  const text = PERMISSIONS[p].text;
  return text.includes('…') ? text.replace('…', hosts.length ? hosts.join(', ') : 'the sites you enter') : text;
}
