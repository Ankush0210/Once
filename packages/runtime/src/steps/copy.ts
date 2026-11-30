import type { StepHandler } from '../context';
import { done, text } from './util';

/** code.copy (side effect: the runner confirms first). */
export const copy: StepHandler = async (p, { ctx }) => {
  await ctx.host.copy(text(p, 'text'));
  return done();
};
