import type { StepHandler } from '../context';
import { done, fail } from './util';

/** code.capture_tab: the visible tab as an image, for an AI step's `image`. */
export const captureTab: StepHandler = async (_p, { ctx }) => {
  const image = await ctx.host.captureTab();
  return image ? done({ image }) : fail('no visible tab to capture');
};
