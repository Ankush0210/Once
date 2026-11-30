// Builds static HTML snapshots of key demo pages for FakeTabDriver (packages/runtime/src/testing/dom-snapshots).
// Regenerate with: UPDATE_DOM_SNAPSHOTS=1 pnpm --filter @once/demo-apps test
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { AppRoutes, ROUTER_FUTURE } from './App';
import { BASE, DemoProvider } from './demo-context';
import { DEFAULT_DEMO_PAGE_STATE, render, type DemoPageName } from '../server/pages';
import { defaultState, placeOrder, type DemoState, type Layout } from './state';

export const DEMO_ORIGIN = 'http://localhost:5174';

export interface SnapshotMeta {
  name: string; // `<app>-<page>-<layout>`, also the file name without ".html"
  app: 'shop' | 'mail' | 'portal' | 'pages';
  page: string;
  layout: Layout;
  url: string;
}

const withCart = (): DemoState => ({ ...defaultState(), cart: [{ productId: 'kettle', qty: 1 }, { productId: 'coffee', qty: 2 }] });

const APP_PAGES: { app: SnapshotMeta['app']; page: string; path: string; title: string; state?: () => DemoState }[] = [
  { app: 'shop', page: 'search', path: '/shop', title: 'Demo Shop' },
  { app: 'shop', page: 'results', path: '/shop/search?q=kettle', title: 'Demo Shop: results' },
  { app: 'shop', page: 'product', path: '/shop/product/kettle', title: 'Demo Shop: Blue enamel kettle' },
  { app: 'shop', page: 'cart', path: '/shop/cart', title: 'Demo Shop: cart', state: withCart },
  { app: 'shop', page: 'checkout', path: '/shop/checkout', title: 'Demo Shop: checkout', state: withCart },
  { app: 'shop', page: 'confirmation', path: '/shop/order', title: 'Demo Shop: order placed', state: () => placeOrder(withCart()).state },
  { app: 'mail', page: 'inbox', path: '/mail', title: 'Demo Mail' },
  { app: 'mail', page: 'message', path: '/mail/message/m-1005', title: 'Demo Mail: message' },
  { app: 'portal', page: 'tickets', path: '/portal/tickets', title: 'Demo Portal: tickets' },
  { app: 'portal', page: 'statements', path: '/portal/statements', title: 'Demo Portal: statements' },
  { app: 'portal', page: 'signin', path: '/portal/signin', title: 'Demo Portal: sign in' },
];

const DEMO_PAGES: DemoPageName[] = ['results', 'product', 'bill', 'article'];

function appHtml(path: string, layout: Layout, state: DemoState, title: string): string {
  const body = renderToStaticMarkup(
    <DemoProvider layout={layout} state={state}>
      <StaticRouter basename={BASE} location={BASE + path} future={ROUTER_FUTURE}>
        <AppRoutes />
      </StaticRouter>
    </DemoProvider>,
  );
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n</head>\n<body>\n<div id="root">${body}</div>\n</body>\n</html>\n`;
}

export function buildSnapshots(): { meta: SnapshotMeta; html: string }[] {
  const out: { meta: SnapshotMeta; html: string }[] = [];
  for (const layout of ['v1', 'v2'] as const) {
    for (const p of APP_PAGES) {
      const meta: SnapshotMeta = { name: `${p.app}-${p.page}-${layout}`, app: p.app, page: p.page, layout, url: DEMO_ORIGIN + BASE + p.path };
      out.push({ meta, html: appHtml(p.path, layout, (p.state ?? defaultState)(), p.title) });
    }
    for (const page of DEMO_PAGES) {
      const meta: SnapshotMeta = { name: `pages-${page}-${layout}`, app: 'pages', page, layout, url: `${DEMO_ORIGIN}/demo-pages/${page}` };
      out.push({ meta, html: render(page, { ...DEFAULT_DEMO_PAGE_STATE, layout }) });
    }
  }
  return out;
}
