// The offscreen document hosts background runs (HLD ADR-8). Chrome allows one per extension.
export const OFFSCREEN_PATH = 'offscreen.html';

let creating: Promise<void> | undefined;

async function exists(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return contexts.length > 0;
}

/** Creates the offscreen document unless it exists; concurrent callers share one creation. */
export async function ensureOffscreen(): Promise<void> {
  if (creating) return creating;
  if (await exists()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      // [VERIFY] DOM_PARSER keeps the document for HTML parsing; check Chrome doesn't close it mid-run.
      reasons: [chrome.offscreen.Reason.DOM_PARSER],
      justification: 'Runs scheduled automations: parses fetched pages and runs on-device AI steps.',
    })
    .finally(() => { creating = undefined; });
  return creating;
}

export async function closeOffscreen(): Promise<void> {
  if (await exists()) await chrome.offscreen.closeDocument();
}
