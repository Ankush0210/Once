// @vitest-environment happy-dom
// Create tab "Try it" where every cloud send needs a fresh OK (the extension's side panel): the cloud checkbox is no
// standing consent there; each send is shown exactly first, and a no sends nothing.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Recipe } from '@once/spec';
import { CreateTab } from '../src/hybrid/components/CreateTab';
import { SAMPLE_BILLS } from '../src/hybrid/samples';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const recipe = {
  specVersion: 1, id: 'bill-due-date', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Bill to reminder', description: 'Pull the biller, amount and due date out of a pasted bill.',
  trigger: { type: 'manual' }, permissions: ['cloud.ai'],
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext', required: true, scope: 'run' }],
  steps: [{
    id: 'facts', kind: 'ai.extract', instruction: 'Extract who the bill is from, the amount due and the due date.', input: '{{inputs.billText}}',
    output: { type: 'object', properties: { biller: { type: 'string' }, amount: { type: 'number' }, dueDate: { type: 'string', format: 'date' } }, required: ['biller', 'amount', 'dueDate'] },
    route: 'local_first', checks: [{ type: 'grounded', fields: ['amount', 'dueDate'] }],
  }],
} as unknown as Recipe;

async function tryOnce(answer: boolean) {
  localStorage.setItem('once.hybrid.recipe', JSON.stringify(recipe));
  const w = demoWorld();
  // Nano's answer is not in the bill twice, so the router wants the cloud.
  w.device.setScript([{ json: { biller: 'Nobody', amount: 12345, dueDate: '2099-01-01' }, times: 2 }]);
  w.cloud.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
  const asked: string[] = [];
  const confirmCloud = vi.fn(async ({ preview }: { preview: string }) => { asked.push(preview); return answer; });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(
    <CreateTab deps={{ ...w.deps, askBeforeCloud: true, confirmCloud } as never} cloudReady nanoReady onSave={() => {}} onEntry={() => {}} />,
  ));
  const inputs = el.querySelector<HTMLTextAreaElement>('.o-create__try textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(inputs, SAMPLE_BILLS[0]!);
    inputs.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => { el.querySelector<HTMLInputElement>('.o-create__try input[type=checkbox]')!.click(); });
  const run = [...el.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Run on Nano'))!;
  await act(async () => { run.click(); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { w, asked, confirmCloud };
}

it('asks with exactly the text it would send, and sends only on yes', async () => {
  const yes = await tryOnce(true);
  expect(yes.asked).toHaveLength(1);
  expect(yes.w.cloud.calls.map((c) => c.prompt.userText)).toEqual(yes.asked);
  expect(yes.asked[0]).toContain('Northfield');
  act(() => root?.unmount());
  root = undefined;

  const no = await tryOnce(false);
  expect(no.confirmCloud).toHaveBeenCalledOnce();
  expect(no.w.cloud.calls).toEqual([]);
});
