// Hands a web-app task to the Once extension: OPEN_INSTALL opens its side panel on #/install/<recipeId>
// (apps/extension/src/sw/external.ts), where permissions, settings, setup, the dry run and every confirm happen.
// This page never acts on a site itself. Call it from a click: Chrome opens a side panel only on a user gesture.
import { err, ok, type Result } from '@once/spec';
import { openInstallInExtension, pageRuntime, type ExternalRuntime } from '../../../extension';
import { extensionIdFrom } from '../../site-bridge';
import { ACT_TASKS, type ActRecipeId } from './tasks';

export const ACT_RECIPE_IDS = Object.keys(ACT_TASKS) as ActRecipeId[];

export interface HandoffOptions {
  extensionId?: string | undefined;
  runtime?: ExternalRuntime | undefined;
  timeoutMs?: number;
  /** This page is the extension's own Once panel (once.html): its install screen is a page away. Default: from location. */
  openInPanel?: ((path: string) => void) | undefined;
}

const inExtension = () => typeof location !== 'undefined' && location.protocol === 'chrome-extension:';

const CHECK = 'Check that the Once extension is loaded and turned on in chrome://extensions, then reload this page.';

/** The same id the page's other extension calls use (main.tsx). */
const pageExtensionId = () => extensionIdFrom(
  typeof import.meta.env.VITE_EXTENSION_ID === 'string' ? import.meta.env.VITE_EXTENSION_ID : undefined,
  import.meta.env.DEV, typeof location === 'undefined' ? '' : location.search,
);

const isActRecipe = (id: string): id is ActRecipeId => (ACT_RECIPE_IDS as string[]).includes(id);

export async function openActInstall(recipeId: string, o: HandoffOptions = {}): Promise<Result<void, string>> {
  if (!isActRecipe(recipeId)) return err(`"${recipeId}" is not a web-app task this page can hand to the Once extension.`);
  return openInstallScreen(recipeId, o);
}

/** Any store recipe's install screen in the extension; the extension fetches and checks the recipe itself. */
export async function openInstallScreen(recipeId: string, o: HandoffOptions = {}): Promise<Result<void, string>> {
  // An extension page cannot reach its own extension's external messaging, and needs no hand-off.
  const go = 'openInPanel' in o ? o.openInPanel : inExtension() ? (path: string) => location.assign(`sidepanel.html#${path}`) : undefined;
  if (go) { go(`/install/${recipeId}`); return ok(undefined); }
  const id = 'extensionId' in o ? o.extensionId : pageExtensionId();
  const rt = 'runtime' in o ? o.runtime : pageRuntime();
  if (!id) return err("This page does not know the Once extension's id: copy it from chrome://extensions and open this page once as hybrid.html?ext=<id>#/app.");
  if (!rt) return err('The Once extension is not installed or is turned off in this Chrome. Build it with pnpm build:ext:dev, choose "Load unpacked" in chrome://extensions and pick .build/ext-dev, then reload this page.');
  const r = await openInstallInExtension(id, recipeId, rt, o.timeoutMs);
  return r.ok ? r : err(`Could not open the Once side panel: ${r.error.replace(/\.?\s*$/, '.')} ${CHECK}`);
}
