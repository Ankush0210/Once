import { describe, expect, it } from 'vitest';
import { builtPrompt, cloudCaller } from '../src/call';
import { makeDeps } from './helpers';

const OUT = { type: 'object', properties: { a: { type: 'string' } } } as const;

describe('cloudCaller consent (LLD §14.6)', () => {
  it('asks again for every new payload, and once for retries of the same payload', async () => {
    const { deps, cloud, asked } = makeDeps([{ json: { a: 'x' } }]);
    const ask = cloudCaller(deps, 'draft', 'Draft a recipe');
    await ask(builtPrompt(['sys', 'first'], 'first'), OUT);
    await ask(builtPrompt(['sys', 'repair note', 'first'], 'first'), OUT);
    await ask(builtPrompt(['sys', 'second'], 'second'), OUT);
    expect(asked.map((a) => a.preview)).toEqual(['first', 'second']);
    expect(cloud.calls.map((c) => c.prompt.userText)).toEqual(['first', 'first', 'second']);
  });

  it('a declined new payload is never sent', async () => {
    const answers = [true, false];
    const { deps, cloud } = makeDeps([{ json: { a: 'x' } }], { consent: async () => answers.shift() ?? false });
    const ask = cloudCaller(deps, 'draft', 'Draft a recipe');
    expect((await ask(builtPrompt(['first'], 'first'), OUT)).ok).toBe(true);
    expect(await ask(builtPrompt(['second'], 'second'), OUT)).toMatchObject({ ok: false, error: { code: 'CONSENT_DECLINED' } });
    expect(cloud.calls).toHaveLength(1);
  });
});
