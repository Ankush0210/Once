import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Button, Card, diffLines, DiffView, EmptyState, formatPrice, ListingCard, PermissionList, PriceTag, Provenance,
  QuotaMeter, Rating, Screenshot, Skeleton, Stars, Toast, type ListingSummary,
} from '../src/index';

describe('Button', () => {
  it('defaults to type="button" and applies the variant', () => {
    render(<Button variant="primary">Install</Button>);
    const b = screen.getByRole('button', { name: 'Install' }) as HTMLButtonElement;
    expect(b.type).toBe('button');
    expect(b.className).toContain('once-btn--primary');
  });
});

describe('Card', () => {
  it('renders a heading at the requested level', () => {
    render(<Card title="Inputs" headingLevel={2}>body</Card>);
    expect(screen.getByRole('heading', { level: 2, name: 'Inputs' })).toBeTruthy();
  });
});

describe('PriceTag', () => {
  it('free and paid prices in minor units', () => {
    expect(formatPrice(0)).toBe('Free');
    expect(formatPrice(499)).toBe('$4.99');
    render(<PriceTag amount={1200} />);
    expect(screen.getByText('$12.00')).toBeTruthy();
  });
});

describe('Stars', () => {
  it('labels the average and the count', () => {
    render(<Stars rating={{ count: 4, sum: 17 }} />);
    expect(screen.getByRole('img', { name: '4.3 out of 5 stars, 4 ratings' })).toBeTruthy();
  });
  it('says when there are no ratings', () => {
    render(<Stars rating={{ count: 0, sum: 0 }} />);
    expect(screen.getByText('No ratings yet')).toBeTruthy();
  });
});

describe('Rating', () => {
  function Harness() {
    const [v, setV] = useState(0);
    return <Rating label="Your rating" value={v} onChange={setV} />;
  }
  it('is a labelled group of five radios that can be chosen by keyboard', () => {
    render(<Harness />);
    expect(screen.getByRole('group', { name: 'Your rating' })).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    fireEvent.click(screen.getByLabelText('4 stars'));
    expect((screen.getByLabelText('4 stars') as HTMLInputElement).checked).toBe(true);
    expect(document.querySelectorAll('.once-rating label.is-on')).toHaveLength(4);
  });
});

describe('PermissionList', () => {
  it('fills host lists from sites and url inputs', () => {
    render(<PermissionList permissions={['act.sites', 'net.fetch', 'notify']} sites={['http://localhost:5174/demo/shop/*']} urlInputs={[]} />);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      'Open and use these sites for you: http://localhost:5174/demo/shop/*',
      'Check these sites: the sites you enter',
      'Show notifications',
    ]);
  });
  it('says so when there are no permissions', () => {
    render(<PermissionList permissions={[]} />);
    expect(screen.getByText('No special permissions.')).toBeTruthy();
  });
});

describe('diffLines / DiffView', () => {
  it('computes an LCS line diff', () => {
    expect(diffLines('a\nb\nc', 'a\nc\nd')).toEqual([
      { op: 'same', text: 'a' },
      { op: 'del', text: 'b' },
      { op: 'same', text: 'c' },
      { op: 'add', text: 'd' },
    ]);
  });
  it('renders text markers for screen readers and a summary', () => {
    render(<DiffView label="Proposed fix" before={'{\n  "a": 1\n}'} after={'{\n  "a": 2\n}'} />);
    const list = screen.getByRole('list', { name: 'Proposed fix' });
    expect(list.textContent).toContain('Removed:');
    expect(list.textContent).toContain('Added:');
    expect(screen.getByText('1 line added, 1 removed')).toBeTruthy();
  });
  it('says when nothing changed', () => {
    render(<DiffView label="Fix" before="x" after="x" />);
    expect(screen.getByText('No changes')).toBeTruthy();
  });
});

describe('Provenance', () => {
  it('shows author, version, first published date, short hash and parent', () => {
    render(
      <Provenance authorName="Ada" version="1.2.0" contentHash={'ab'.repeat(32)} firstPublishedAt="2026-11-28T10:00:00Z" parent={{ id: 'page-watcher', version: '1.0.0' }} />,
    );
    const dl = document.querySelector('dl')!;
    expect(dl.textContent).toContain('Ada');
    expect(dl.textContent).toContain('1.2.0');
    expect(dl.textContent).toContain('Nov 28, 2026');
    expect(screen.getByText('abababababab').getAttribute('title')).toBe('ab'.repeat(32));
    expect(dl.textContent).toContain('page-watcher 1.0.0');
  });
});

describe('QuotaMeter', () => {
  it('shows what is left and exposes a labelled meter', () => {
    render(<QuotaMeter label="Cloud AI today" used={5} limit={20} />);
    const meter = screen.getByRole('meter', { name: 'Cloud AI today' }) as HTMLMeterElement;
    expect(meter.getAttribute('value')).toBe('5');
    expect(meter.getAttribute('max')).toBe('20');
    expect(screen.getByText('15 of 20 left')).toBeTruthy();
  });
  it('never shows a negative remainder', () => {
    render(<QuotaMeter label="Q" used={25} limit={20} />);
    expect(screen.getByText('0 of 20 left')).toBeTruthy();
  });
});

describe('Screenshot', () => {
  it('builds a data URL from an ImageRef and keeps the alt text', () => {
    render(<Screenshot image={{ mime: 'image/png', data: 'AAAA' }} alt="Cart page with 3 items" caption="Step 3" />);
    const img = screen.getByRole('img', { name: 'Cart page with 3 items' }) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByText('Step 3')).toBeTruthy();
  });
});

describe('Toast', () => {
  it('uses status for info and alert for errors, and can be dismissed', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<Toast onDismiss={onDismiss}>Saved</Toast>);
    expect(screen.getByRole('status').textContent).toContain('Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    rerender(<Toast tone="danger">Run failed</Toast>);
    expect(screen.getByRole('alert').textContent).toContain('Run failed');
  });
  it('dismisses itself after the timeout', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<Toast onDismiss={onDismiss} timeoutMs={3000}>Saved</Toast>);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('EmptyState and Skeleton', () => {
  it('EmptyState has a title, text and action', () => {
    render(<EmptyState title="No automations yet" action={<Button>Browse the store</Button>}>Install one to start.</EmptyState>);
    expect(screen.getByRole('heading', { name: 'No automations yet' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse the store' })).toBeTruthy();
  });
  it('Skeleton is hidden from assistive tech and announces a loading label', () => {
    const { container } = render(<Skeleton lines={3} label="Loading listings" />);
    expect(container.querySelectorAll('.once-skeleton[aria-hidden="true"]')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toBe('Loading listings');
  });
});

describe('ListingCard', () => {
  const listing: ListingSummary = {
    id: 'price-stock-alert', title: 'Price and stock alert', description: 'Tells you when a product is back or cheaper.',
    authorName: 'Once team', kind: 'watch', category: 'shopping', price: { amount: 0, currency: 'USD' },
    rating: { count: 2, sum: 9 }, badge: { levelShare: { L0: 0.9, L1: 0.1, L2: 0 } },
  };
  it('links the title and shows price, rating, kind and level share', () => {
    render(<ListingCard listing={listing} href="#/l/price-stock-alert" />);
    const article = screen.getByRole('article', { name: 'Price and stock alert' });
    expect(screen.getByRole('link', { name: 'Price and stock alert' }).getAttribute('href')).toBe('#/l/price-stock-alert');
    expect(article.textContent).toContain('Free');
    expect(article.textContent).toContain('Watch');
    expect(article.textContent).toContain('No model 90%');
    expect(screen.getByRole('img', { name: '4.5 out of 5 stars, 2 ratings' })).toBeTruthy();
  });
  it('shows "Not measured yet" without a badge', () => {
    render(<ListingCard listing={{ ...listing, badge: undefined }} href="#" />);
    expect(screen.getByText('Not measured yet')).toBeTruthy();
  });
});
