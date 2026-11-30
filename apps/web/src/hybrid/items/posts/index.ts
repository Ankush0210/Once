// New posts watcher: tells you when a list of posts on a page (jobs, exam results, notice boards, release pages)
// gets new ones. Setup picks the list once (cloud, or Nano); every check is code; Nano summarises what is new, in one
// line or from each post's own page, as the person chose.
import type { CatalogItem } from '../../catalog';
import type { ItemModule } from '../index';
import { PostsCard } from './Card';
import { keepSums } from './full';
import { OPTION_FIELDS, optionsOf } from './options';
import { POSTS_RECIPE } from './recipe';
import { readData, runPosts, setupPosts } from './watch';

const item: CatalogItem = {
  id: 'posts' as CatalogItem['id'], title: 'New posts watcher', kind: 'watch', scheduled: true, recipe: POSTS_RECIPE,
  blurb: 'Tells you when a jobs, results, notices or releases page gets new posts.',
  howItRuns: 'Setup: Gemini in the cloud, once · Runs: no model while nothing is new, Gemini Nano to summarise new posts (one line each, or a post’s whole page)',
  setupNote: 'Setup reads the page once and asks the cloud model which list holds the posts. Only each list’s first three item texts and counts are sent, and you see them first.',
  fields: [
    { key: 'url', label: 'Page URL', kind: 'url', required: true, hint: 'A page with a list of posts. Other sites ask for your OK first.' },
    ...OPTION_FIELDS,
    { key: 'every', label: 'Check every N minutes', kind: 'number', required: true, default: 5, min: 1 },
  ],
};

export const posts: ItemModule = {
  item,
  plan: { setup: 'L2', every: 'L0', changed: 'L1' },
  specs: [
    ['You give', 'a page URL, and words to look for or skip'], ['Checks', 'every 5 min'], ['Alerts', 'when new posts appear'],
    ['Summaries', 'off, one line each, or the whole post, short or detailed, on Gemini Nano'],
  ],
  phaseText: {
    read: 'Listing the parts of the page that repeat, like a list of posts',
    consent: 'Waiting for your OK to send the list descriptions to Gemini in the cloud',
    cloud: 'Gemini in the cloud is choosing the posts list; code then tests the rule',
    device: 'Gemini Nano is choosing the posts list; code then tests the rule',
  },
  setup: setupPosts,
  run: runPosts,
  needsSetup: (inst) => !readData(inst.state.data).rule,
  keep: keepSums,
  board: (inst) => {
    const d = readData(inst.state.data);
    const { only, skip } = optionsOf(inst.fields);
    return {
      when: `${only.length ? `a new post with ${only.join(' or ')}` : 'any new post'}${skip.length ? `, not ${skip.join(' or ')}` : ''}`,
      ...(d.onPage !== undefined && { last: `${d.onPage} on page · ${d.found ?? 0} new` }),
    };
  },
  Card: PostsCard,
};
