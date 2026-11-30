// "Summarise this page": give it a web page address; code reads the page's text and splits a long one into parts,
// Gemini Nano summarizes every part and combines them, code checks each answer against the page, and the cloud is
// used only after the person OKs exactly what is sent. The card shows the run's progress and a Cancel.
import type { CatalogItem } from '../../catalog';
import { demoUrl } from '../../demo-origin';
import type { ItemModule } from '..';
import { track } from './live';
import { RECIPE } from './recipe';
import { runArticle } from './run';
import { ArticleCard, ArticleResult } from './view';

export const KEY: string = 'article';

export const article: ItemModule = {
  item: {
    // The folder key and the saved installs' catalogId; never renamed.
    id: KEY as CatalogItem['id'],
    title: 'Summarise this page', kind: 'transform', scheduled: false, recipe: RECIPE,
    blurb: 'Give it a web page address, get a short summary and key points of the whole page, written on your device.',
    howItRuns: 'Setup: none · Runs: code reads the page, Gemini Nano on your device summarizes the whole page part by part, code checks it. Longer pages take longer and show their progress.',
    setupNote: 'Nothing to set up. Pages on other sites ask for your OK the first time.',
    fields: [],
  },
  plan: { setup: null, every: 'L1', changed: null },
  specs: [
    ['You give', 'a web page address'],
    ['Output', 'a summary of the whole page and its key points; longer pages take longer, part by part'],
    ['Checked by', 'code: every number and quote must be on the page'],
  ],
  input: { label: 'Page address (URL)', sample: demoUrl('article') },
  runText: async (deps, inst, text) => {
    const live = track(inst.id);
    try {
      return await runArticle(deps, inst, text, { signal: live.signal, onProgress: live.progress });
    } finally {
      live.end();
    }
  },
  cloudFallback: true,
  Result: ArticleResult,
  Card: ArticleCard,
};
