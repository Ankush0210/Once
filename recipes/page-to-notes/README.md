# Page to notes

Run it on the page you are reading. It reads the page, on-device AI writes study notes (a two- to four-sentence summary, up to six key points as a "- " list, and the kind of page), and the notes appear in the side panel. After you confirm, they are copied to your clipboard with the page title and a link back to the page.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `page` | `code.read_page` of the current tab | code |
| `notes` | `ai.summarize` (summary, keyPoints, pageType) | **L1** (Gemini Nano). **L2** only with your consent, for example on a computer without Nano. |
| `text` | `code.template`: title, summary, key points, source link | code |
| `show` | `code.show` the notes | code |
| `copy` | `code.copy`, asks first (`confirm: true`) | code |

Checks: the summary is 20–600 characters of English, and the key points start as a "- " list. The page kind is one of article, how-to, reference, meeting-notes, announcement or other, which gives the eval an exact value to compare.

## Setup

None.

## Tests

The demo article in both layouts and nine invented pages: a bike-repair how-to, garden-club meeting notes, a weather glossary, a library hours notice, a soup recipe, a news item buried in menus and adverts, a one-line notice, a long report past the 6,000-character reading limit, and a parking FAQ with on-device AI unavailable (cloud path with consent).

## Limits

- It reads the first 6,000 characters of page text, so notes on very long pages cover only the start.
- Pages that are mostly images or video give thin notes.
- English notes only (the language check).
