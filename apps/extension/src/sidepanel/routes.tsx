// Side panel routes (LLD §11.7), hash-routed. Every page is imported by name from pages/.
// Studio draft tabs and the dashboard get StudioServices from the app services (studio-b pages need them).
import type { ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, Route, Routes, useParams } from 'react-router-dom';
import { EmptyState } from '@once/ui';
import { Activity } from './pages/activity/Activity';
import { Inbox } from './pages/activity/Inbox';
import { Admin } from './pages/admin/Admin';
import { Dashboard } from './pages/dashboard/Dashboard';
import { Eval } from './pages/eval/Eval';
import { Install } from './pages/install/Install';
import { Library } from './pages/library/Library';
import { LibraryDetail } from './pages/library/LibraryDetail';
import { Profile } from './pages/profile/Profile';
import { Settings } from './pages/settings/Settings';
import { Checkout } from './pages/store/Checkout';
import { Home } from './pages/store/Home';
import { Listing } from './pages/store/Listing';
import { Search } from './pages/store/Search';
import { Build } from './pages/studio/Build';
import { Debug } from './pages/studio/Debug';
import { Drafts } from './pages/studio/Drafts';
import { Editor } from './pages/studio/Editor';
import { Json } from './pages/studio/Json';
import { Publish } from './pages/studio/Publish';
import { Tests } from './pages/studio/Tests';
import { useServices } from './state/services';
import { StudioServicesProvider } from './state/studio-test-services';

/** Studio tabs, in order: `#/studio/:draftId/<path>`. */
export const STUDIO_TABS = [
  { path: 'build', label: 'Build' },
  { path: 'edit', label: 'Edit' },
  { path: 'json', label: 'JSON' },
  { path: 'tests', label: 'Tests' },
  { path: 'debug', label: 'Debug' },
  { path: 'publish', label: 'Publish' },
] as const;

/** Provides StudioServices, or explains why the Studio can't start. */
function StudioGate({ children }: { children: ReactNode }) {
  const { studio, studioReason } = useServices();
  if (!studio) {
    return (
      <section className="sp-page">
        <h1>Studio</h1>
        <EmptyState title="Studio is unavailable">{studioReason ?? 'Studio services are not set up in this build.'}</EmptyState>
      </section>
    );
  }
  return <StudioServicesProvider value={studio}>{children}</StudioServicesProvider>;
}

function StudioLayout() {
  const { draftId } = useParams();
  return (
    <div className="sp-studio">
      <p className="sp-crumbs"><Link to="/studio">Drafts</Link> <span aria-hidden="true">/</span> <span>{draftId}</span></p>
      <nav aria-label="Studio" className="sp-tabs">
        <ul>
          {STUDIO_TABS.map((t) => <li key={t.path}><NavLink to={t.path}>{t.label}</NavLink></li>)}
        </ul>
      </nav>
      <Outlet />
    </div>
  );
}

function NotFound() {
  return (
    <section className="sp-page">
      <h1>Page not found</h1>
      <EmptyState title="Nothing here" action={<Link to="/store">Go to the store</Link>}>This link doesn&apos;t match a page.</EmptyState>
    </section>
  );
}

export function AppRoutes() {
  const { devPages } = useServices();
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/store" replace />} />
      <Route path="/store" element={<Home />} />
      <Route path="/store/search" element={<Search />} />
      <Route path="/store/l/:id" element={<Listing />} />
      <Route path="/store/buy/:id" element={<Checkout />} />
      <Route path="/install/:id" element={<Install />} />
      <Route path="/library" element={<Library />} />
      <Route path="/library/:id" element={<LibraryDetail />} />
      <Route path="/activity" element={<Activity />} />
      <Route path="/inbox" element={<Inbox />} />
      <Route path="/studio" element={<Drafts />} />
      <Route path="/studio/:draftId" element={<StudioGate><StudioLayout /></StudioGate>}>
        <Route index element={<Navigate to="build" replace />} />
        <Route path="build" element={<Build />} />
        <Route path="edit" element={<Editor />} />
        <Route path="json" element={<Json />} />
        <Route path="tests" element={<Tests />} />
        <Route path="debug" element={<Debug />} />
        <Route path="publish" element={<Publish />} />
      </Route>
      <Route path="/dashboard" element={<StudioGate><Dashboard /></StudioGate>} />
      <Route path="/profile/:uid" element={<Profile />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/admin" element={<Admin />} />
      {devPages && <Route path="/eval" element={<Eval />} />}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
