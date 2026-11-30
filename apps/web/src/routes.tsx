// Web store routes (LLD §15). main.tsx wraps these in a BrowserRouter; tests use a MemoryRouter.
import { Link, Route, Routes } from 'react-router-dom';
import { GalleryPage } from '@once/ui';
import { DepsProvider, type AppDeps } from './context';
import { Layout } from './Layout';
import { Admin } from './pages/Admin';
import { Checkout } from './pages/Checkout';
import { Home } from './pages/Home';
import { GetExtension, Install } from './pages/Install';
import { Listing } from './pages/Listing';
import { Profile } from './pages/Profile';
import { Search } from './pages/Search';
import { Studio } from './pages/Studio';

// React Router v7 behaviour, opted in to keep v6 quiet about it.
export const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

function NotFound() {
  return (
    <>
      <h1>Page not found</h1>
      <p><Link to="/">Back to the store</Link></p>
    </>
  );
}

export function AppRoutes({ deps }: { deps: AppDeps }) {
  return (
    <DepsProvider deps={deps}>
      <Layout>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/search" element={<Search />} />
          <Route path="/l/:id" element={<Listing />} />
          <Route path="/u/:uid" element={<Profile />} />
          <Route path="/checkout/:id" element={<Checkout />} />
          <Route path="/install/:id" element={<Install />} />
          <Route path="/get-extension" element={<GetExtension />} />
          <Route path="/studio" element={<Studio />} />
          <Route path="/admin" element={<Admin />} />
          {deps.env.dev && <Route path="/ui" element={<GalleryPage />} />}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Layout>
    </DepsProvider>
  );
}
