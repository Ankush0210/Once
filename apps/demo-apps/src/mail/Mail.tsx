// Demo Mail: inbox list and message view, v1/v2 layouts (LLD §13).
import { Link, Outlet, useParams } from 'react-router-dom';
import { useDemo } from '../demo-context';
import { MESSAGES, messageById } from '../data/mail';

export function MailLayout() {
  const { layout } = useDemo();
  if (layout === 'v1') {
    return (
      <div className="app mail mail-v1">
        <header className="site-header">
          <Link className="logo" to="/mail">Demo Mail</Link>
          <span className="account">demo.user@example.com</span>
        </header>
        <Outlet />
      </div>
    );
  }
  return (
    <div className="app mailbox">
      <div className="mailbox__bar">
        <nav className="mailbox__nav" aria-label="Folders"><Link to="/mail">All mail</Link></nav>
        <span className="mailbox__brand">Demo Mail</span>
        <span className="mailbox__user">demo.user@example.com</span>
      </div>
      <Outlet />
    </div>
  );
}

export function MailInbox() {
  const { layout } = useDemo();
  if (layout === 'v1') {
    return (
      <main id="inbox">
        <h1>Inbox</h1>
        <table className="inbox" data-testid="inbox">
          <thead><tr><th>From</th><th>Subject</th><th>Date</th></tr></thead>
          <tbody>
            {MESSAGES.map((m) => (
              <tr className="inbox-row" data-testid="inbox-row" key={m.id}>
                <td className="from">{m.from}</td>
                <td className="subject"><Link to={`/mail/message/${m.id}`} data-testid="message-link">{m.subject}</Link></td>
                <td className="date">{m.date}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    );
  }
  return (
    <main className="threads-view">
      <div className="threads-view__head"><h1>All mail</h1></div>
      <ul className="threads">
        {MESSAGES.map((m) => (
          <li className="thread" key={m.id}>
            <Link className="thread__link" to={`/mail/message/${m.id}`}>
              <span className="thread__subject">{m.subject}</span>{' '}
              <span className="thread__from">{m.from}</span>{' '}
              <span className="thread__date">{m.date}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

export function MailMessage() {
  const { layout } = useDemo();
  const { id = '' } = useParams();
  const m = messageById(id);
  if (!m) return <main><h1>Message not found</h1><Link to="/mail">Back to inbox</Link></main>;

  if (layout === 'v1') {
    return (
      <main id="message-view">
        <article id="message" data-testid="message">
          <h1 className="subject" data-testid="message-subject">{m.subject}</h1>
          <p className="from">From: {m.from} &lt;{m.fromAddress}&gt;</p>
          <p className="date">Date: {m.date}</p>
          <div className="body" data-testid="message-body">{m.body.map((line) => <p key={line}>{line}</p>)}</div>
        </article>
        <Link to="/mail">Back to inbox</Link>
      </main>
    );
  }
  return (
    <main className="reader">
      <div className="reader__tools"><Link className="reader__back" to="/mail">All mail</Link></div>
      <div className="reader__card">
        <div className="reader__head">
          <h2 className="reader__subject">{m.subject}</h2>
          <div className="reader__meta">
            <span>Sender: {m.from} ({m.fromAddress})</span> <span>Received {m.date}</span>
          </div>
        </div>
        <div className="reader__body">{m.body.map((line) => <div className="reader__line" key={line}><p>{line}</p></div>)}</div>
      </div>
    </main>
  );
}
