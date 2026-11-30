// "Allow Once to read this page on <host>?" (opened by ASK_SITE, sw/read-page.ts). chrome.permissions.request needs a
// click in an extension page, so it happens here, as the first call in the Allow handler. Chrome grants the whole site,
// so the page the person saw is also remembered (readSites): Once reads only the pages allowed here. Plain DOM: the
// page is tiny.
import { ALLOW_LOCALHOST } from '../shared/env';
import { hostOf, readTarget, rememberPage } from '../shared/site-access';

type Perms = Pick<typeof chrome.permissions, 'request' | 'contains'>;
type Remember = (origin: string, url: string, hadSite: boolean) => Promise<unknown>;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export function renderSiteAccess(
  root: HTMLElement, search: string, perms: Perms = chrome.permissions, local = ALLOW_LOCALHOST, close = () => window.close(),
  remember: Remember = rememberPage,
): void {
  const t = readTarget(new URLSearchParams(search).get('url') ?? '', local);
  root.replaceChildren();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  if (!t.ok) {
    const h = el('h1', { tabIndex: -1 }, 'Once cannot ask for this page');
    root.append(h, el('p', {}, 'The request did not name one https page. Nothing was changed.'), el('button', { type: 'button', onclick: close }, 'Close'));
    h.focus();
    return;
  }
  const { origin: site, url } = t;
  const host = hostOf(site);
  // Known before the click, so the click's first call is still the request.
  let hadSite = false;
  void perms.contains({ origins: [site] }).then((v) => { hadSite = v; }, () => {});
  const status = el('p', { className: 'status', id: 'status' });
  status.setAttribute('role', 'status');
  const allow = el('button', { type: 'button', className: 'primary' }, 'Allow');
  const notNow = el('button', { type: 'button', onclick: close }, 'Not now');
  allow.setAttribute('aria-describedby', 'what');
  allow.onclick = () => {
    // First call in the click, before any await, so Chrome sees the gesture.
    const asked = perms.request({ origins: [site] });
    allow.disabled = true;
    void asked.then(async (ok) => {
      if (ok) {
        await remember(site, url, hadSite);
        status.textContent = `Allowed. Once can now read this page on ${host}. You can close this window; setup goes on in the Once page.`;
        notNow.textContent = 'Close';
        setTimeout(close, 1500);
      } else {
        status.textContent = `Not allowed. Once will not read ${host}. Nothing was changed.`;
        allow.disabled = false;
      }
    }).catch(() => {
      status.textContent = 'Chrome could not ask. Try again from the Once page.';
      allow.disabled = false;
    });
  };
  document.title = `Allow Once to read this page on ${host}?`;
  root.append(
    el('h1', {}, 'Allow Once to read this page on ', el('strong', {}, host), '?'),
    el('p', { className: 'page' }, el('code', {}, url)),
    el('div', { id: 'what' },
      el('p', {}, 'Once will use this access only to read this product page for your price checks, in this browser.'),
      el('ul', {},
        el('li', {}, 'It reads the page without your sign-in first. Only if the site shows a check for robots does it read the page again with your signed-in session, as you would see it.'),
        el('li', {}, 'What it reads is passed to the Once page, and parts of it go to cloud AI only if you agree there. Your cookies and passwords are never read or sent.'),
        el('li', {}, `Chrome will say Once can "read and change" ${host}: that is how Chrome names site access. Once does not click, type or buy there for price checks.`),
        el('li', {}, 'You can remove this at any time in chrome://extensions: Once, Details, Site access.'),
      )),
    status,
    el('div', { className: 'actions' }, notNow, allow),
  );
  allow.focus();
}
