import { render } from '@testing-library/react';
import { RecipeSchema } from '@once/spec';
import { describe, expect, it } from 'vitest';
import shopJson from '../../spec/test/fixtures/shop-reorder.json';
import priceJson from '../../spec/test/fixtures/price-stock-alert.json';
import { diagramSteps, StepDiagram } from '../src/index';

const shop = RecipeSchema.parse(shopJson);
const price = RecipeSchema.parse(priceJson);

describe('diagramSteps', () => {
  it('act recipe: the click on the commit target asks first, the others act or read', () => {
    const steps = diagramSteps(shop);
    expect(steps.map((s) => s.id)).toEqual(['open', 'find', 'toCart', 'review', 'order']);
    expect(steps.map((s) => s.risk)).toEqual(['read', 'interact', 'interact', 'read', 'commit']);
    expect(steps.every((s) => s.level === 'L0')).toBe(true);
  });

  it('watch recipe: code steps are "code", compiled AI steps expect L0, nothing acts', () => {
    const steps = diagramSteps(price);
    for (const s of steps) {
      const src = price.steps.find((p) => p.id === s.id)!;
      if (src.kind.startsWith('code.')) expect(s.level).toBe('code');
      if ('compile' in src && src.compile) expect(s.level).toBe('L0');
      expect(s.risk).toBe('read');
    }
  });

  it('measured levels override the expected ones', () => {
    const first = price.steps[0]!.id;
    expect(diagramSteps(price, { [first]: 'L2' })[0]!.level).toBe('L2');
  });

  it('maps AI routes to their expected level', () => {
    const steps = diagramSteps({
      steps: [
        { id: 'a', kind: 'ai.summarize', instruction: 'x', input: '{{inputs.t}}', output: { type: 'string' }, route: 'local_first', checks: [] },
        { id: 'b', kind: 'ai.summarize', instruction: 'x', input: '{{inputs.t}}', output: { type: 'string' }, route: 'cloud_only', checks: [] },
      ],
    });
    expect(steps.map((s) => s.level)).toEqual(['L1', 'L2']);
  });
});

describe('StepDiagram', () => {
  it('renders one box per step with level and risk text, and an accessible summary', () => {
    const { container } = render(<StepDiagram steps={diagramSteps(shop)} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('role')).toBe('img');
    const label = svg.getAttribute('aria-label')!;
    expect(label).toMatch(new RegExp(`^${shop.steps.length} steps`));
    expect(label).toContain('Asks first');
    expect(svg.querySelectorAll('.once-steps__box').length).toBe(shop.steps.length);
    expect(svg.textContent).toContain('No model');
    expect(svg.textContent).toContain('Asks first');
  });

  it('shows each level label for mixed levels', () => {
    const { container } = render(
      <StepDiagram
        steps={[
          { id: 'read', kind: 'code.read_page', level: 'code', risk: 'read' },
          { id: 'sum', kind: 'ai.summarize', level: 'L1', risk: 'read' },
          { id: 'reply', kind: 'ai.rewrite', level: 'L2', risk: 'read' },
          { id: 'send', kind: 'act.click', level: 'L0', risk: 'commit', label: 'Send the reply' },
        ]}
      />,
    );
    const text = container.querySelector('svg')!.textContent!;
    for (const t of ['No model', 'On device', 'Cloud', 'Read', 'Asks first', 'Send the reply']) expect(text).toContain(t);
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toContain('4. Send the reply: No model, Asks first');
  });

  it('empty list shows a text message instead of an empty picture', () => {
    const { container } = render(<StepDiagram steps={[]} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.textContent).toBe('No steps yet.');
  });
});
