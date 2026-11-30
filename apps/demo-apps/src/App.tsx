import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Control } from './control/Control';
import { useDemo } from './demo-context';
import { MailInbox, MailLayout, MailMessage } from './mail/Mail';
import { PortalLayout, PortalSignIn, PortalStatements, PortalTickets, RequireSignIn } from './portal/Portal';
import { ShopCart, ShopCheckout, ShopHome, ShopLayout, ShopOrder, ShopProduct, ShopResults } from './shop/Shop';

// React Router v7 behaviour, opted in to keep v6 quiet about it.
export const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

function Home() {
  const { layout } = useDemo();
  return (
    <main id="home" className="app home-index">
      <h1>Once demo apps</h1>
      <p>Invented apps for testing automations. Current layout: {layout}.</p>
      <ul>
        <li><Link to="/shop">Demo Shop</Link></li>
        <li><Link to="/mail">Demo Mail</Link></li>
        <li><Link to="/portal">Demo Portal</Link></li>
        <li><Link to="/control">Demo control</Link></li>
      </ul>
    </main>
  );
}

// Paths are relative to the router basename "/demo".
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/control" element={<Control />} />
      <Route path="/shop" element={<ShopLayout />}>
        <Route index element={<ShopHome />} />
        <Route path="search" element={<ShopResults />} />
        <Route path="product/:id" element={<ShopProduct />} />
        <Route path="cart" element={<ShopCart />} />
        <Route path="checkout" element={<ShopCheckout />} />
        <Route path="order" element={<ShopOrder />} />
      </Route>
      <Route path="/mail" element={<MailLayout />}>
        <Route index element={<MailInbox />} />
        <Route path="message/:id" element={<MailMessage />} />
      </Route>
      <Route path="/portal" element={<PortalLayout />}>
        <Route path="signin" element={<PortalSignIn />} />
        <Route element={<RequireSignIn />}>
          <Route index element={<Navigate to="/portal/tickets" replace />} />
          <Route path="tickets" element={<PortalTickets />} />
          <Route path="statements" element={<PortalStatements />} />
        </Route>
      </Route>
      <Route path="*" element={<main className="app"><h1>Page not found</h1><Link to="/">All demo apps</Link></main>} />
    </Routes>
  );
}
