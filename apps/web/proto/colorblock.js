// Once landing prototype ("colorblock"). Vanilla JS: the hero tag, the run strip, the heal demo and the live ledger panel.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Decorative barcode on the price tag: fixed pattern, drawn in code.
  const code = document.getElementById('barcode');
  if (code) {
    const widths = [3, 1, 2, 1, 4, 1, 1, 3, 2, 1, 1, 2, 4, 1, 2, 1, 3, 1, 1, 2, 1, 4, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 4, 1, 2, 1, 1, 3, 2, 1, 2, 1, 3, 1, 1, 2, 4, 1, 2];
    let x = 0, svg = '';
    widths.forEach((w, i) => { if (i % 2 === 0) svg += `<rect x="${x}" y="0" width="${w * 2.2}" height="40" fill="#0b0b0c"/>`; x += w * 2.2; });
    code.setAttribute('viewBox', `0 0 ${x} 40`);
    code.innerHTML = svg;
  }

  // Run strip: one violet setup bar, many slate code runs, one teal heal. Illustration only (captioned on the page).
  const strip = document.getElementById('strip');
  function drawStrip() {
    if (!strip) return;
    const n = Math.max(22, Math.min(84, Math.floor(window.innerWidth / 16)));
    const heal = Math.round(n * 0.64);
    let html = '';
    for (let i = 0; i < n; i++) {
      const cls = i === 0 ? 'v' : i === heal ? 't' : '';
      html += `<i class="${cls}" style="--i:${i}"></i>`;
    }
    strip.innerHTML = html;
  }
  drawStrip();
  let lastW = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - lastW) > 80) { lastW = window.innerWidth; drawStrip(); } });

  // Reveal on scroll.
  const targets = document.querySelectorAll('.strip, [data-reveal]');
  if ('IntersectionObserver' in window && !reduced) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { threshold: 0.2 });
    targets.forEach((t) => io.observe(t));
  } else {
    targets.forEach((t) => t.classList.add('is-in'));
  }

  // The tag's schedule: a real 2-minute countdown from page load; the tag twitches when a "check" comes round.
  const cd = document.getElementById('countdown');
  const tag = document.getElementById('tag');
  if (cd) {
    const period = 120;
    const start = Date.now();
    setInterval(() => {
      const left = period - (Math.floor((Date.now() - start) / 1000) % period);
      cd.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      if (left === period && tag && !reduced) {
        tag.classList.remove('is-tick'); void tag.offsetWidth; tag.classList.add('is-tick');
      }
    }, 1000);
  }

  // Heal demo: fail → Nano reads → healed, looping while on screen.
  const healEl = document.getElementById('healDemo');
  if (healEl) {
    if (reduced) { healEl.dataset.step = '3'; }
    else {
      let step = 0, timer = 0;
      const hold = [900, 1600, 2200, 3200];
      const next = () => { step = (step + 1) % 4; healEl.dataset.step = String(step); timer = setTimeout(next, hold[step]); };
      const io = new IntersectionObserver(([e]) => {
        clearTimeout(timer);
        if (e.isIntersecting) timer = setTimeout(next, 500);
      }, { threshold: 0.3 });
      io.observe(healEl);
    }
  }

  // Live ledger: the same localStorage key the app writes (once.ledger.v1). Untrusted input: validated, rendered as text.
  const body = document.getElementById('liveBody');
  const LEVEL = { L0: ['No model', 'l0'], L1: ['On device', 'l1'], L2: ['Cloud', 'l2'] };
  function readLedger() {
    try {
      const v = JSON.parse(localStorage.getItem('once.ledger.v1') || '[]');
      if (!Array.isArray(v)) return [];
      return v.filter((e) => e && typeof e === 'object' && typeof e.at === 'number' && e.level in LEVEL);
    } catch { return []; }
  }
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; };
  function ago(ms) {
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
  }
  function renderLedger() {
    if (!body) return;
    const rows = readLedger();
    body.replaceChildren();
    if (!rows.length) {
      body.append(
        el('p', 'live__empty-n', '0'),
        el('p', 'live__empty-h', 'runs in this browser yet.'),
        el('p', 'live__empty-t', 'Install the price alert in the app. Every run lands in the same ledger this panel reads: its level, its reason, and for cloud runs the exact text that was sent.'),
      );
      const a = el('a', 'btn btn--yellow', 'Launch the app ');
      a.href = '/hybrid.html';
      a.append(Object.assign(el('span', '', '→'), { ariaHidden: 'true' }));
      body.append(a);
      return;
    }
    const count = { L0: 0, L1: 0, L2: 0 };
    rows.forEach((r) => { count[r.level]++; });
    const stats = el('div', 'stats');
    [['Runs', rows.length, ''], ['No model', count.L0, 's-l0'], ['On device', count.L1, 's-l1'], ['Cloud', count.L2, 's-l2']].forEach(([label, n, cls]) => {
      const d = el('div', cls); d.append(el('b', '', n), el('span', '', label)); stats.append(d);
    });
    const share = el('div', 'share');
    share.setAttribute('role', 'img');
    share.setAttribute('aria-label', `Runs by level in this browser: ${count.L0} no model, ${count.L1} on device, ${count.L2} cloud`);
    ['L0', 'L1', 'L2'].forEach((k) => { if (count[k]) { const i = el('i', k.toLowerCase()); i.style.width = `${(count[k] / rows.length) * 100}%`; share.append(i); } });
    const list = el('ol', 'rows');
    rows.slice(-6).reverse().forEach((r) => {
      const [name, cls] = LEVEL[r.level];
      const li = el('li', r.ok === false ? 'bad' : '');
      li.append(el('span', `badge badge--${cls}`, name));
      li.append(el('span', 'what', `${r.automation || 'Run'} · ${r.step || 'run'} · ${ago(r.at)}`));
      if (r.reason) li.append(el('span', 'why', r.reason));
      if (typeof r.sent === 'string' && r.sent) {
        const d = el('details'); d.append(el('summary', '', 'What was sent to the cloud'), el('pre', '', r.sent)); li.append(d);
      }
      list.append(li);
    });
    body.append(stats, share, list);
  }
  renderLedger();
  window.addEventListener('storage', (e) => { if (e.key === 'once.ledger.v1') renderLedger(); });
})();
