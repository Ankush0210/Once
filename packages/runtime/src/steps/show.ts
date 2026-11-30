import type { StepHandler } from '../context';
import { done, text } from './util';

/** code.show: shows text or JSON in the side panel. */
export const show: StepHandler = async (p, { ctx }) => {
  await ctx.host.show(p.json !== undefined ? p.json : text(p, 'text'));
  return done();
};
