// Demo Shop. v1 and v2 differ on purpose (LLD §13): v2 renames ids/classes, drops data-testid,
// changes labels ("Add to cart" -> "Add to basket", "Search" -> "Find products"), moves buttons, adds wrappers.
import { useState, type FormEvent } from 'react';
import { Link, Outlet, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BASE, useDemo } from '../demo-context';
import { PRODUCTS, money, productById, type Product } from '../data/shop';
import { addToCart, cartCount, cartTotal, placeOrder, removeFromCart, searchProducts, type CartLine } from '../state';

export function ShopLayout() {
  const { layout, state } = useDemo();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [notice, setNotice] = useState('');
  const query = params.get('q') ?? params.get('query') ?? '';
  const count = cartCount(state);

  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const q = String(data.get('q') ?? data.get('query') ?? '').trim();
    navigate(`/shop/search?q=${encodeURIComponent(q)}`);
  };
  const footer = (
    <footer className={layout === 'v1' ? 'site-footer' : 'storefront__foot'}>
      <p>Demo Shop is a test store. Nothing is sold or shipped.</p>
      <div className="account">
        <button type="button" onClick={() => setNotice('Account deletion is turned off in the demo.')}>
          Delete account
        </button>
        <span role="status">{notice}</span>
      </div>
    </footer>
  );

  if (layout === 'v1') {
    return (
      <div className="app shop shop-v1">
        <header className="site-header">
          <Link className="logo" to="/shop">Demo Shop</Link>
          <form className="search-form" role="search" action={`${BASE}/shop/search`} data-testid="search-form" onSubmit={onSearch}>
            <label htmlFor="search-input">Search products</label>
            <input id="search-input" name="q" type="search" placeholder="Search products" defaultValue={query} data-testid="search-input" />
            <button id="search-button" type="submit" data-testid="search-button">Search</button>
          </form>
          <Link id="cart-link" to="/shop/cart" data-testid="cart-link">Cart ({count})</Link>
        </header>
        <Outlet />
        {footer}
      </div>
    );
  }
  return (
    <div className="app storefront">
      <div className="topbar">
        <nav className="topbar__nav" aria-label="Shop">
          <Link className="topbar__cart" to="/shop/cart">Cart ({count})</Link>
        </nav>
        <div className="topbar__brand"><Link to="/shop">Demo Shop</Link></div>
        <div className="finder">
          <form className="finder__form" role="search" action={`${BASE}/shop/search`} onSubmit={onSearch}>
            <div className="finder__field">
              <label htmlFor="finder-q">Product search</label>
              <input id="finder-q" name="query" type="search" placeholder="Search products" defaultValue={query} />
            </div>
            <div className="finder__actions"><button className="finder__go" type="submit">Find products</button></div>
          </form>
        </div>
      </div>
      <Outlet />
      {footer}
    </div>
  );
}

export function ShopHome() {
  const { layout } = useDemo();
  const featured = PRODUCTS.slice(0, 4);
  if (layout === 'v1') {
    return (
      <main id="shop-home">
        <h1>Welcome to Demo Shop</h1>
        <p>Search for an item, or start with these:</p>
        <ul className="featured">
          {featured.map((p) => <li key={p.id}><Link to={`/shop/product/${p.id}`}>{p.name}</Link></li>)}
        </ul>
      </main>
    );
  }
  return (
    <main className="home">
      <div className="home__hero"><h1 className="home__title">Everyday things, delivered</h1></div>
      <div className="home__grid">
        {featured.map((p) => (
          <div className="home__card" key={p.id}><Link to={`/shop/product/${p.id}`}>{p.name}</Link></div>
        ))}
      </div>
    </main>
  );
}

export function ShopResults() {
  const { layout } = useDemo();
  const [params] = useSearchParams();
  const q = params.get('q') ?? params.get('query') ?? '';
  const results = searchProducts(q);

  if (layout === 'v1') {
    return (
      <main id="results">
        <h1>Results for "{q}"</h1>
        <p className="result-count">{results.length} results</p>
        <ul className="results" data-testid="results">
          {results.map((p) => (
            <li className="result" data-testid="result" key={p.id}>
              <Link className="result-title" data-testid="result-link" to={`/shop/product/${p.id}`}>{p.name}</Link>
              <span className="result-price">{money(p.price)}</span>
            </li>
          ))}
        </ul>
      </main>
    );
  }
  return (
    <main className="listing">
      <div className="listing__head">
        <h1 className="listing__title">Showing {results.length} {results.length === 1 ? 'match' : 'matches'} for "{q}"</h1>
      </div>
      <div className="grid">
        {results.map((p) => (
          <article className="tile" key={p.id}>
            <div className="tile__body">
              <h2 className="tile__name"><Link className="tile__link" to={`/shop/product/${p.id}`}>{p.name}</Link></h2>
              <div className="tile__meta">
                <span className="tile__price">{money(p.price)}</span>
                <span className="tile__stock">{p.inStock ? 'Available' : 'Sold out'}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}

export function ShopProduct() {
  const { layout, update } = useDemo();
  const { id = '' } = useParams();
  // Remember which product the message is for: the route element is reused across products.
  const [added, setAdded] = useState<{ id: string; text: string }>();
  const p = productById(id);
  if (!p) return <main><h1>Product not found</h1></main>;

  const add = () => {
    update((s) => addToCart(s, p.id));
    setAdded({ id: p.id, text: layout === 'v1' ? `Added to cart: ${p.name}` : `Added to basket: ${p.name}` });
  };
  const status = added?.id === p.id ? added.text : '';
  const notes = p.notes.length > 0 && (
    <section className={layout === 'v1' ? 'notes' : 'pdp__notes'} aria-label="Customer notes">
      <h2>Customer notes</h2>
      {p.notes.map((n) => <p key={n}>{n}</p>)}
    </section>
  );

  if (layout === 'v1') {
    return (
      <main id="product" data-testid="product">
        <h1 className="product-title">{p.name}</h1>
        <p className="product-price" data-testid="product-price">{money(p.price)}</p>
        <p className="stock" data-testid="stock">{p.inStock ? 'In stock' : 'Out of stock'}</p>
        <p className="description">{p.description}</p>
        <button id="add-to-cart" className="btn btn-primary" type="button" data-testid="add-to-cart" disabled={!p.inStock} onClick={add}>
          Add to cart
        </button>
        <p className="cart-status" role="status" data-testid="cart-status">{status}</p>
        {notes}
      </main>
    );
  }
  return (
    <main className="pdp">
      <div className="pdp__layout">
        <div className="pdp__buy">
          <div className="pdp__actions">
            <button className="cta cta--primary" type="button" disabled={!p.inStock} onClick={add}>Add to basket</button>
          </div>
          <div className="pdp__pricing">
            <span className="pdp__amount">{money(p.price)}</span>
            <span className="pdp__avail">{p.inStock ? 'Available' : 'Sold out'}</span>
          </div>
        </div>
        <div className="pdp__info">
          <h1 className="pdp__title">{p.name}</h1>
          <p className="pdp__desc">{p.description}</p>
        </div>
      </div>
      <p className="pdp__toast" role="status">{status}</p>
      {notes}
    </main>
  );
}

function lineItems(lines: CartLine[]) {
  return lines.flatMap((l) => {
    const p = productById(l.productId);
    return p ? [{ p, qty: l.qty, total: Math.round(p.price * 100 * l.qty) / 100 }] : [];
  });
}

export function ShopCart() {
  const { layout, state, update } = useDemo();
  const items = lineItems(state.cart);
  const remove = (p: Product) => update((s) => removeFromCart(s, p.id));
  const empty = items.length === 0;

  if (layout === 'v1') {
    return (
      <main id="cart" data-testid="cart">
        <h1>Your cart</h1>
        {empty ? <p className="empty">Your cart is empty.</p> : (
          <>
            <table className="cart-table" data-testid="cart-table">
              <thead><tr><th>Item</th><th>Qty</th><th>Total</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {items.map(({ p, qty, total }) => (
                  <tr className="cart-line" key={p.id}>
                    <td>{p.name}</td><td>{qty}</td><td>{money(total)}</td>
                    <td><button type="button" onClick={() => remove(p)} aria-label={`Remove ${p.name}`}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="subtotal" data-testid="subtotal">Subtotal: {money(cartTotal(state.cart))}</p>
            <Link id="checkout-link" className="btn btn-primary" to="/shop/checkout" data-testid="checkout-link">Proceed to checkout</Link>
          </>
        )}
      </main>
    );
  }
  return (
    <main className="basket">
      <div className="basket__head">
        <h1 className="basket__title">Your basket</h1>
        {!empty && <Link className="basket__go cta" to="/shop/checkout">Go to checkout</Link>}
      </div>
      {empty ? <p className="basket__empty">Nothing in your basket yet.</p> : (
        <div className="basket__body">
          <ul className="basket__lines">
            {items.map(({ p, qty, total }) => (
              <li className="basket__line" key={p.id}>
                <span className="basket__name">{p.name}</span> <span className="basket__qty">x{qty}</span>{' '}
                <span className="basket__total">{money(total)}</span>{' '}
                <button className="link-btn" type="button" onClick={() => remove(p)} aria-label={`Remove ${p.name}`}>Remove</button>
              </li>
            ))}
          </ul>
          <div className="basket__sum">Total {money(cartTotal(state.cart))}</div>
        </div>
      )}
    </main>
  );
}

export function ShopCheckout() {
  const { layout, state, update } = useDemo();
  const navigate = useNavigate();
  const items = lineItems(state.cart);
  const total = money(cartTotal(state.cart));

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    update((s) => placeOrder(s).state);
    navigate('/shop/order');
  };
  const address = (
    <div className={layout === 'v1' ? 'address' : 'co__address'}>
      <h2>Delivery address</h2>
      <p>Demo User, 12 Example Street, Sampletown</p>
      <h2>Payment</h2>
      <p>Pay on delivery (demo, no payment is taken)</p>
    </div>
  );
  const summary = (
    <div className={layout === 'v1' ? 'order-summary' : 'co__summary'}>
      <h2>Order summary</h2>
      <ul>{items.map(({ p, qty, total: t }) => <li key={p.id}>{p.name} x{qty}: {money(t)}</li>)}</ul>
      <p className={layout === 'v1' ? 'order-total' : 'co__total'}>Order total: {total}</p>
    </div>
  );

  if (items.length === 0) {
    return <main id="checkout"><h1>Checkout</h1><p>Your cart is empty. <Link to="/shop">Continue shopping</Link></p></main>;
  }
  if (layout === 'v1') {
    return (
      <main id="checkout" data-testid="checkout">
        <h1>Checkout</h1>
        <form id="checkout-form" action={`${BASE}/shop/order`} data-testid="checkout-form" onSubmit={onSubmit}>
          {address}
          {summary}
          <button id="place-order" className="btn btn-primary" type="submit" data-testid="place-order">Place order</button>
        </form>
      </main>
    );
  }
  return (
    <main className="co">
      <h1 className="co__title">Review and pay</h1>
      <form className="co__form" action={`${BASE}/shop/order`} onSubmit={onSubmit}>
        <div className="co__actions"><button className="co__submit cta cta--primary" type="submit">Place order</button></div>
        <div className="co__cols">{summary}{address}</div>
      </form>
    </main>
  );
}

export function ShopOrder() {
  const { layout, state } = useDemo();
  const order = state.orders[state.orders.length - 1];
  if (!order) return <main id="order"><h1>No order yet</h1><p><Link to="/shop">Back to the shop</Link></p></main>;
  const items = lineItems(order.lines);

  if (layout === 'v1') {
    return (
      <main id="order" data-testid="order-confirmation">
        <h1>Order {order.id} placed</h1>
        <p className="confirm-text">Thank you. Your order is confirmed.</p>
        <ul>{items.map(({ p, qty }) => <li key={p.id}>{p.name} x{qty}</li>)}</ul>
        <p className="order-total">Total paid on delivery: {money(order.total)}</p>
        <Link to="/shop">Continue shopping</Link>
      </main>
    );
  }
  return (
    <main className="thanks">
      <div className="thanks__card">
        <h1 className="thanks__title">Thanks! Order {order.id} is confirmed</h1>
        <ul className="thanks__items">{items.map(({ p, qty }) => <li key={p.id}>{qty} x {p.name}</li>)}</ul>
        <p className="thanks__total">To pay on delivery: {money(order.total)}</p>
        <Link to="/shop">Keep shopping</Link>
      </div>
    </main>
  );
}
