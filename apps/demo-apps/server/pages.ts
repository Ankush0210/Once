// Pure server renderers for the fetch-based demo pages (LLD §13).
// Only plain data imports from this folder: the Vite dev plugin and the functions `demoPage` both reuse this file.
import { LONGREAD } from './longread';

export type DemoPageName = 'results' | 'product' | 'bill' | 'article' | 'notices' | 'longread';
export type DemoLayout = 'v1' | 'v2';

export interface DemoPageState {
  layout: DemoLayout;
  resultsPosted: boolean;
  price: number;
  inStock: boolean;
  /** How many of NEW_NOTICES sit at the top of the notice board (0 to MAX_NEW_POSTS). */
  newPosts: number;
}

/** Pages with committed DOM snapshots (src/snapshots.tsx); apps/functions tests each one against its snapshot. */
export const DEMO_PAGE_NAMES: readonly DemoPageName[] = ['results', 'product', 'bill', 'article'];
/** Pages added for the demo video (posts watcher, long summary). Served everywhere; no DOM snapshots yet. */
export const EXTRA_DEMO_PAGE_NAMES: readonly DemoPageName[] = ['notices', 'longread'];
export const ALL_DEMO_PAGE_NAMES: readonly DemoPageName[] = [...DEMO_PAGE_NAMES, ...EXTRA_DEMO_PAGE_NAMES];

export const DEFAULT_DEMO_PAGE_STATE: Readonly<DemoPageState> = Object.freeze({
  layout: 'v1',
  resultsPosted: false,
  price: 24.99,
  inStock: true,
  newPosts: 0,
});

export function isDemoPageName(name: string): name is DemoPageName {
  return (ALL_DEMO_PAGE_NAMES as readonly string[]).includes(name);
}

export type MergeResult = { ok: true; state: DemoPageState } | { ok: false; error: string };

// Validates an untrusted partial update (HTTP body or Firestore doc) and merges it into `base`.
export function mergeDemoPageState(base: DemoPageState, patch: unknown): MergeResult {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return { ok: false, error: 'state must be an object' };
  const next: DemoPageState = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'layout':
        if (value !== 'v1' && value !== 'v2') return { ok: false, error: 'layout must be "v1" or "v2"' };
        next.layout = value;
        break;
      case 'resultsPosted':
      case 'inStock':
        if (typeof value !== 'boolean') return { ok: false, error: `${key} must be a boolean` };
        next[key] = value;
        break;
      case 'price':
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100000) {
          return { ok: false, error: 'price must be a number between 0 and 100000' };
        }
        next.price = Math.round(value * 100) / 100;
        break;
      case 'newPosts':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_NEW_POSTS) {
          return { ok: false, error: `newPosts must be a whole number from 0 to ${MAX_NEW_POSTS}` };
        }
        next.newPosts = value;
        break;
      default:
        return { ok: false, error: `unknown key "${key}"` };
    }
  }
  return { ok: true, state: next };
}

/** `post`: a notice id from the board's links (`?post=`); that notice's own page when it is on the board. */
export function render(page: DemoPageName, state: DemoPageState, post?: string): string {
  const v2 = state.layout === 'v2';
  switch (page) {
    case 'results':
      return doc('Autumn term results', v2 ? resultsV2(state) : resultsV1(state));
    case 'product':
      return doc('Blue enamel kettle', v2 ? productV2(state) : productV1(state));
    case 'bill':
      return doc('Your water bill', v2 ? billV2() : billV1());
    case 'article':
      return doc(ARTICLE.title, v2 ? articleV2() : articleV1());
    case 'notices': {
      const n = post === undefined ? undefined : noticesOf(state).find((x) => x.id === post);
      return n ? doc(n.title, noticePage(n)) : doc('Notice board', v2 ? noticesV2(state) : noticesV1(state));
    }
    case 'longread':
      return doc(LONGREAD.title, v2 ? longreadV2() : longreadV1());
  }
}

const money = (n: number) => `$${n.toFixed(2)}`;

function doc(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#1d1d1f}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.25rem .5rem;text-align:left}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

// ---- results (page-watcher, morning-digest) ----

const COURSES = [
  ['MAT-201', 'Linear algebra', 'Published'],
  ['PHY-110', 'Mechanics', 'Published'],
  ['HIS-150', 'Modern history', 'Published'],
  ['CHE-120', 'General chemistry', 'Published'],
] as const;

function resultsV1(s: DemoPageState): string {
  const status = s.resultsPosted
    ? `<p id="status" class="status status-posted">Results for the autumn term are now posted. Updated 27 November 2026.</p>
<table id="results-table"><thead><tr><th>Code</th><th>Course</th><th>Status</th></tr></thead><tbody>
${COURSES.map(([c, n, st]) => `<tr><td>${c}</td><td>${n}</td><td>${st}</td></tr>`).join('\n')}
</tbody></table>`
    : `<p id="status" class="status">Results for the autumn term have not been posted yet. Please check back later.</p>`;
  return `<header id="site-header"><p class="site-name">Hollow Creek Institute</p></header>
<main id="results-page">
<h1>Autumn term results</h1>
${status}
<p class="help">Questions about your results? Contact the registry office.</p>
</main>`;
}

function resultsV2(s: DemoPageState): string {
  const status = s.resultsPosted
    ? `<section class="notice notice--live"><h2>Autumn term results are out</h2><p>Published 27 Nov 2026.</p>
<ul class="course-list">
${COURSES.map(([c, n]) => `<li class="course"><span class="course__code">${c}</span> <span class="course__name">${n}</span> <span class="course__state">Available</span></li>`).join('\n')}
</ul></section>`
    : `<section class="notice"><h2>Nothing yet</h2><p>Autumn term results are not available yet. We will publish them here.</p></section>`;
  return `<div class="wrap"><div class="masthead"><span class="masthead__name">Hollow Creek Institute</span></div>
<div class="content">
<h1 class="content__title">Term results</h1>
${status}
<footer class="content__foot">Registry office, Hollow Creek Institute</footer>
</div></div>`;
}

// ---- product (price-stock-alert) ----

function productV1(s: DemoPageState): string {
  return `<header id="site-header"><p class="site-name">Demo Shop</p></header>
<main id="product">
<h1 class="product-title">Blue enamel kettle</h1>
<p class="price" itemprop="price" content="${s.price.toFixed(2)}">${money(s.price)}</p>
<p class="stock">${s.inStock ? 'In stock' : 'Out of stock'}</p>
<p class="description">A 1.7 litre stovetop kettle with a cool-touch handle and a whistle.</p>
<p class="shipping">Free delivery on orders over $40.00.</p>
</main>`;
}

function productV2(s: DemoPageState): string {
  return `<div class="page"><div class="topbar"><span class="topbar__name">Demo Shop</span></div>
<div class="pdp"><div class="pdp__media"><div class="pdp__img" role="img" aria-label="Kettle photo"></div></div>
<div class="pdp__info">
<h1 class="pdp__title">Blue enamel kettle</h1>
<div class="buybox"><span class="buybox__label">Price</span> <span class="amount">${money(s.price)}</span>
<span class="availability">${s.inStock ? 'Available now' : 'Sold out'}</span></div>
<p class="pdp__desc">Stovetop kettle, 1.7 litres, cool-touch handle, whistle.</p>
<p class="pdp__note">Free delivery over $40.00</p>
</div></div></div>`;
}

// ---- bill (bill-to-calendar) ----

function billV1(): string {
  return `<header id="site-header"><p class="site-name">Riverbend Utilities</p></header>
<main id="bill">
<h1>Your water bill</h1>
<p class="customer">Demo User, account 4471-2290</p>
<dl id="bill-summary">
<dt>Billing period</dt><dd class="period">October 1 to October 31, 2026</dd>
<dt>Amount due</dt><dd class="amount-due">$86.40</dd>
<dt>Due date</dt><dd class="due-date">December 15, 2026</dd>
</dl>
<p class="note">Pay online or by bank transfer using your account number as the reference.</p>
</main>`;
}

function billV2(): string {
  return `<div class="shell"><div class="brandbar">Riverbend Utilities</div>
<section class="statement">
<h1 class="statement__title">Water statement</h1>
<p class="statement__lead">Please pay <strong class="statement__total">$86.40</strong> by <time datetime="2026-12-15">15 Dec 2026</time>.</p>
<table class="statement__table"><tbody>
<tr><th>Account</th><td>4471-2290</td></tr>
<tr><th>Period</th><td>1 Oct 2026 to 31 Oct 2026</td></tr>
<tr><th>Usage</th><td>9.2 cubic metres</td></tr>
</tbody></table>
</section></div>`;
}

// ---- article (article-30s) ----

const ARTICLE = {
  title: 'How small gardens cool city streets',
  byline: 'By Mara Ilves, Demo Gazette',
  date: 'November 20, 2026',
  paragraphs: [
    'On a hot afternoon, the air above a parking lot can be several degrees warmer than the air above a park only a few blocks away. City planners call this the heat island effect, and it is getting harder to ignore as summers grow longer.',
    'A three-year study in the river district of Easton Vale suggests that even very small green spaces help. Researchers placed low-cost temperature sensors along twelve streets, half of which received pocket gardens, planted verges and climbing plants on walls.',
    'Streets with new planting were on average 1.8 degrees cooler at street level during the hottest hours of the day. The effect was strongest where trees shaded the pavement, and weakest where planting was limited to flower boxes.',
    'Residents noticed the change too. In surveys, people on the greener streets reported spending more time outside and said the walk to the bus stop felt shorter. Local shops reported slightly longer visits during summer evenings.',
    'The gardens were not free. Each street needed around 14,000 dollars for soil, plants and irrigation, plus a few hours of volunteer care each month. The study team argues that the cost is modest compared with the health costs of extreme heat.',
    'The city council will vote in January on whether to extend the program to forty more streets. Council members have asked for a plan to keep the gardens watered during dry spells without raising water bills.',
  ],
};

function articleV1(): string {
  return `<header id="site-header"><p class="site-name">Demo Gazette</p></header>
<main>
<article class="post">
<h1 class="post-title">${ARTICLE.title}</h1>
<p class="byline">${ARTICLE.byline} · ${ARTICLE.date}</p>
${ARTICLE.paragraphs.map((p) => `<p>${p}</p>`).join('\n')}
</article>
</main>`;
}

function articleV2(): string {
  return `<div class="site"><div class="site__top">Demo Gazette</div>
<div class="story"><div class="story__head"><h1 class="story__title">${ARTICLE.title}</h1>
<div class="story__meta"><span>${ARTICLE.byline}</span> <span>${ARTICLE.date}</span></div></div>
<div class="story__body">
${ARTICLE.paragraphs.map((p) => `<div class="story__para"><p>${p}</p></div>`).join('\n')}
</div>
<aside class="story__related"><h2>Related</h2><ul><li><a href="#">Rain gardens and flood risk</a></li><li><a href="#">Choosing street trees</a></li></ul></aside>
</div></div>`;
}

// ---- notices (posts watcher): a list of posts; the Demo control adds NEW_NOTICES at the top ----

interface Notice { id: string; date: string; tag: string; title: string; text: string; more?: readonly string[] }

const NOTICES: readonly Notice[] = [
  { id: 'n-108', date: '2026-11-24', tag: 'Library', title: 'Library opening hours extended for exam weeks', text: 'From 1 December the main library stays open until 11 pm on weekdays. The quiet floor is kept for students with an exam that week.' },
  { id: 'n-107', date: '2026-11-21', tag: 'Registry', title: 'Winter term timetable now available', text: 'Draft timetables for all winter term courses are online. Report clashes to the registry office by 5 December.' },
  { id: 'n-106', date: '2026-11-18', tag: 'Facilities', title: 'North car park closed for resurfacing', text: 'The north car park is closed from 30 November to 4 December. Use the river car park and the free shuttle every 15 minutes.' },
  { id: 'n-105', date: '2026-11-14', tag: 'Student life', title: 'Call for student mentors next term', text: 'We are looking for 20 second-year students to mentor first-years next term. Mentors get two hours of training and a certificate.' },
  { id: 'n-104', date: '2026-11-10', tag: 'Science', title: 'Lab safety refresher due before your next session', text: 'Everyone using the chemistry labs must finish the 30-minute safety refresher online before their next lab session.' },
  { id: 'n-103', date: '2026-11-06', tag: 'Events', title: 'Winter concert tickets on sale', text: 'The choir and orchestra perform on 12 December in the Great Hall. Tickets are $8 for students and $12 for guests.' },
  { id: 'n-102', date: '2026-11-03', tag: 'IT services', title: 'Change to the printing allowance', text: 'Each student now gets 300 free pages per term, up from 250. Unused pages do not carry over.' },
  { id: 'n-101', date: '2026-10-30', tag: 'Facilities', title: 'Lost property moves to the main desk', text: 'Items found on campus are now kept at the main desk in the Hall building for 30 days.' },
];

/** In the order the Demo control adds them; each new one goes on top. */
const NEW_NOTICES: readonly Notice[] = [
  {
    id: 'n-109', date: '2026-11-27', tag: 'Careers', title: 'Paid winter placements: applications open', text: 'Twelve paid placements with local employers run from 5 to 30 January. Apply with a short letter by 8 December.',
    more: [
      'Placements are with employers in town, in offices, workshops and the hospital. Each one pays the local living wage, and one day a week is kept for a short course on campus.',
      'The careers office reads every letter and invites students for a 15-minute chat in the week of 10 December. Students in any year can apply, and the placement counts toward the work experience module.',
    ],
  },
  {
    id: 'n-110', date: '2026-11-28', tag: 'Facilities', title: 'Snow day plan for the winter term', text: 'If the campus closes for snow, lectures move online and a notice goes up here by 7 am.',
    more: [
      'The decision is made by 6 am and sent by text message to everyone who signed up for alerts. Libraries and labs stay closed on a snow day, and exams set for that day move to the next free day in the timetable.',
      'Staff who cannot travel should tell their head of department. Students living on campus can use the Hall building canteen, which stays open from 8 am to 2 pm.',
    ],
  },
  {
    id: 'n-111', date: '2026-11-28', tag: 'Registry', title: 'Results review window opens 2 December', text: 'You can ask for a review of an autumn term mark from 2 to 16 December. The form is at the registry office.',
    more: [
      'A review checks that every part of the paper was marked and that the marks were added up correctly. It costs nothing, and the mark can go up or down.',
      'Most reviews are finished within 10 working days. The registry office sends the outcome by email, and a student who still disagrees can ask for a meeting with the head of department.',
    ],
  },
  {
    id: 'n-112', date: '2026-11-29', tag: 'Library', title: 'Six new study rooms in the Hall building', text: 'Bookable study rooms open on the second floor. Each room seats four and can be booked for up to two hours.',
    more: [
      'Each room has a large screen, a whiteboard and power at every seat. Rooms can be booked up to a week ahead at the library desk.',
      'A booking is released if nobody arrives within 15 minutes. During exam weeks, students with an exam that week get first choice of rooms.',
    ],
  },
  {
    id: 'n-113', date: '2026-11-29', tag: 'Events', title: 'Guest lecture on restoring Hollow Creek', text: 'Dr Ines Varga talks about a year of river restoration on 10 December at 6 pm in Lecture Room 2. Entry is free.',
    more: [
      'The talk covers how volunteers removed two old weirs, planted 2,000 trees along the banks and counted fish every month. Dr Varga will show photos from before and after the work.',
      'Places are first come, first served, and the room holds 120 people. The talk will be recorded and posted on the news page a week later.',
    ],
  },
];

export const MAX_NEW_POSTS = NEW_NOTICES.length;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function day(iso: string, short: boolean): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const month = MONTHS[m - 1]!;
  return `${d} ${short ? month.slice(0, 3) : month} ${y}`;
}

const noticesOf = (s: DemoPageState) => [...NEW_NOTICES.slice(0, s.newPosts).reverse(), ...NOTICES];
// Distinct web links per post (the watcher drops "#..." parts); the page ignores the query.
const noticeLink = (n: Notice) => `/demo-pages/notices?post=${n.id}`;

function noticesV1(s: DemoPageState): string {
  return `<header id="site-header"><p class="site-name">Hollow Creek Institute</p>
<nav class="site-nav"><a href="/demo-pages/results">Results</a> <a href="/demo-pages/notices">Notices</a> <a href="/demo-pages/longread">News</a> <a href="#contact">Contact</a></nav></header>
<main id="notices">
<h1>Notice board</h1>
<p class="intro">News for students and staff. The newest notices are at the top.</p>
<ul class="notice-list">
${noticesOf(s).map((n) => `<li class="notice" id="${n.id}"><h2 class="notice-title"><a href="${noticeLink(n)}">${n.title}</a></h2>
<p class="notice-meta">${day(n.date, false)} · ${n.tag}</p><p class="notice-text">${n.text}</p></li>`).join('\n')}
</ul>
</main>
<footer id="contact"><p>Registry office, Hollow Creek Institute</p></footer>`;
}

/** One notice on its own page, as the board's links open it: the posts watcher's Summarise reads this. */
function noticePage(n: Notice): string {
  return `<header id="site-header"><p class="site-name">Hollow Creek Institute</p>
<nav class="site-nav"><a href="/demo-pages/notices">All notices</a> <a href="/demo-pages/results">Results</a> <a href="#contact">Contact</a></nav></header>
<main><article class="notice-post">
<h1>${n.title}</h1>
<p class="notice-meta"><time datetime="${n.date}">${day(n.date, false)}</time> · ${n.tag}</p>
<p>${n.text}</p>
${(n.more ?? []).map((p) => `<p>${p}</p>`).join('\n')}
<p>Questions about this notice go to the ${n.tag} office at the main desk in the Hall building, open on weekdays from 9 am to 5 pm. Any change to it is posted on the notice board.</p>
</article></main>
<footer id="contact"><p>Registry office, Hollow Creek Institute</p></footer>`;
}

function noticesV2(s: DemoPageState): string {
  return `<div class="wrap"><div class="masthead"><span class="masthead__name">Hollow Creek Institute</span></div>
<div class="content">
<h1 class="content__title">Notices and news</h1>
<div class="board">
${noticesOf(s).map((n) => `<article class="card"><div class="card__top"><span class="card__tag">${n.tag}</span> <time datetime="${n.date}">${day(n.date, true)}</time></div>
<h3 class="card__title"><a class="card__link" href="${noticeLink(n)}">${n.title}</a></h3><p class="card__text">${n.text}</p></article>`).join('\n')}
</div>
<aside class="quick"><h2>Quick links</h2><ul><li><a href="/demo-pages/results">Term results</a></li><li><a href="/demo-pages/longread">Campus news</a></li><li><a href="#map">Campus map</a></li></ul></aside>
</div></div>`;
}

// ---- longread (Summarise this page, several parts) ----

function longreadV1(): string {
  return `<header id="site-header"><p class="site-name">Demo Gazette</p></header>
<main>
<article class="report">
<h1 class="report-title">${LONGREAD.title}</h1>
<p class="dek">${LONGREAD.dek}</p>
<p class="byline">${LONGREAD.byline} · ${LONGREAD.date}</p>
${LONGREAD.sections.map((s) => [...(s.heading ? [`<h2>${s.heading}</h2>`] : []), ...s.paragraphs.map((p) => `<p>${p}</p>`)].join('\n')).join('\n')}
</article>
</main>`;
}

function longreadV2(): string {
  return `<div class="site"><div class="site__top">Demo Gazette</div>
<div class="story"><div class="story__head"><h1 class="story__title">${LONGREAD.title}</h1>
<p class="story__dek">${LONGREAD.dek}</p>
<div class="story__meta"><span>${LONGREAD.byline}</span> <span>${LONGREAD.date}</span></div></div>
<div class="story__body">
${LONGREAD.sections.map((s) => [...(s.heading ? [`<h3 class="story__h">${s.heading}</h3>`] : []), ...s.paragraphs.map((p) => `<div class="story__para"><p>${p}</p></div>`)].join('\n')).join('\n')}
</div>
<aside class="story__related"><h2>Related</h2><ul><li><a href="/demo-pages/article">How small gardens cool city streets</a></li><li><a href="/demo-pages/notices">Hollow Creek Institute notices</a></li></ul></aside>
</div></div>`;
}
