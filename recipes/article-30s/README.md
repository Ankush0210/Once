# Article in 30 seconds

When you open an article on a site matched by the trigger, it reads the page and sends a notification with a two- or three-sentence summary. It also returns up to three key points and a topic label.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `page` | `code.read_page` of the article you opened | code |
| `tldr` | `ai.summarize` (summary, points, topic) | **L1** (Gemini Nano). **L2** only with your consent, for example on a computer without Nano or for a long article. |
| `note` | `code.notify` with the summary, linking back to the article | code |

## Setup

None. The trigger pattern points at the demo article (`/demo-pages/article`). Remix the recipe and change `trigger.urlPatterns` to the news site you read, such as `https://news.example.org/*`.

## Tests

`tests/` holds the demo article in both layouts and eight invented articles on different topics. These include a one-paragraph notice and an article buried in menus, adverts and "read next" links. One case has the device unavailable, so the cloud path with consent is the only route.

## Limits

- It reads the first 6,000 characters of page text. Very long articles are cut, and the summary covers only the start.
- It runs on page visit in the background, so it can notify but never shows a panel or saves a file.
- The topic labels are fixed. "local" and "other" catch what doesn't fit.
