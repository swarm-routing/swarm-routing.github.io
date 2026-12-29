// Colony Arena: the map's focus card, copy buttons, the reference filter, the results' selectors, ants walking the trails.
// (Day/night and the top bar's menu are the site shell's: site/anthocnet/shell/shell.js.)
// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Everything here is decoration on static HTML: without it the map, the cards
// and the diagrams all still work. Ant positions come from a fixed seed, so
// the map looks the same on every visit.
(function () {
  'use strict';
  var pt = document.documentElement.lang === 'pt-BR';  // the page's own words are translated at build time (tools/translate_hub.py)
  var PT = {
    'Copied': 'Copiado', 'Could not copy: the text is selected below': 'Não foi possível copiar: o texto está selecionado abaixo',
    'Filter: author, title, year…': 'Filtrar: autor, título, ano…', 'Filter the {n} references': 'Filtrar as {n} referências',
    'Scenario': 'Cenário', 'Measure': 'Medida', 'Protocol': 'Protocolo', 'Against': 'Contra', 'All': 'Qualquer',
    'Delivery': 'Entrega', '99th-percentile delay': 'Atraso no percentil 99', 'Routing load': 'Carga de roteamento',
    'Showing {n} of {all} charts.': 'Mostrando {n} de {all} gráficos.',
    'No recorded run pairs these two on that scenario.': 'Nenhuma execução registrada compara estes dois nesse cenário.'
  };
  function say(text) { return pt && PT[text] || text; }
  var card = document.getElementById('map-card');
  var places = document.querySelectorAll('.place');
  function show(a) {
    if (!card) return;
    places.forEach(function (p) { p.classList.toggle('on', p === a); });
    var parts = (a.getAttribute('aria-label') || '').split(': ');
    card.innerHTML = '';
    var k = document.createElement('p'); k.className = 'mc-k'; k.textContent = pt ? 'Lugar' : 'Place';
    var t = document.createElement('p'); t.className = 'mc-t'; t.textContent = parts[0];
    var s = document.createElement('p'); s.className = 'mc-s';
    var what = document.createElement('span'); what.textContent = parts.slice(1).join(': ');
    if (a.hasAttribute('lang')) t.lang = what.lang = a.getAttribute('lang');  // a place without a translation
    s.append(what, pt ? ' Pressione Enter para visitar.' : ' Press Enter to visit.');
    card.append(k, t, s);
  }
  places.forEach(function (a) {
    a.addEventListener('mouseenter', function () { show(a); });
    a.addEventListener('focus', function () { show(a); });
  });

  // Copy buttons (a citation, a reference's BibTeX): the text is in data-copy.
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    var label = b.textContent;
    b.setAttribute('aria-live', 'polite');
    // No clipboard, or no permission: put the text on the page, selected, and say so.
    function byHand() {
      var box = b.parentNode.querySelector('.copy-out');
      if (!box) {
        box = document.createElement('pre');
        box.className = 'cite-out copy-out';
        box.tabIndex = 0;
        box.textContent = b.getAttribute('data-copy');
        b.parentNode.appendChild(box);
      }
      var range = document.createRange();
      range.selectNodeContents(box);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      b.textContent = say('Could not copy: the text is selected below');
    }
    b.addEventListener('click', function () {
      if (!navigator.clipboard) { byHand(); return; }
      navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function () {
        b.textContent = say('Copied');
        setTimeout(function () { b.textContent = label; }, 1400);
      }, byHand);
    });
  });
  // A filter over a long reference list (more than ten entries).
  document.querySelectorAll('.reflist').forEach(function (sec) {
    var items = sec.querySelectorAll('.refs li');
    if (items.length <= 10) return;
    var q = document.createElement('input');
    q.type = 'search'; q.className = 'ref-q'; q.placeholder = say('Filter: author, title, year…');
    q.setAttribute('aria-label', say('Filter the {n} references').replace('{n}', items.length));
    q.addEventListener('input', function () {
      var t = q.value.toLowerCase();
      items.forEach(function (li) { li.hidden = li.textContent.toLowerCase().indexOf(t) < 0; });
      sec.querySelectorAll('.refs').forEach(function (ul) {
        var none = !ul.querySelector('li:not([hidden])');
        ul.hidden = none;
        if (ul.previousElementSibling && ul.previousElementSibling.tagName === 'H3') ul.previousElementSibling.hidden = none;
      });
    });
    var first = sec.querySelector('h3, .refs');
    sec.insertBefore(q, first);
  });

  // /results/: selectors that hide the charts not asked for. The choice is in the address, to share.
  var pick = document.getElementById('rs-pick');
  if (pick && document.querySelector('.rs')) {
    var asked = new URLSearchParams(location.search);
    var sels = [['family', 'Scenario', 'families'], ['metric', 'Measure', 'metrics'], ['a', 'Protocol', 'as'], ['b', 'Against', 'bs']].map(function (d) {
      var opts = JSON.parse(pick.dataset[d[2]]);
      var lab = document.createElement('label');
      var sel = document.createElement('select');
      lab.textContent = say(d[1]);
      sel.name = d[0];
      sel.add(new Option(say('All'), ''));
      Object.keys(opts).forEach(function (k) { sel.add(new Option(say(opts[k]), k)); });
      var want = asked.get(d[0]);
      // first visit: one scenario and one measure, every protocol
      sel.value = want === null ? (d[0] === 'family' ? Object.keys(opts)[0] : d[0] === 'metric' ? 'pdr' : '') : want;
      if (sel.selectedIndex < 0) sel.value = '';
      sel.addEventListener('change', function () { choose(true); });
      lab.append(sel);
      pick.append(lab);
      return sel;
    });
    var choose = function (byHand) {
      var n = 0;
      var charts = document.querySelectorAll('.rs');
      charts.forEach(function (c) {
        c.hidden = sels.some(function (s) { return s.value && c.dataset[s.name] !== s.value; });
        if (!c.hidden) n++;
      });
      document.querySelectorAll('.rs-fam').forEach(function (f) { f.hidden = !f.querySelector('.rs:not([hidden])'); });
      document.getElementById('rs-say').textContent = n ? say('Showing {n} of {all} charts.').replace('{n}', n).replace('{all}', charts.length)
        : say('No recorded run pairs these two on that scenario.');
      if (!byHand) return;
      // the choice replaces a link to one chart, which would win over it on a reload
      var at = location.hash && document.getElementById(location.hash.slice(1));
      history.replaceState(null, '', '?' + new URLSearchParams(sels.map(function (s) { return [s.name, s.value]; })) + (at && at.classList.contains('rs') ? '' : location.hash));
    };
    // a link to one chart shows it, whatever the selectors would hide
    var linked = location.hash && document.getElementById(location.hash.slice(1));
    if (linked && linked.classList.contains('rs')) sels.forEach(function (s) { s.value = linked.dataset[s.name]; });
    choose(false);
    if (linked) linked.scrollIntoView();
  }

  // Ants: a few per live trail, none when the visitor asked for less motion.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // The map is drawn twice (wide and narrow, one shown): each drawing's ants walk its own trails.
  var NS = 'http://www.w3.org/2000/svg';
  var seed = 7;
  function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
  var ants = [];
  document.querySelectorAll('svg.colony').forEach(function (svg) {
    var layer = svg.querySelector('.ants');
    if (!layer) return;
    svg.querySelectorAll('.trail').forEach(function (path) {
      var n = path.classList.contains('trail-live') ? 3 : 1;
      var len;
      try { len = path.getTotalLength(); } catch (e) { return; }
      for (var i = 0; i < n; i++) {
        var c = document.createElementNS(NS, 'circle');
        c.setAttribute('r', '3.2');
        layer.appendChild(c);
        ants.push({ el: c, path: path, len: len, at: rnd() * len, v: 18 + rnd() * 14, dir: rnd() < 0.5 ? 1 : -1 });
      }
    });
  });
  if (!ants.length) return;
  var last = null, running = false;
  function step(ts) {
    running = true;
    var dt = last === null ? 0 : Math.min(0.05, (ts - last) / 1000);
    last = ts;
    for (var i = 0; i < ants.length; i++) {
      var a = ants[i];
      a.at += a.dir * a.v * dt;
      if (a.at > a.len) { a.at = a.len; a.dir = -1; }
      if (a.at < 0) { a.at = 0; a.dir = 1; }
      var p = a.path.getPointAtLength(a.at);
      a.el.setAttribute('cx', p.x.toFixed(1));
      a.el.setAttribute('cy', p.y.toFixed(1));
    }
    if (!document.hidden) requestAnimationFrame(step); else { last = null; running = false; }
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !running) { running = true; requestAnimationFrame(step); }
  });
  running = true;
  requestAnimationFrame(step);
})();
