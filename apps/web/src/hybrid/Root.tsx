// /hybrid.html: the marketing site by default, the app at #/app (so a video can cut straight to it).
// Only the current view is mounted. On a switch, focus moves to the new view's main heading.
import { useEffect, useRef, useState } from 'react';
import { App } from './App';
import type { AppDeps } from './app-deps';
import type { AppHost } from './platform/types';
import { Site } from './marketing/Site';

export type Route = 'site' | 'app';
export const routeOf = (hash: string): Route => (hash === '#/app' || hash.startsWith('#/app/') ? 'app' : 'site');

const TITLE: Record<Route, string> = { site: 'Once · set up once, runs on your device', app: 'Once · app' };
const HEADING: Record<Route, string> = { site: '#s-hero-h', app: '#o-app-title' };

export function Root({ deps, host }: { deps: AppDeps; host?: AppHost }) {
  const [route, setRoute] = useState<Route>(() => routeOf(location.hash));
  const shown = useRef(route);

  useEffect(() => {
    const on = () => setRoute(routeOf(location.hash));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    document.title = TITLE[route];
    if (shown.current === route) return; // first render (and React's dev double-run) keeps focus where it is
    shown.current = route;
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>(HEADING[route])?.focus({ preventScroll: true });
  }, [route]);

  return route === 'app' ? <App deps={deps} {...(host && { host })} /> : <Site />;
}
