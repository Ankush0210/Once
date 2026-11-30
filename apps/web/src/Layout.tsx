import type { MouseEvent, ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useDeps } from './context';
import { SignInButton } from './SignIn';

/** Plain same-origin links (ListingCard renders <a href>) navigate in the SPA instead of reloading. */
function useLinkRouting() {
  const navigate = useNavigate();
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest?.('a[href]');
    if (!(a instanceof HTMLAnchorElement) || a.target || a.hasAttribute('download')) return;
    const href = a.getAttribute('href') ?? '';
    if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/demo')) return;
    e.preventDefault();
    navigate(href);
  };
}

export function Layout({ children }: { children: ReactNode }) {
  const { api } = useDeps();
  const onClick = useLinkRouting();
  return (
    <div className="web-app" onClick={onClick}>
      <a className="web-skip" href="#main">Skip to content</a>
      <header className="web-header">
        <NavLink to="/" className="web-brand">Once</NavLink>
        <nav aria-label="Main">
          <NavLink to="/" end>Store</NavLink>
          <NavLink to="/search">Search</NavLink>
          <NavLink to="/studio">Studio</NavLink>
        </nav>
        <SignInButton />
      </header>
      {api.emulators && <p className="web-local">Local mode: data from the Firebase emulators. Purchases are test mode only.</p>}
      <main id="main" tabIndex={-1} className="web-main">{children}</main>
      <footer className="web-footer">
        <p>Once runs automations on your device. Checkout is test mode: no money moves.</p>
      </footer>
    </div>
  );
}
