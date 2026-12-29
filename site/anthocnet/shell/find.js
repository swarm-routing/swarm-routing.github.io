// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
// The site's search box (#35): the hub's pages (/search.json, written by
// tools/search_index.py) and every project's docs/ (mkdocs' own
// search_index.json), in one list grouped by where a section is. shell.js
// loads this file from /arena/ when the bar's Search or the / key is first
// used and opens the box over the page; /search/ holds the same box.
//
// The box is a combobox with a listbox: the arrow keys choose, Enter opens,
// the focus stays in the text field.
//
// What is typed stays in the page: it never goes into an address, which the
// analytics tag (tools/gtm.py) reads.
//
// The scorer, shell.js' `rank`, is handed in by whoever opens the box: an import
// of plain ./shell.js here could meet an older copy in the browser's cache.

const SITE = new URL('../', import.meta.url);
const WORDS = {
  en: { label: 'Search the site', hint: 'A protocol, a term, an image…', none: 'Nothing matches that.', more: 'Still loading the docs…', without: (names) => `Not searched, the index did not load: ${names}.`, n: (n) => `${n} result${n === 1 ? '' : 's'}`,
    lost: 'The search index did not load. Reload the page to try again.' },
  pt: { label: 'Buscar no site', hint: 'Um protocolo, um termo, uma imagem…', none: 'Nada corresponde a isso.', more: 'Ainda carregando a documentação…', without: (names) => `Sem busca, o índice não carregou: ${names}.`, n: (n) => `${n} resultado${n === 1 ? '' : 's'}`,
    lost: 'O índice da busca não carregou. Recarregue a página para tentar de novo.' },
};
const json = (at) => fetch(new URL(at, SITE)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });

// Every book is asked for at once and answers when it arrives: the hub's file
// is small, a docs index can be a few hundred kilobytes.
let books = null;
let lost = false;
const waiting = new Set();  // the boxes to draw again when a book arrives
const arrived = () => waiting.forEach((draw) => draw());
function load() {
  if (books) return;
  books = [];
  json('search.json').then((hub) => {
    books = [{ name: 'Colony Arena', at: '', docs: hub.docs.map((d) => ({ ...d, plain: true })) }, ...hub.books.map((b) => ({ ...b, docs: [], state: 'loading' }))];
    arrived();
    for (const b of books.slice(1)) {
      json(`${b.at}search/search_index.json`).then((j) => {
        const pages = new Map(j.docs.filter((d) => !d.location.includes('#')).map((d) => [d.location, d.title]));
        const gone = new Set(b.gone);  // named by the index, not on the published page
        b.docs = j.docs.filter((d) => d.location && d.title && !gone.has(d.location)).map((d) => ({ ...d, page: pages.get(d.location.split('#')[0]) }));
        b.state = '';
        arrived();
      }).catch(() => { b.state = 'lost'; arrived(); });  // the others still answer
    }
  }).catch(() => { lost = true; arrived(); });
}

function el(tag, props, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k in e && k !== 'role') e[k] = v; else e.setAttribute(k, v);
  e.append(...children);
  return e;
}

/** Put the box into `host`; `rank` is shell.js' scorer, `each` how many results a group shows.
 *  `opened` runs when a result is opened. */
function box(host, rank, each, opened = () => {}) {
  const w = WORDS[document.documentElement.lang.slice(0, 2)] || WORDS.en;
  const input = el('input', { id: 'find-q', type: 'search', role: 'combobox', placeholder: w.hint, autocomplete: 'off', spellcheck: false,
    'aria-expanded': 'false', 'aria-controls': 'find-list', 'aria-autocomplete': 'list' });
  const say = el('p', { className: 'find-say', role: 'status' });
  const list = el('div', { id: 'find-list', className: 'find-list', role: 'listbox', 'aria-label': w.label, hidden: true });
  const form = el('form', { className: 'find', role: 'search' },
    el('label', { className: 'ahn-sr', htmlFor: 'find-q' }, w.label), input, say, list);
  const links = [...host.childNodes];  // /search/: where to go without the box
  let on = -1;
  const options = () => [...list.querySelectorAll('[role="option"]')];
  const choose = (n) => {
    const all = options();
    on = n;
    all.forEach((o, i) => o.setAttribute('aria-selected', String(i === on)));
    if (on < 0) { input.removeAttribute('aria-activedescendant'); return; }
    input.setAttribute('aria-activedescendant', all[on].id);
    all[on].scrollIntoView({ block: 'nearest' });
  };
  function draw() {
    const q = input.value.trim();
    const kept = options()[on]?.href;  // a book that arrives late does not move the choice
    const groups = (books || []).map((b, i) => ({ b, i, hits: rank(b.docs, q, each) })).filter((g) => g.hits.length)
      .sort((x, y) => (y.i === 0) - (x.i === 0) || y.hits[0].score - x.hits[0].score);
    let n = 0;
    // Every index is English, whatever language the page around the box is in.
    list.replaceChildren(...groups.map(({ b, hits }) => el('div', { role: 'group', lang: 'en', 'aria-label': b.name },
      el('p', { className: 'ahn-place-tag', 'aria-hidden': 'true' }, b.name),
      ...hits.map((h) => el('a', { id: `find-${n++}`, role: 'option', tabIndex: -1, 'aria-selected': 'false', href: new URL(b.at + h.location, SITE).href },
        el('b', {}, h.page && h.page !== h.title ? `${h.page} › ${h.title}` : h.title), el('small', {}, h.snippet))))));
    list.hidden = !n;
    input.setAttribute('aria-expanded', String(n > 0));
    const missing = (books || []).filter((b) => b.state === 'lost').map((b) => b.name).join(', ');
    say.textContent = lost ? w.lost : q.length < 2 || !books?.length ? ''
      : [n ? w.n(n) : books.some((b) => b.state === 'loading') ? w.more : w.none, missing && w.without(missing)].filter(Boolean).join(' ');
    if (lost) form.after(...links);
    choose(kept ? options().findIndex((o) => o.href === kept) : -1);
  }
  let later = 0;
  input.addEventListener('input', () => { clearTimeout(later); later = setTimeout(() => { on = -1; draw(); }, 80); });
  input.addEventListener('keydown', (e) => {
    const all = options().length;
    if (e.key === 'ArrowDown' && all) { e.preventDefault(); choose((on + 1) % all); }
    if (e.key === 'ArrowUp' && all) { e.preventDefault(); choose(on > 0 ? on - 1 : all - 1); }
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(later); draw(); options()[Math.max(on, 0)]?.click(); });
  list.addEventListener('click', (e) => { if (e.target.closest('a') && !e.ctrlKey && !e.metaKey && !e.shiftKey) opened(); });
  host.replaceChildren(form);
  waiting.add(draw);
  load();
  return { input };
}

let dialog = null;
/** The box over the page, from the bar's Search or the / key. */
export function openFind(rank) {
  const here = document.querySelector('#find-page input');
  if (here) { here.focus(); return; }  // /search/ has the box already
  if (!dialog) {
    dialog = el('dialog', { className: 'find-over' });
    document.body.append(dialog);
    const { input } = box(dialog, rank, 5, () => dialog.close());
    dialog.setAttribute('aria-label', input.labels[0].textContent);
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('keydown', (e) => e.stopPropagation());  // the game's keys stay the game's
  }
  dialog.showModal();
  dialog.querySelector('input').focus();
  dialog.querySelector('input').select();
}

/** /search/: the box in the page. */
export function initFindPage(rank) {
  box(document.getElementById('find-page'), rank, 15).input.focus();
}
