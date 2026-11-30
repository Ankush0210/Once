// The page's visual vocabulary: which icon goes with each automation and run level, and how each store item runs.
// Built-ins only: an item in items/<key>/ brings its own plan and specs.
import type { BuiltinId } from '../catalog';
import type { LedgerLevel } from '../storage';
import type { OIconName } from './icons';

export const CATALOG_ICON: Record<BuiltinId | 'custom', OIconName> = {
  'price-drop': 'tag',
  'results-watch': 'list-check',
  'bill-reminder': 'calendar',
  'polite-reply': 'message',
  custom: 'sparkle',
};

/** The fixed pairing, used everywhere: L0 code + "No model", L1 laptop + "On device (Nano)", L2 cloud + "Cloud". */
export const LEVEL_ICON: Record<LedgerLevel, OIconName> = { L0: 'code', L1: 'laptop', L2: 'cloud' };

/**
 * How each store item runs, as three moments: setup, every run, and when the page it reads has changed. `null` means
 * that moment does not happen for this item (no setup; a pasted text has no page to change). Decorative; howItRuns
 * says the same in words for screen readers. One table for the site and the app, so the two always agree.
 */
export const RUN_PLAN: Record<BuiltinId, { setup: LedgerLevel | null; every: LedgerLevel; changed: LedgerLevel | null }> = {
  'price-drop': { setup: 'L2', every: 'L0', changed: 'L1' },
  'results-watch': { setup: null, every: 'L0', changed: 'L1' },
  'bill-reminder': { setup: null, every: 'L1', changed: null },
  'polite-reply': { setup: null, every: 'L1', changed: null },
};

/** Each store item's spec table, shown the same on the site and in the app Store. */
/** "You give" is what the person supplies; setup and its level live in the run plan beside it, never twice. */
export const STORE_SPECS: Record<BuiltinId, [string, string][]> = {
  'price-drop': [['You give', 'a page URL + a price'], ['Checks', 'every 2 min'], ['Alerts', 'once per drop']],
  'results-watch': [['You give', 'a results page URL'], ['Checks', 'every 2 min'], ['Alerts', 'when results post']],
  'bill-reminder': [['You give', 'a pasted bill'], ['Output', 'a calendar file'], ['Checked by', 'code: values must be in the bill']],
  'polite-reply': [['You give', 'a blunt message'], ['Output', 'a polite reply'], ['Checked by', 'code: facts kept']],
};

/**
 * The three levels as a type scale, in the order Once tries them (sizes are by design, not measured shares).
 * `fee` is the model fee: $0 on the device; the cloud is paid per call, and it is called only for setup, for
 * building a new automation, and for cloud help the person turned on.
 */
export const LEVEL_SCALE: { level: LedgerLevel; word: string; when: string; what: string; fee: string }[] = [
  { level: 'L0', word: 'No model', when: 'Every check while the page holds still', fee: '$0', what: 'Plain code in your browser tests the rule the cloud wrote. No prompt, no tokens, nothing leaves the device.' },
  { level: 'L1', word: 'On device', when: 'A page changed, or there is text to read', fee: '$0', what: 'Gemini Nano, built into Chrome, reads the page on your machine and fixes the rule.' },
  { level: 'L2', word: 'Cloud', when: 'Setup, building a new one, or cloud help you turned on', fee: 'Per call', what: 'Gemini through Firebase AI Logic. You see the exact text before it is sent.' },
];

/**
 * Units shown inside a setup field (decorative: the label and hint already say what the number is). The target
 * price has none: its currency is the page's, unknown until setup reads it.
 */
export const FIELD_SUFFIX: Record<string, string> = { every: 'min' };
