import type { StepHandler } from '../context';
import { done, optText, text } from './util';

/** code.notify. */
export const notify: StepHandler = async (p, { ctx }) => {
  const url = optText(p, 'url');
  await ctx.host.notify({ title: text(p, 'title').slice(0, 200), body: text(p, 'body').slice(0, 1000), ...(url ? { url } : {}) });
  return done();
};
