import { AIStepSchema, type AIStep } from '@once/spec';

/** A valid AI step; overrides are checked by the real schema so tests can't drift from the spec. */
export function aiStep(over: Partial<AIStep> = {}): AIStep {
  return AIStepSchema.parse({
    id: 'facts',
    kind: 'ai.extract',
    instruction: 'Extract the current price as a number and whether the item is in stock.',
    input: '{{steps.page.text}}',
    output: { type: 'object', properties: { price: { type: 'number' }, inStock: { type: 'boolean' } }, required: ['price', 'inStock'] },
    route: 'local_first',
    checks: [],
    ...over,
  });
}
