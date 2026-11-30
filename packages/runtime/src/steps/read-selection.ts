import type { StepHandler } from '../context';
import { done } from './util';

/** code.read_selection: the text the user selected. */
export const readSelection: StepHandler = async (_p, { ctx }) => done({ text: (await ctx.host.readSelection()).text });
