import { describe, expect, it } from 'vitest';
import { htmlText, htmlTitle, MAX_HTML_CHARS } from '../src/html-text';
import { SNAPSHOT_NAMES, snapshotHtml } from '../src/testing/dom-snapshots';

describe('htmlText', () => {
  it('puts blocks on their own lines and collapses spaces', () => {
    expect(htmlText('<div><h1>Title</h1><p>One   two\n three</p><ul><li>a</li><li>b</li></ul>x<br>y</div>')).toBe('Title\nOne two three\na\nb\nx\ny');
  });

  it('keeps inline text together', () => {
    expect(htmlText('<p>Now <b>24.99</b> <span class="x">today</span></p>')).toBe('Now 24.99 today');
  });

  it('drops scripts, styles, head, comments and templates', () => {
    const html = '<html><head><title>T</title><style>p{color:red}</style></head><body><!-- hidden --><script>alert("x")</script><p>Seen</p><template><p>Not</p></template><noscript>No</noscript></body></html>';
    expect(htmlText(html)).toBe('Seen');
  });

  it('never includes attribute values (so no input values)', () => {
    expect(htmlText('<form><label>Password <input type="password" value="hunter2-secret"></label><input type="hidden" value="tok_abc"></form>')).toBe('Password');
  });

  it('decodes entities', () => {
    expect(htmlText('<p>Tom &amp; Jerry &lt;3 &#36;24&#x2E;99 &euro;5 &nbsp;x&bogus;</p>')).toBe('Tom & Jerry <3 $24.99 €5 x&bogus;');
    expect(htmlText('<p>&#0;&#xD800;ok</p>')).toBe('ok');
  });

  it('reads at most 500 KB of input', () => {
    const out = htmlText(`<p>${'a'.repeat(MAX_HTML_CHARS + 100)}</p>`);
    expect(out.length).toBe(MAX_HTML_CHARS - 3);
  });

  it('gives readable text for every demo snapshot', () => {
    for (const name of SNAPSHOT_NAMES) {
      const text = htmlText(snapshotHtml(name));
      expect(text, name).not.toMatch(/<\/?(?:div|p|span|a|li|h\d|script|style|main|header)\b/i);
      expect(text, name).not.toContain('font-family');
    }
    expect(htmlText(snapshotHtml('pages-product-v1'))).toContain('Blue enamel kettle\n$24.99\nIn stock');
  });
});

describe('htmlTitle', () => {
  it('reads and decodes the title', () => {
    expect(htmlTitle('<html><head><title> Kettle &amp; mug\n</title></head></html>')).toBe('Kettle & mug');
    expect(htmlTitle('<p>none</p>')).toBe('');
  });
});
