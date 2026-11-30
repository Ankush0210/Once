// Demo Portal: tickets form, statements with CSV download, optional sign-in (LLD §13).
import { useState, type FormEvent } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BASE, useDemo } from '../demo-context';
import { STATEMENTS, TICKET_CATEGORIES, TICKET_PRIORITIES, statementCsvHref } from '../data/portal';
import { money } from '../data/shop';
import { isSignedIn, submitTicket } from '../state';

export function PortalLayout() {
  const { layout, state, update } = useDemo();
  const signedIn = isSignedIn(state);
  const who = signedIn ? 'Signed in as Demo User' : 'Not signed in';
  const signOut = state.requireSignIn && state.signedIn && (
    <button type="button" onClick={() => update((s) => ({ ...s, signedIn: false }))}>Sign out</button>
  );

  if (layout === 'v1') {
    return (
      <div className="app portal portal-v1">
        <header className="site-header">
          <Link className="logo" to="/portal">Demo Portal</Link>
          <nav aria-label="Portal">
            <Link id="nav-tickets" to="/portal/tickets" data-testid="nav-tickets">Tickets</Link>{' '}
            <Link id="nav-statements" to="/portal/statements" data-testid="nav-statements">Statements</Link>
          </nav>
          <span className="who" data-testid="who">{who}</span> {signOut}
        </header>
        <Outlet />
      </div>
    );
  }
  return (
    <div className="app console">
      <div className="console__bar">
        <span className="console__brand">Demo Portal</span>
        <span className="console__who">{who}</span> {signOut}
      </div>
      <div className="console__body">
        <aside className="console__side">
          <nav className="console__nav" aria-label="Sections">
            <ul>
              <li><Link className="console__link" to="/portal/statements">Statements</Link></li>
              <li><Link className="console__link" to="/portal/tickets">Support tickets</Link></li>
            </ul>
          </nav>
        </aside>
        <Outlet />
      </div>
    </div>
  );
}

export function RequireSignIn() {
  const { state } = useDemo();
  const location = useLocation();
  if (isSignedIn(state)) return <Outlet />;
  return <Navigate to={`/portal/signin?next=${encodeURIComponent(location.pathname)}`} replace />;
}

export function PortalTickets() {
  const { layout, state, update } = useDemo();
  const [created, setCreated] = useState('');

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const d = new FormData(form);
    const get = (...names: string[]) => String(names.map((n) => d.get(n)).find((v) => v != null) ?? '').trim();
    const title = get('title', 'summary');
    if (!title) {
      setCreated('Please enter a title.');
      return;
    }
    const fields = { title, category: get('category', 'type'), priority: get('priority', 'urgency'), description: get('description', 'details') };
    const { ticket } = submitTicket(state, fields);
    update((s) => submitTicket(s, fields).state);
    form.reset();
    setCreated(`Ticket ${ticket.id} submitted.`);
  };
  const list = state.tickets.length > 0 && (
    <section className={layout === 'v1' ? 'my-tickets' : 'requests'} aria-label="Your tickets">
      <h2>{layout === 'v1' ? 'Your tickets' : 'Open requests'}</h2>
      <ul>{state.tickets.map((t) => <li key={t.id}>{t.id}: {t.title} ({t.priority})</li>)}</ul>
    </section>
  );
  const action = `${BASE}/portal/tickets`;

  if (layout === 'v1') {
    return (
      <main id="tickets">
        <h1>New ticket</h1>
        <form id="ticket-form" action={action} data-testid="ticket-form" onSubmit={onSubmit}>
          <p><label htmlFor="ticket-title">Title</label><br />
            <input id="ticket-title" name="title" type="text" data-testid="ticket-title" /></p>
          <p><label htmlFor="ticket-category">Category</label><br />
            <select id="ticket-category" name="category" data-testid="ticket-category" defaultValue="Hardware">
              {TICKET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select></p>
          <p><label htmlFor="ticket-priority">Priority</label><br />
            <select id="ticket-priority" name="priority" data-testid="ticket-priority" defaultValue="Normal">
              {TICKET_PRIORITIES.map((c) => <option key={c}>{c}</option>)}
            </select></p>
          <p><label htmlFor="ticket-description">Description</label><br />
            <textarea id="ticket-description" name="description" rows={5} data-testid="ticket-description" /></p>
          <button id="submit-ticket" className="btn btn-primary" type="submit" data-testid="submit-ticket">Submit</button>
        </form>
        <p className="form-status" role="status" data-testid="ticket-status">{created}</p>
        {list}
      </main>
    );
  }
  return (
    <main className="console__main">
      <div className="panel">
        <h1 className="panel__title">Request support</h1>
        <form className="req-form" action={action} onSubmit={onSubmit}>
          <fieldset className="req-form__group">
            <legend>What is the problem?</legend>
            <div className="field"><label htmlFor="req-summary">Summary</label>
              <input id="req-summary" name="summary" type="text" /></div>
            <div className="field"><label htmlFor="req-details">Details</label>
              <textarea id="req-details" name="details" rows={5} /></div>
          </fieldset>
          <fieldset className="req-form__group">
            <legend>Routing</legend>
            <div className="field"><label htmlFor="req-type">Type</label>
              <select id="req-type" name="type" defaultValue="Hardware">{TICKET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div className="field"><label htmlFor="req-urgency">Urgency</label>
              <select id="req-urgency" name="urgency" defaultValue="Normal">{TICKET_PRIORITIES.map((c) => <option key={c}>{c}</option>)}</select></div>
          </fieldset>
          <div className="req-form__actions"><button className="cta cta--primary" type="submit">Submit request</button></div>
        </form>
        <p className="panel__status" role="status">{created}</p>
        {list}
      </div>
    </main>
  );
}

export function PortalStatements() {
  const { layout } = useDemo();
  if (layout === 'v1') {
    return (
      <main id="statements">
        <h1>Statements</h1>
        <table className="statements" data-testid="statements">
          <thead><tr><th>Period</th><th>Issued</th><th>Amount</th><th>File</th></tr></thead>
          <tbody>
            {STATEMENTS.map((s) => (
              <tr className="statement-row" data-testid="statement-row" key={s.id}>
                <td className="period">{s.period}</td>
                <td className="issued">{s.issued}</td>
                <td className="amount">{money(s.amount)}</td>
                <td><a href={statementCsvHref(s)} download={`${s.id}.csv`} data-testid="download-csv">Download CSV</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    );
  }
  const [latest, ...older] = STATEMENTS;
  return (
    <main className="console__main">
      <div className="panel">
        <h1 className="panel__title">Billing documents</h1>
        {latest && (
          <div className="doc doc--latest">
            <h2 className="doc__label">Latest statement</h2>
            <p className="doc__meta"><span className="doc__amount">{money(latest.amount)}</span> issued <span className="doc__date">{latest.issued}</span> for {latest.period}</p>
            <a className="doc__get" href={statementCsvHref(latest)} download={`${latest.id}.csv`}>Export CSV</a>
          </div>
        )}
        <ul className="docs">
          {older.map((s) => (
            <li className="doc" key={s.id}>
              <span className="doc__period">{s.period}</span> <span className="doc__amount">{money(s.amount)}</span>{' '}
              <span className="doc__date">{s.issued}</span>{' '}
              <a className="doc__get" href={statementCsvHref(s)} download={`${s.id}.csv`}>Export CSV</a>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

export function PortalSignIn() {
  const { layout, update } = useDemo();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState('');

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    // Any non-empty values work: this is a test page, nothing is checked or stored.
    if (!String(d.get('username') ?? '').trim() || !String(d.get('password') ?? '')) {
      setError('Enter your email and password.');
      return;
    }
    update((s) => ({ ...s, signedIn: true }));
    const next = params.get('next') ?? '';
    navigate(next.startsWith('/portal') ? next : '/portal/tickets');
  };
  const action = `${BASE}/portal/signin`;

  if (layout === 'v1') {
    return (
      <main id="signin">
        <h1>Sign in</h1>
        <form id="signin-form" action={action} method="post" data-testid="signin-form" onSubmit={onSubmit}>
          <p><label htmlFor="signin-email">Email</label><br />
            <input id="signin-email" name="username" type="email" autoComplete="username" data-testid="signin-email" /></p>
          <p><label htmlFor="signin-password">Password</label><br />
            <input id="signin-password" name="password" type="password" autoComplete="current-password" data-testid="signin-password" /></p>
          <button id="signin-submit" className="btn btn-primary" type="submit" data-testid="signin-submit">Sign in</button>
        </form>
        <p role="alert">{error}</p>
      </main>
    );
  }
  return (
    <main className="console__main">
      <div className="panel panel--narrow">
        <h1 className="panel__title">Welcome back</h1>
        <form className="login" action={action} method="post" onSubmit={onSubmit}>
          <div className="field"><label htmlFor="login-user">Work email</label>
            <input id="login-user" name="username" type="email" autoComplete="username" /></div>
          <div className="field"><label htmlFor="login-pass">Password</label>
            <input id="login-pass" name="password" type="password" autoComplete="current-password" /></div>
          <div className="login__actions"><button className="cta cta--primary" type="submit">Log in</button></div>
        </form>
        <p role="alert">{error}</p>
      </div>
    </main>
  );
}
