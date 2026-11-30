// HTML → readable text without a DOM, so it runs in the service worker, the offscreen doc and functions.
// Tags and attributes are dropped, so input values (passwords included) never reach the text.

export const MAX_HTML_CHARS = 500_000;

const DROP = /<(script|style|noscript|template|svg|head|title|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const BLOCK = /<\/?(?:address|article|aside|blockquote|br|caption|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;
const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  euro: '€', pound: '£', yen: '¥', cent: '¢', copy: '©', reg: '®', trade: '™', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  thinsp: ' ', times: '×', middot: '·', bull: '•',
};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

/** Readable text of an HTML document or fragment: one line per block, spaces collapsed, at most 500 KB of input. */
export function htmlText(html: string): string {
  const text = html.slice(0, MAX_HTML_CHARS)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(DROP, ' ')
    .replace(/\s+/g, ' ')    // source line breaks are just spaces, as in rendered text
    .replace(BLOCK, '\n')
    .replace(/<[^>]*>/g, '');
  return decode(text)
    .split('\n')
    .map((line) => line.replace(/[ \t\r\f\v\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** The document title, decoded. */
export function htmlTitle(html: string): string {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html.slice(0, MAX_HTML_CHARS));
  return m ? decode(m[1]!).replace(/\s+/g, ' ').trim() : '';
}
