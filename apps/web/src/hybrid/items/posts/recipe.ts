// The New posts watcher as a recipe (validated with the catalog). Its `summary` step is the one the runs send to
// Gemini Nano. The setup binding declares the one cloud setup; the list rule it makes lives in InstallState.data.
import type { AIStep, Recipe } from '@once/spec';

export const SUMMARY_STEP: AIStep = {
  id: 'summary', kind: 'ai.summarize',
  instruction: 'Write one short plain sentence saying what this new post is about. Use only facts in its title and text: add no dates, numbers, names or places that are not there.',
  input: '{{steps.changed.added | json | trim:2000}}',
  output: { type: 'object', properties: { summary: { type: 'string', maxLength: 160 } }, required: ['summary'] },
  examples: [{
    input: 'Title: Library assistant (part time)\nText: Evenings and Saturdays at the main branch. Closes 4 January.',
    output: { summary: 'A part-time library assistant job for evenings and Saturdays, closing 4 January.' },
  }],
  route: 'local_only',
  checks: [{ type: 'length', field: 'summary', min: 3, max: 160 }],
} as AIStep;

export const POSTS_RECIPE: Recipe = {
  specVersion: 1, id: 'new-posts-watcher', version: '1.0.0', kind: 'watch', category: 'productivity',
  title: 'New posts watcher',
  description: 'Watches a list of posts on a page (jobs, exam results, notice boards, releases) and tells you when new ones appear, optionally only those with your words and without the ones you skip, with a one-line or whole-post summary of each.',
  tags: ['watch', 'posts', 'alerts'],
  trigger: { type: 'schedule', every: { minutes: 5 } },
  permissions: ['net.fetch', 'storage.local', 'notify', 'cloud.ai'],
  inputs: [
    { key: 'url', label: 'Page URL', kind: 'url', required: true, scope: 'install' },
    { key: 'keywords', label: 'Only posts with these words', kind: 'text', required: false, scope: 'install' },
    { key: 'skip', label: 'Skip posts with these words', kind: 'text', required: false, scope: 'install' },
    { key: 'summaries', label: 'Summaries of new posts', kind: 'select', options: ['off', 'one line each', 'full post'], required: false, default: 'one line each', scope: 'install' },
    { key: 'fullMax', label: 'Full summaries per check', kind: 'number', required: false, default: 2, scope: 'install' },
    { key: 'length', label: 'Summary length', kind: 'select', options: ['short', 'detailed'], required: false, default: 'short', scope: 'install' },
    { key: 'maxAlert', label: 'At most N posts per alert', kind: 'number', required: false, default: 5, scope: 'install' },
  ],
  setup: {
    bindings: [{
      id: 'posts', purpose: 'Which list on your page holds the posts', page: '{{inputs.url}}', kind: 'fields',
      fields: [
        { name: 'title', description: 'the title of each post in the list', parse: 'text', required: true },
        { name: 'link', description: 'the link of each post', parse: 'text', required: true },
      ],
    }],
  },
  steps: [
    { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
    { id: 'changed', kind: 'code.diff', with: { key: 'posts', text: '{{steps.page.text}}' } },
    { ...SUMMARY_STEP, if: '{{steps.changed.changed}}' },
    { id: 'alert', kind: 'code.notify', if: '{{steps.changed.changed}}', with: { title: 'New posts', body: '{{steps.summary.summary}}', url: '{{inputs.url}}' } },
  ],
} as Recipe;
