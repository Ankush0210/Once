// ConsentStore (A6 interface) over the `consent` storage key. Missing or unreadable means 'ask'.
import type { ConsentChoice, ConsentStore } from '@once/ai';
import { local } from './storage';

const CHOICES: readonly ConsentChoice[] = ['ask', 'always', 'never'];

export function chromeConsentStore(): ConsentStore {
  return {
    async get(recipeId, purpose) {
      const c = (await local.get('consent'))?.[recipeId]?.[purpose];
      return c && CHOICES.includes(c) ? c : 'ask';
    },
    async set(recipeId, purpose, choice) {
      await local.update('consent', (s = {}) => ({ ...s, [recipeId]: { ...s[recipeId], [purpose]: choice } }));
    },
  };
}
