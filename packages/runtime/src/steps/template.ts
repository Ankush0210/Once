import type { StepHandler } from '../context';
import { done, text } from './util';

/** code.template: the resolved text (its templates were resolved with the step's params). */
export const template: StepHandler = async (p) => done({ text: text(p, 'text') });
