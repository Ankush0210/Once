import { recipeSuite } from '../_harness';

recipeSuite(import.meta.url, {
  fill: (step) => (step.id === 'digest' ? { summary: 'There are new or changed notices on the page since yesterday.' } : undefined),
});
