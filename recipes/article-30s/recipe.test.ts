import { recipeSuite } from '../_harness';

recipeSuite(import.meta.url, {
  fill: (step, _tc, page) => (step.id === 'tldr' ? { summary: `This article is about ${page.text.split('\n').find((l) => l.length > 20)?.slice(0, 120) ?? 'the news'}.` } : undefined),
});
