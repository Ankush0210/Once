import type { StepHandler } from '../context';
import { done, text } from './util';

/** code.inbox: an 'info' item in the extension inbox. */
export const inbox: StepHandler = async (p, { ctx }) => {
  const itemId = await ctx.host.inbox({
    kind: 'info', recipeId: ctx.recipe.id, runId: ctx.runId,
    title: text(p, 'title').slice(0, 200), body: text(p, 'body').slice(0, 4000),
    ...(p.action === undefined ? {} : { action: p.action }),
  });
  return done({ itemId });
};
