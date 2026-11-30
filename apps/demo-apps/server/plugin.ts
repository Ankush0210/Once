// Vite plugin serving the fetch-based demo pages locally at /demo-pages/* (the Hosting
// equivalent is the functions `demoPage`). State is in memory and resets when the server restarts.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { DEFAULT_DEMO_PAGE_STATE, isDemoPageName, mergeDemoPageState, render, type DemoPageState } from './pages';

export const DEMO_PAGES_PREFIX = '/demo-pages';
const MAX_BODY = 4096;

export interface DemoPagesResponse {
  status: number;
  contentType: string;
  body: string;
}

export interface DemoPagesHandler {
  // `path` is the part after /demo-pages, e.g. "/product" or "/__state"; `post` is a notice id (`?post=`).
  handle(method: string, path: string, body?: string, post?: string): DemoPagesResponse;
  state(): DemoPageState;
}

const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

/**
 * CORS for /__state, for local pages only: the control page (:5174) can then drive the pages the Once page (:5173)
 * and the extension read. Any other origin gets no CORS headers, so browsers keep blocking it.
 */
export function stateCors(origin: string | undefined): Record<string, string> {
  if (!origin || !LOCAL_ORIGIN.test(origin)) return { Vary: 'Origin' };
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
}

export function createDemoPagesHandler(initial: DemoPageState = DEFAULT_DEMO_PAGE_STATE): DemoPagesHandler {
  let state: DemoPageState = { ...initial };
  const json = (status: number, value: unknown): DemoPagesResponse => ({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(value),
  });

  return {
    state: () => ({ ...state }),
    handle(method, path, body = '', post) {
      const name = path.replace(/^\/+|\/+$/g, '');
      if (name === '__state') {
        if (method === 'GET') return json(200, state);
        if (method === 'OPTIONS') return { status: 204, contentType: 'text/plain; charset=utf-8', body: '' };
        if (method !== 'POST') return json(405, { error: 'use GET or POST' });
        let patch: unknown;
        try {
          patch = JSON.parse(body || '{}');
        } catch {
          return json(400, { error: 'body must be JSON' });
        }
        if (typeof patch === 'object' && patch !== null && (patch as { reset?: unknown }).reset === true) {
          state = { ...DEFAULT_DEMO_PAGE_STATE };
          return json(200, state);
        }
        const merged = mergeDemoPageState(state, patch);
        if (!merged.ok) return json(400, { error: merged.error });
        state = merged.state;
        return json(200, state);
      }
      if (!isDemoPageName(name)) return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Unknown demo page' };
      if (method !== 'GET' && method !== 'HEAD') return json(405, { error: 'use GET' });
      return { status: 200, contentType: 'text/html; charset=utf-8', body: render(name, state, post) };
    },
  };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      data += chunk;
      if (data.length > MAX_BODY) reject(new Error('body too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

export function demoPagesPlugin(): Plugin {
  const handler = createDemoPagesHandler();
  const middleware: Connect.NextHandleFunction = (req, res: ServerResponse, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== DEMO_PAGES_PREFIX && !url.pathname.startsWith(DEMO_PAGES_PREFIX + '/')) return next();
    const method = req.method ?? 'GET';
    (method === 'POST' ? readBody(req) : Promise.resolve(''))
      .then((body) => {
        const out = handler.handle(method, url.pathname.slice(DEMO_PAGES_PREFIX.length), body, url.searchParams.get('post') ?? undefined);
        res.statusCode = out.status;
        res.setHeader('Content-Type', out.contentType);
        res.setHeader('Cache-Control', 'no-store');
        if (url.pathname.replace(/\/+$/, '') === `${DEMO_PAGES_PREFIX}/__state`) {
          const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
          for (const [k, v] of Object.entries(stateCors(origin))) res.setHeader(k, v);
        }
        res.end(method === 'HEAD' || out.status === 204 ? undefined : out.body);
      })
      .catch(() => {
        res.statusCode = 413;
        res.end('Request body too large');
      });
  };
  return {
    name: 'once-demo-pages',
    // Added directly (not as a post hook) so it runs before Vite's base ("/demo/") handling.
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}
