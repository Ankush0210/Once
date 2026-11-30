import type { Router, StepOutcome } from '@once/ai';
import type { AIStep } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { recordPendingFields, type PendingFields } from '../src/pending-fields';

const aiStepFor = () => ({ id: 'facts', kind: 'ai.extract' }) as unknown as AIStep;
const router = (out: Partial<StepOutcome>): Router => ({
  runStep: async () => ({ ok: true, value: { price: 19.99 }, reason: '', calls: { L1: 1, L2: 0 }, leftDevice: false, ...out } as StepOutcome),
});

describe('recordPendingFields (LLD §8.2 step 1)', () => {
  it('keeps an L1/L2 answer that stood in for a failed binding, by binding id', async () => {
    const pending: Record<string, PendingFields> = {};
    await recordPendingFields(router({ level: 'L1', staleBinding: 'product' }), pending, () => 5).runStep(aiStepFor(), '', {} as never);
    expect(pending).toEqual({ product: { values: { price: 19.99 }, level: 'L1', at: 5 } });
  });

  it('keeps nothing when the binding passed, the step failed, or the answer is not an object', async () => {
    const pending: Record<string, PendingFields> = {};
    await recordPendingFields(router({ level: 'L1' }), pending, () => 5).runStep(aiStepFor(), '', {} as never);
    await recordPendingFields(router({ level: 'L0', staleBinding: 'product' }), pending, () => 5).runStep(aiStepFor(), '', {} as never);
    await recordPendingFields(router({ ok: false, level: 'L1', staleBinding: 'product' } as never), pending, () => 5).runStep(aiStepFor(), '', {} as never);
    await recordPendingFields(router({ level: 'L2', staleBinding: 'product', value: 'text' } as never), pending, () => 5).runStep(aiStepFor(), '', {} as never);
    expect(pending).toEqual({});
  });
});
