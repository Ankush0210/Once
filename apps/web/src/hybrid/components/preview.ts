// Reads the price-setup consent text back into rows, so the consent can show it as a readable list. The exact text
// is still shown as-is behind "Show raw text"; this is only a view of it. Anything not recognised stays a plain line.
export interface SendLine { id: string; role: string; name: string; region: string; near: string }
export interface SendPreview { page?: string; lines: SendLine[]; other: string[] }

const CANDIDATE = /^([\w-]{1,16})\|([^|]*)\|([^|]*)\|([^|]*)\|(?:near:(.*))?$/;

export function parseSendPreview(text: string): SendPreview | null {
  const out: SendPreview = { lines: [], other: [] };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('Page: ') && out.page === undefined) { out.page = line.slice(6); continue; }
    if (/^Candidates \(/.test(line)) continue;
    const m = CANDIDATE.exec(line);
    if (m) out.lines.push({ id: m[1]!, role: m[2]!, name: m[3]!, region: m[4]!, near: m[5] ?? '' });
    else out.other.push(line);
  }
  return out.lines.length ? out : null;
}

/**
 * The page line as shown above the list. A page served from this computer (the demo shop on a dev server) says so in
 * words instead of "localhost:5173"; the raw text behind "Show raw text" is still byte for byte what is sent.
 */
export function pageLabel(page: string): string {
  const m = /^(.*) \((?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\)$/.exec(page);
  return m ? `${m[1]} · served from this computer` : page;
}
