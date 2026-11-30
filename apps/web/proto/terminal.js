// Once landing prototype ("terminal"): the hero run log, the counter, the ledger table and the scroll reveals.
// Data: this browser's Activity ledger (localStorage once.ledger.v1, written by /hybrid.html) when it has real runs;
// otherwise the demo fixture's sample runs, labeled as samples everywhere they appear.
(function () {
  'use strict';
  var MIN = 60000;
  var isStatic = /[?&]static=1/.test(location.search);
  var reduce = isStatic || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // The demo fixture's seeded runs (apps/web/src/hybrid/fixture.ts), oldest first. `ago` is minutes before now.
  var SETUP_SENT = 'Page: Blue enamel kettle (localhost:5173)\nCandidates (id|role|name|region|near):\n' +
    'c1|generic|$24.99|main|near:Blue enamel kettle In stock A 1.7 litre stovetop kettle with\n' +
    'c2|generic|In stock|main|near:Blue enamel kettle $24.99 A 1.7 litre stovetop kettle with a\n' +
    'c3|generic|A 1.7 litre stovetop kettle with a cool-touch handle and a whistle.|main|near:Blue enamel kettle $24.99 In stock Free delivery on orders o\n' +
    'c4|generic|Free delivery on orders over $40.00.|main|near:Blue enamel kettle $24.99 In stock A 1.7 litre stovetop kett';
  var DESC = 'When I paste the text of a bill, pull out who it is from, the amount due as a number, the currency code and the due date as YYYY-MM-DD, so I can add a reminder to my calendar. Only use values that appear in the bill.';
  var BUILD_SENT = DESC + '\n---\n' + DESC;
  var SAMPLE = [
    { ago: 58, automation: 'Price drop alert', step: 'setup', level: 'L2', ms: null, ok: true, calls: { L1: 0, L2: 1 }, reason: '4 candidate lines → cloud picked c1 → code built the rule → live test passed', sent: SETUP_SENT },
    { ago: 41, automation: 'Results posted watcher', step: 'check', level: 'L0', ms: 38, ok: true, reason: 'first look saved' },
    { ago: 38, automation: 'Price drop alert', step: 'check', level: 'L0', ms: 46, ok: true, reason: 'price rule passed → alert sent' },
    { ago: 35, automation: 'Results posted watcher', step: 'check', level: 'L0', ms: 31, ok: true, reason: 'page unchanged → no model needed' },
    { ago: 32, automation: 'Bill to calendar reminder', step: 'extract', level: 'L1', ms: 1840, ok: true, reason: 'Gemini Nano answered → grounded check passed' },
    { ago: 29, automation: 'Price drop alert', step: 'check', level: 'L0', ms: 42, ok: true, reason: 'price rule passed → already alerted for this drop' },
    { ago: 26, automation: 'Results posted watcher', step: 'decide', level: 'L1', ms: 2310, ok: true, reason: 'page changed (1 lines added, 1 removed) → Nano decided: not meaningful' },
    { ago: 22, automation: 'Results posted watcher', step: 'check', level: 'L0', ms: 15, ok: false, reason: 'could not load the page (the server answered 503)' },
    { ago: 18, automation: 'Bill to reminder', step: 'build', level: 'L2', ms: 21400, ok: true, calls: { L1: 0, L2: 2 }, reason: 'gemini-3.5-flash planned and drafted in 2 cloud calls; the validator checked it', sent: BUILD_SENT },
    { ago: 14, automation: 'Bill to reminder', step: 'try', level: 'L1', ms: 1610, ok: true, reason: 'Gemini Nano answered → grounded check passed' },
    { ago: 11, automation: 'Price drop alert', step: 'check', level: 'L0', ms: 40, ok: true, reason: 'price rule passed → already alerted for this drop' },
    { ago: 7, automation: 'Results posted watcher', step: 'check', level: 'L0', ms: 29, ok: true, reason: 'page unchanged → no model needed' },
    { ago: 4, automation: 'Price drop alert', step: 'heal', level: 'L1', ms: 2650, ok: true, reason: 'price rule failed (the saved line moved) → Nano re-located the price → healed' },
    { ago: 1, automation: 'Results posted watcher', step: 'check', level: 'L0', ms: 27, ok: true, reason: 'page unchanged → no model needed' },
  ];

  var LABEL = { L0: 'No model', L1: 'Nano', L2: 'Cloud' };

  function callsOf(e) {
    if (e.calls && typeof e.calls.L1 === 'number') return { L1: e.calls.L1, L2: e.calls.L2 || 0 };
    return { L1: e.level === 'L1' ? 1 : 0, L2: e.level === 'L2' ? 1 : 0 };
  }

  // ---------- data source ----------
  function loadReal() {
    try {
      var raw = JSON.parse(localStorage.getItem('once.ledger.v1') || '[]');
      if (!Array.isArray(raw)) return null;
      var ok = raw.filter(function (e) { return e && typeof e.at === 'number' && /^L[012]$/.test(e.level) && typeof e.automation === 'string'; });
      // Rows the dev fixture seeded are samples, not this person's runs.
      if (ok.some(function (e) { return /^fx-/.test(String(e.installId)); })) return null;
      return ok.length >= 3 ? ok.sort(function (a, b) { return a.at - b.at; }) : null;
    } catch { return null; }
  }
  var real = loadReal();
  var now = Date.now();
  var entries = real || SAMPLE.map(function (s) { var e = Object.assign({}, s); e.at = now - s.ago * MIN; return e; });
  var isReal = !!real;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function clock(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function hm(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function ms(v) { return typeof v === 'number' ? v.toLocaleString('en-US') : '—'; }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function tag(level) { return el('span', 'tag tag-' + level, LABEL[level]); }

  // ---------- hero: run log + counter ----------
  var lines = document.getElementById('log-lines');
  var src = document.getElementById('log-src');
  var num = document.getElementById('ctr-num');
  var lvl = document.getElementById('ctr-level');
  var tallyEl = document.getElementById('ctr-tally');
  var pauseBtn = document.getElementById('log-pause');
  src.textContent = isReal ? 'This browser’s Activity ledger · ' + entries.length + ' runs' : 'Sample replay · demo fixture runs, not real ones';

  var MAX_LINES = 7;
  var cursor = 0, loopShift = 0, seen = { runs: 0, none: 0 };
  var span = entries.length > 1 ? entries[entries.length - 1].at - entries[0].at + 2 * MIN : MIN;

  function lineFor(e, at) {
    var li = el('li', 'log-line' + (e.ok === false ? ' fail' : ''));
    li.appendChild(el('span', 't', clock(at)));
    var lv = el('span', 'lv'); lv.appendChild(tag(e.level)); li.appendChild(lv);
    li.appendChild(el('span', 'au', e.automation));
    li.appendChild(el('span', 'st', e.step || ''));
    li.appendChild(el('span', typeof e.ms === 'number' ? 'ms' : 'ms nil', typeof e.ms === 'number' ? ms(e.ms) : ''));
    li.appendChild(el('span', 'why', e.reason || e.result || ''));
    return li;
  }

  function setCounter(e) {
    var c = callsOf(e), n = c.L1 + c.L2;
    num.textContent = String(n);
    num.dataset.level = e.level;
    if (!reduce) { num.classList.remove('bump'); void num.offsetWidth; num.classList.add('bump'); }
    lvl.textContent = '';
    lvl.appendChild(tag(e.level));
    var why = e.level === 'L0' ? (e.ok === false ? 'the page did not load; no model was asked' : 'plain code checked the rule')
      : e.level === 'L1' ? 'Gemini Nano, on this device'
        : (c.L2 === 1 ? '1 cloud call' : c.L2 + ' cloud calls') + ', logged word for word';
    lvl.appendChild(el('span', null, e.automation + ' · ' + why));
    seen.runs++; if (n === 0) seen.none++;
    tallyEl.innerHTML = '';
    tallyEl.appendChild(document.createTextNode(isReal ? 'This browser so far: ' : 'This replay so far: '));
    tallyEl.appendChild(el('b', null, seen.none + ' of ' + seen.runs));
    tallyEl.appendChild(document.createTextNode(' runs used no model'));
  }

  function push(animate) {
    var e = entries[cursor];
    var at = e.at + loopShift;
    var li = lineFor(e, at);
    var prev = lines.querySelector('.new'); if (prev) prev.classList.remove('new');
    if (animate) li.classList.add('new');
    lines.insertBefore(li, lines.firstChild);
    while (lines.children.length > MAX_LINES) lines.removeChild(lines.lastChild);
    setCounter(e);
    cursor++;
    if (cursor >= entries.length) { cursor = 0; loopShift += span; }
  }

  // Start a few lines in, so the first screen already reads as a feed and the counter starts on a no-model run.
  var start = Math.min(entries.length, 6);
  for (var i = 0; i < start; i++) push(false);
  var top = lines.firstChild; if (top) top.classList.add('new');

  var timer = null, paused = false;
  function tickLog() { push(true); }
  function play() { if (!timer && !reduce) timer = setInterval(tickLog, 2200); }
  function stop() { clearInterval(timer); timer = null; }
  pauseBtn.addEventListener('click', function () {
    paused = !paused; pauseBtn.setAttribute('aria-pressed', String(paused)); pauseBtn.textContent = paused ? 'Play' : 'Pause';
    if (paused) stop(); else play();
  });
  if (reduce) { pauseBtn.hidden = true; } else play();
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else if (!paused) play(); });

  // ---------- ticker: duplicate for a seamless loop ----------
  var track = document.getElementById('ticker');
  if (track) track.innerHTML += track.innerHTML;

  // ---------- 01: bar strip ----------
  var bars = document.getElementById('bars');
  var count = window.innerWidth < 640 ? 30 : 64;
  var nanoAt = [Math.round(count * 0.38), Math.round(count * 0.74)];
  for (var b = 0; b < count; b++) {
    var bar = el('span', 'bar-i' + (b === 0 ? ' L2' : nanoAt.indexOf(b) >= 0 ? ' L1' : ''));
    bar.style.transitionDelay = (b * 14) + 'ms';
    bars.appendChild(bar);
  }

  // ---------- 04: ledger table + tally ----------
  var table = document.getElementById('ledger-table');
  var shown = entries.slice(-14).reverse();
  shown.forEach(function (e, idx) {
    var row = el('div', 'lg-row' + (e.ok === false ? ' fail' : '') + (e.level === 'L2' ? ' cloud' : ''));
    row.setAttribute('role', 'row');
    function cell(cls, content) { var c = el('span', cls); c.setAttribute('role', 'cell'); if (typeof content === 'string') c.textContent = content; else c.appendChild(content); row.appendChild(c); return c; }
    cell('t', hm(e.at));
    cell('auto', e.automation + (e.step ? ' · ' + e.step : ''));
    cell('lvl', tag(e.level));
    cell('ms', ms(e.ms));
    cell('why', (e.ok === false ? 'Failed: ' : '') + (e.reason || e.result || ''));
    if (e.level === 'L2' && e.sent) {
      var id = 'sent-' + idx;
      var btn = el('button', 'sent-btn', 'What was sent to the cloud');
      btn.type = 'button'; btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', id);
      cell('sent', btn);
      var box = el('div', 'sent-box'); box.id = id; box.hidden = true; box.setAttribute('role', 'cell');
      box.appendChild(el('span', 'sent-k', 'Sent to Gemini in the cloud, exactly'));
      box.appendChild(document.createTextNode(e.sent));
      btn.addEventListener('click', function () { var open = box.hidden; box.hidden = !open; btn.setAttribute('aria-expanded', String(open)); btn.textContent = open ? 'Hide what was sent' : 'What was sent to the cloud'; });
      row.appendChild(box);
    } else {
      cell('sent nothing', 'nothing');
    }
    table.appendChild(row);
  });
  // Open the first cloud row so the screenshot and the first glance show the exact text.
  var firstBtn = table.querySelector('.sent-btn'); if (firstBtn) firstBtn.click();

  var t = { runs: entries.length, none: 0, nano: 0, cloud: 0 };
  entries.forEach(function (e) { var c = callsOf(e); if (c.L1 + c.L2 === 0) t.none++; t.nano += c.L1; t.cloud += c.L2; });
  var tally = document.getElementById('tally');
  [['Runs', t.runs, ''], ['With no model', t.none, 'acid'], ['Gemini Nano calls', t.nano, ''], ['Cloud calls', t.cloud, '']].forEach(function (k) {
    var d = el('div'); d.appendChild(el('span', 'k', k[0])); d.appendChild(el('span', 'v ' + k[2], String(k[1]))); tally.appendChild(d);
  });
  document.getElementById('tally-src').textContent = isReal
    ? 'On this device, this browser: counted from the Activity ledger the app keeps here.'
    : 'Sample replay from the demo fixture, not real runs. Launch the app and these numbers come from your own ledger.';

  // ---------- reveals ----------
  var strip = document.getElementById('strip');
  var seq = document.getElementById('seq');
  var term = document.getElementById('term');
  var typeTarget = document.getElementById('type-target');
  var outs = Array.prototype.slice.call(document.querySelectorAll('#t-out li'));

  function runTerm() {
    var text = typeTarget.getAttribute('data-text');
    if (reduce) { typeTarget.textContent = text; outs.forEach(function (li) { li.classList.add('on'); }); return; }
    var n = 0;
    var iv = setInterval(function () {
      n += 3; typeTarget.textContent = text.slice(0, n);
      if (n >= text.length) {
        clearInterval(iv);
        outs.forEach(function (li, k) { setTimeout(function () { li.classList.add('on'); }, 350 + k * 450); });
      }
    }, 16);
  }

  var fired = new WeakSet();
  function reveal(node) {
    if (fired.has(node)) return; fired.add(node);
    if (node === term) runTerm(); else node.classList.add('on');
  }
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (list) {
      list.forEach(function (x) { if (x.isIntersecting) { reveal(x.target); io.unobserve(x.target); } });
    }, { threshold: 0.3 });
    [strip, seq, term].forEach(function (n) { io.observe(n); });
  } else {
    [strip, seq, term].forEach(reveal);
  }
  // For full-page captures: ?static=1 shows every reveal at once.
})();
