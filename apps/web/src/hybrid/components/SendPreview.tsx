// What a cloud request carried, as a readable list: the page, then one row per page line with the text near it, and
// the exact bytes behind "Show raw text". Used by the setup consent (before sending) and by the site's ledger
// excerpt (after), so "what will be sent" and "what was sent" look the same. Unreadable text is shown raw, open.
import { useMemo } from 'react';
import { OIcon } from './icons';
import { pageLabel, parseSendPreview } from './preview';

export function SendPreview({ text, head, rawLabel = 'Text that will be sent', listLabel = 'Page lines that will be sent' }: {
  text: string;
  /** The orange strip above the list. */
  head: (lines: number | null, chars: number) => string;
  rawLabel?: string;
  listLabel?: string;
}) {
  const parsed = useMemo(() => parseSendPreview(text), [text]);
  const raw = <pre className="once-preview" tabIndex={0} aria-label={rawLabel}>{text}</pre>;
  if (!parsed) {
    return (
      <div className="o-send">
        <div className="o-preview-head" aria-hidden="true">{head(null, text.length)}</div>
        {raw}
      </div>
    );
  }
  return (
    <div className="o-send">
      <div className="o-preview-head" aria-hidden="true">{head(parsed.lines.length, text.length)}</div>
      <div className="o-send__list" role="region" aria-label={listLabel} tabIndex={0}>
        {parsed.page && <p className="o-send__page"><span className="o-send__key">Page</span><span className="o-send__pagetext">{pageLabel(parsed.page)}</span></p>}
        <ul>
          {parsed.lines.map((l, i) => (
            <li key={`${l.id}-${i}`}>
              <code className="o-send__id">{l.id}</code>
              <span className="o-send__body">
                <span className="o-send__name">{l.name}</span>
                {l.near && <span className="o-send__near">near: {l.near}</span>}
              </span>
            </li>
          ))}
        </ul>
        {parsed.other.map((o, i) => <p key={i} className="o-send__other">{o}</p>)}
      </div>
      <details className="o-raw">
        <summary><span>Show raw text ({text.length} characters)</span><OIcon name="chevron-down" /></summary>
        {raw}
      </details>
    </div>
  );
}
