// The two web-app tasks, from the same recipe files the extension installs (recipes/<id>/recipe.json), so the site
// lock and the commit target shown here are the ones the extension enforces.
import { RecipeSchema, type Recipe } from '@once/spec';
import formJson from '../../../../../../recipes/form-helper/recipe.json';
import shopJson from '../../../../../../recipes/shop-reorder/recipe.json';

export interface ActTask {
  recipe: Recipe;
  /** What the extension never does without the person, in words. */
  guard: string;
  /** What the person does in the side panel after the hand-off. */
  steps: string[];
}

export const ACT_TASKS = {
  'shop-reorder': {
    recipe: RecipeSchema.parse(shopJson),
    guard: 'It always asks you before Place order, and highlights the button first.',
    steps: [
      'Allow and continue: Chrome asks to let Once use the demo shop.',
      'Type your items, one per line, then Continue.',
      'Set up finds the search box and buttons on this device first.',
      'Start dry run: it shows each step, and Place order is only highlighted, never clicked.',
    ],
  },
  'form-helper': {
    recipe: RecipeSchema.parse(formJson),
    guard: 'It types into one text box and never presses Submit: you read it and send it yourself.',
    steps: [
      'Sign in to Demo Portal yourself first (Once never types passwords).',
      'Allow and continue: Chrome asks to let Once use the demo apps.',
      'Continue with the form address, then set up finds the text box.',
      'Paste rough notes and start the dry run. The form is never submitted.',
    ],
  },
} satisfies Record<string, ActTask>;

export type ActRecipeId = keyof typeof ACT_TASKS;
