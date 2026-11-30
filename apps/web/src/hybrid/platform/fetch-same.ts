// Fetches one of the Once page's own demo pages (same site). Every other site is read through the extension
// (site-bridge.ts).
const MAX_PAGE_CHARS = 2_000_000;
// A server that accepts the connection but never answers would otherwise hold the run (and its schedule) forever.
const FETCH_TIMEOUT_MS = 15_000;
const timedOut = (e: unknown) => e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError');

export async function fetchSameOrigin(url: string): Promise<string> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'omit', cache: 'no-store', signal });
  } catch (e) {
    if (timedOut(e)) throw new Error('the page took too long to answer');
    throw new Error('the browser could not fetch it');
  }
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  let text: string;
  try { text = await res.text(); } catch (e) { throw new Error(timedOut(e) ? 'the page took too long to answer' : 'the page could not be read'); }
  if (text.length > MAX_PAGE_CHARS) throw new Error('the page is too large');
  return text;
}
