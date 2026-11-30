// Once / poster prototype. Vanilla JS: fitted type, scroll reveals, the self-heal sequence, and the live ledger
// read from this browser's localStorage (the same key the app writes). Nothing is sent anywhere.
(function () {
  'use strict';
  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var still = reduce || /[?&]still=1\b/.test(location.search);
  root.classList.add('js');
  if (still) root.classList.add('still');
  var mobile = function () { return window.matchMedia('(max-width: 720px)').matches; };

  /* ---------- fitted display type ---------- */
  function fitTo(el, measureEl, target) {
    // Iterate: system fonts can track differently by size, so one linear step is not exact.
    var fs = 100;
    for (var i = 0; i < 4; i++) {
      el.style.fontSize = fs + 'px';
      var w = measureEl.getBoundingClientRect().width;
      if (!(w > 0)) return;
      fs = fs * target / w;
    }
    el.style.fontSize = fs * 0.995 + 'px';
  }
  function fitAll() {
    document.querySelectorAll('[data-fit]').forEach(function (el) {
      var inner = el.querySelector('.fit-inner');
      var target = el.clientWidth;
      if (el.classList.contains('headline') && mobile()) {
        el.style.fontSize = '';
        el.querySelectorAll('.line').forEach(function (line) { fitTo(line, line, target); });
      } else {
        el.querySelectorAll('.line').forEach(function (line) { line.style.fontSize = ''; });
        fitTo(el, inner, target);
      }
    });
    // The level scale: NO MODEL fills its column, the others are set from it.
    var words = document.querySelectorAll('.lvl-word');
    var first = words[0];
    if (first) {
      var col = first.parentElement.clientWidth;
      // The ::after square hangs outside the word; leave room for it.
      fitTo(first, first, col * 0.93);
      var base = parseFloat(first.style.fontSize);
      words.forEach(function (el) { el.style.fontSize = base * Number(el.dataset.scale || 1) + 'px'; });
    }
  }
  var raf = 0;
  window.addEventListener('resize', function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(fitAll); });
  fitAll();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitAll);

  /* ---------- reveals ---------- */
  var revealSel = '.claim, .recipe, .tr:not(.th), .stage-row, .stage, .shop, .ledger, .create, .create-points li, .tech-list li, .foot-row';
  var lvls = document.querySelectorAll('.lvl');
  if (!still && 'IntersectionObserver' in window) {
    document.querySelectorAll(revealSel).forEach(function (el) { el.classList.add('reveal'); });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
    document.querySelectorAll('.reveal, .lvl').forEach(function (el) { io.observe(el); });
  } else {
    lvls.forEach(function (el) { el.classList.add('in'); });
  }

  /* ---------- live app frame ---------- */
  // Loaded only when the stage is near the screen: the app focuses its own controls on load, which would
  // otherwise scroll this page down to the frame.
  var frame = document.querySelector('.stage iframe');
  if (frame) {
    var load = function () { if (!frame.src) frame.src = frame.dataset.src; };
    if ('IntersectionObserver' in window) {
      var fio = new IntersectionObserver(function (entries) {
        if (entries[0].isIntersecting) { fio.disconnect(); load(); }
      }, { rootMargin: '200px 0px' });
      fio.observe(frame);
    } else { load(); }
  }

  /* ---------- self-heal sequence ---------- */
  var heal = document.getElementById('healStage');
  var timers = [];
  function playHeal() {
    timers.forEach(clearTimeout); timers = [];
    if (still) { heal.dataset.step = '3'; return; }
    heal.dataset.step = '0';
    [1, 2, 3].forEach(function (s, i) { timers.push(setTimeout(function () { heal.dataset.step = String(s); }, 900 + i * 1300)); });
  }
  if (heal) {
    document.getElementById('replay').addEventListener('click', playHeal);
    if (!still && 'IntersectionObserver' in window) {
      heal.dataset.step = '0';
      var hio = new IntersectionObserver(function (entries) {
        if (entries[0].isIntersecting) { hio.disconnect(); playHeal(); }
      }, { threshold: 0.35 });
      hio.observe(heal);
    }
  }

  /* ---------- live ledger (this browser only) ---------- */
  function readLedger() {
    try {
      var v = JSON.parse(localStorage.getItem('once.ledger.v1') || '[]');
      if (!Array.isArray(v)) return [];
      return v.filter(function (e) {
        return e && typeof e === 'object' && typeof e.id === 'string' && typeof e.at === 'number' &&
          e.calls && typeof e.calls === 'object';
      });
    } catch { return []; }
  }
  var ledger = readLedger();
  var n = function (x) { return typeof x === 'number' && isFinite(x) ? x : 0; };
  var sum = {
    runs: ledger.length,
    noModel: ledger.filter(function (e) { return n(e.calls.L1) + n(e.calls.L2) === 0; }).length,
    nanoCalls: ledger.reduce(function (a, e) { return a + n(e.calls.L1); }, 0),
    cloudCalls: ledger.reduce(function (a, e) { return a + n(e.calls.L2); }, 0),
  };
  // The app's DEV-only fixture seeds installs named fx-*. Say so instead of passing it off as real use.
  var sample = ledger.some(function (e) { return typeof e.installId === 'string' && /^fx-/.test(e.installId); });
  var label = document.getElementById('liveLabel');
  if (sample) {
    label.classList.add('sample');
    label.lastChild.textContent = 'Sample data (dev fixture) in this browser · not real runs';
  }

  var tiles = document.querySelectorAll('#tiles dd');
  function setTiles(p) {
    tiles.forEach(function (dd) { dd.textContent = String(Math.round(sum[dd.dataset.k] * p)); });
  }
  setTiles(1);
  if (sum.runs > 0) {
    document.getElementById('ledgerEmpty').hidden = true;
    var withCloud = ledger.filter(function (e) { return n(e.calls.L2) > 0; }).length;
    var withNano = ledger.filter(function (e) { return n(e.calls.L1) > 0 && n(e.calls.L2) === 0; }).length;
    var bar = document.getElementById('splitBar');
    [['s0', sum.noModel, 'no model'], ['s1', withNano, 'Nano'], ['s2', withCloud, 'cloud']].forEach(function (p) {
      if (!p[1]) return;
      var s = document.createElement('span');
      s.className = p[0]; s.style.width = (100 * p[1] / sum.runs) + '%'; s.title = p[1] + ' runs used ' + p[2];
      bar.appendChild(s);
    });
    document.getElementById('splitCap').textContent =
      sum.noModel + ' of ' + sum.runs + ' runs used no model · ' + withNano + ' used Nano · ' + withCloud +
      ' used the cloud. Counted from this browser just now.';
    document.getElementById('split').hidden = false;
    if (!still && 'IntersectionObserver' in window) {
      setTiles(0);
      var tio = new IntersectionObserver(function (entries) {
        if (!entries[0].isIntersecting) return;
        tio.disconnect();
        var t0 = performance.now();
        (function step(t) {
          var p = Math.min(1, (t - t0) / 900);
          setTiles(1 - Math.pow(1 - p, 3));
          if (p < 1) requestAnimationFrame(step);
        })(t0);
      }, { threshold: 0.4 });
      tio.observe(document.getElementById('tiles'));
    }
  }
  var lastSent = ledger.slice().reverse().find(function (e) { return typeof e.sent === 'string' && e.sent; });
  if (lastSent) {
    var when = new Date(lastSent.at);
    var head = (typeof lastSent.automation === 'string' ? lastSent.automation : 'Run') + ' · ' +
      (typeof lastSent.step === 'string' ? lastSent.step : '') + ' · ' + when.toLocaleString();
    var text = lastSent.sent.length > 420 ? lastSent.sent.slice(0, 420) + ' …' : lastSent.sent;
    document.getElementById('lastSentBody').textContent = head + '\n\n' + text;
  } else {
    document.getElementById('lastSentBody').textContent = 'Nothing has been sent to the cloud from this browser.';
  }
})();
