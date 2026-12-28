// The site shell's behaviour (#627, #97): the day/night switch, the phone
// menu of the top bar, and search over the docs' own index (mkdocs writes
// docs/search/search_index.json). Every page of the site loads it: the hub
// and the project pages (initBar), the docs and the API reference (initPage),
// the game (initBar with a repaint callback, and initSearch into its reader).
//
// The stored choice belongs to theme.js (a plain script in <head>, so the
// page never paints in the wrong theme); this module reads and writes it
// through window.arenaTheme.
//
// Plain ES module, no dependencies.

const theme = () => (typeof window !== 'undefined' && window.arenaTheme) || { saved: () => null, save() {} };

function prefersDark() {
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Apply day/night: html[data-theme] for every stylesheet of the site,
 *  html[data-night] for the API stylesheet, and Material's own scheme
 *  attribute on a docs page. */
export function applyTheme(t) {
  const html = document.documentElement;
  if (t) html.dataset.theme = t; else delete html.dataset.theme;
  const night = t ? t === 'dark' : prefersDark();
  html.dataset.night = night ? '1' : '0';
  if (document.body && document.body.hasAttribute('data-md-color-scheme')) {
    document.body.setAttribute('data-md-color-scheme', night ? 'slate' : 'default');
  }
  const btn = document.getElementById('theme');
  if (btn) btn.textContent = night ? '☀' : '☾';
}

/** Wire the bar's day/night button to the site's one stored choice.
 *  `onChange` runs after every change (the game repaints its canvas). */
export function initTheme(onChange = () => {}) {
  const set = (t) => { applyTheme(t); onChange(); };
  set(theme().saved());
  const btn = document.getElementById('theme');
  if (btn) btn.addEventListener('click', () => {
    const night = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark' : prefersDark();
    const next = night ? 'light' : 'dark';
    theme().save(next);
    set(next);
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change',
    () => set(document.documentElement.dataset.theme || null));
  // The choice made in another tab of the site arrives here too.
  addEventListener('storage', (e) => { if (e.key === theme().key) set(theme().saved()); });
}

/** The phone menu: the Menu button opens the places (and AntHocNet's row).
 *  theme.js, the <head> script that folds the bar, wires it first (delegated
 *  handlers, root.dataset.menu = 'theme'), so the button works however slowly
 *  this module loads; this is the fallback for a page without theme.js. Once
 *  per page. */
export function initMenu() {
  const bar = document.querySelector('.ahn-bar');
  const btn = document.getElementById('ahn-menu');
  if (!bar || !btn || btn.dataset.menu || document.documentElement.dataset.menu) return;
  btn.dataset.menu = '1';
  const set = (open) => { bar.classList.toggle('ahn-open', open); btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', () => set(!bar.classList.contains('ahn-open')));
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape' && bar.classList.contains('ahn-open')) { set(false); btn.focus(); } });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initMenu); else initMenu();

/** The bar's Search (#35), and the / key on a page without a docs search of its
 *  own: the site's search box over the page. find.js loads on first use, from
 *  the hub's /arena/; where it cannot, the link goes to /search/. */
function initFind() {
  const link = document.querySelector('.ahn-find');
  if (!link) return;
  const open = () => { import(new URL('../arena/find.js', link.href)).then((m) => m.openFind(rank)).catch(() => location.assign(link.href)); };
  link.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    open();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement === document.body && !document.querySelector('.ahn-search')) { e.preventDefault(); open(); }
  });
}

/** What every page needs from the bar: day/night, the menu and the search. */
export function initBar(onChange) {
  initTheme(onChange);
  initMenu();
  initFind();
}

// --- search ------------------------------------------------------------------
const PLACE_OF = [
  [/^benchmarks|^places\/lab/, 'Lab'],
  [/^(configuration|wire-format|porting-notes|ns2-support|cross-validation)|^places\/workshop/, 'Workshop'],
  [/^(adr|handoffs|publications|roadmap|research-landscape|learn-campaign|fidelity|satellite-routing)|^places\/archive/, 'Archive'],
];
export function placeOf(location) {
  for (const [re, name] of PLACE_OF) if (re.test(location)) return name;
  return 'Field guide';
}

let index = null;
async function loadIndex(root) {
  if (!index) {
    index = fetch(`${root}docs/search/search_index.json`).then((r) => r.json())
      .then((j) => j.docs.filter((d) => d.location && d.title));
  }
  return index;
}

// The index holds HTML (and escaped HTML inside code): drop tags, then decode
// entities twice so '&amp;lt;' in a code block reads as '<' too. Decoded in
// script, never through the DOM, so no text is parsed as HTML (#247). mkdocs
// writes &lt; &gt; &amp; (and numbers); anything else is left as written.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const ENTITY = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/g;
const decodeOnce = (s) => s.replace(ENTITY, (m, dec, hex, name) => {
  if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : m;
  const cp = dec ? Number(dec) : parseInt(hex, 16);
  return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : m;
});
const decode = (s) => decodeOnce(decodeOnce(s));
const strip = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Rank docs sections for a query: every term must appear; title hits
 *  outweigh body hits, a whole word a part of one ("wire" in "wireless"), the
 *  words side by side the same words apart; whole pages beat their own
 *  sections on ties. */
export async function search(root, q, limit = 8) {
  return rank(await loadIndex(root), q, limit);
}

/** The same over any list of sections in the shape of mkdocs' index (find.js).
 *  A `plain` one is text already: a <name> in it is a word, not a tag. */
export function rank(docs, q, limit) {
  const terms = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  if (!terms.length) return [];
  const words = terms.map((t) => new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'));
  const phrase = terms.join(' ');
  const hits = [];
  for (const d of docs) {
    const title = d.title.toLowerCase();
    const text = (d.text || '').toLowerCase();
    let score = 0;
    let all = true;
    for (const [i, t] of terms.entries()) {
      const inTitle = title.includes(t);
      const inText = text.includes(t);
      if (!inTitle && !inText) { all = false; break; }
      score += (inTitle ? 10 : 0) + (inText ? 1 : 0) + (words[i].test(title) ? 5 : 0) + (words[i].test(text) ? 3 : 0);
    }
    if (!all) continue;
    if (terms.length > 1) score += (title.includes(phrase) ? 10 : 0) + (text.includes(phrase) ? 5 : 0);
    if (!d.location.includes('#')) score += 0.5;
    const read = d.plain ? (s) => s : strip;
    const plain = read(d.text || '');
    const low = plain.toLowerCase();
    const at = low.includes(phrase) ? low.indexOf(phrase) : low.search(words[0]) < 0 ? low.indexOf(terms[0]) : low.search(words[0]);
    const from = at <= 40 ? 0 : plain.indexOf(' ', at - 40) + 1;  // from the start of a word
    const snippet = plain.slice(from, from + 140);
    hits.push({ score, title: read(d.title), location: d.location, page: d.page, snippet });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

/** Wire the top bar's search box to a dropdown of results. `open` decides
 *  what a click does (the game opens the in-game reader; pages navigate). */
export function initSearch(open) {
  const form = document.querySelector('.ahn-search');
  if (!form) return;
  const root = form.dataset.root || './';
  const input = form.querySelector('input');
  const list = form.querySelector('.ahn-results');
  let seq = 0;
  const hide = () => { list.hidden = true; };
  input.addEventListener('input', async () => {
    const my = ++seq;
    const q = input.value.trim();
    if (q.length < 2) { hide(); return; }
    let hits;
    try { hits = await search(root, q); } catch { hits = []; }
    if (my !== seq) return;
    list.replaceChildren(...(hits.length ? hits : [null]).map((h) => {
      const li = document.createElement('li');
      if (!h) { li.innerHTML = '<small>No page mentions that.</small>'; return li; }
      const a = document.createElement('a');
      a.href = `${root}docs/${h.location}`;
      a.innerHTML = '<span class="ahn-place-tag"></span><b></b><small></small>';
      a.querySelector('.ahn-place-tag').textContent = placeOf(h.location);
      a.querySelector('b').textContent = ' ' + h.title;
      a.querySelector('small').textContent = h.snippet;
      if (open) a.addEventListener('click', (e) => { e.preventDefault(); hide(); open(h.location, h.title); });
      li.append(a);
      return li;
    }));
    list.hidden = false;
  });
  form.addEventListener('submit', (e) => {
    const first = list.querySelector('a');
    if (first) { e.preventDefault(); first.click(); }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hide(); input.blur(); }
    if (e.key === 'ArrowDown') { const a = list.querySelector('a'); if (a) { e.preventDefault(); a.focus(); } }
  });
  document.addEventListener('click', (e) => { if (!form.contains(e.target)) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); input.focus(); }
  });
}

/** The no-script-friendly search page (docs/places/search.md): renders the
 *  results for ?q= into #ahn-search-page. */
export async function initSearchPage() {
  const host = document.getElementById('ahn-search-page');
  const q = new URLSearchParams(location.search).get('q');
  const form = document.querySelector('.ahn-search');
  if (!host || !q || !form) return;
  const root = form.dataset.root || './';
  form.querySelector('input').value = q;
  let hits = [];
  try { hits = await search(root, q, 30); } catch { /* index unavailable */ }
  const ol = document.createElement('ol');
  for (const h of hits) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `${root}docs/${h.location}`;
    a.textContent = `${placeOf(h.location)} · ${h.title}`;
    const p = document.createElement('div');
    p.textContent = h.snippet;
    li.append(a, p);
    ol.append(li);
  }
  host.replaceChildren(hits.length ? ol : Object.assign(document.createElement('p'), { textContent: `Nothing matches "${q}".` }));
}

/** Everything a docs or API page needs from the shell, in one call. */
export function initPage(onChange) {
  initBar(onChange);
  initSearch();
  initSearchPage();
  // Scrollable tables must be reachable by keyboard (axe scrollable-region-
  // focusable): Material wraps wide tables in a scroll container.
  // Material adds the wrappers from its own script, possibly after this runs.
  const fix = () => {
    for (const el of document.querySelectorAll('.md-typeset__scrollwrap:not([tabindex])')) {
      el.tabIndex = 0;
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', 'Table (scrolls sideways)');
    }
    // Code blocks scroll sideways too (Material puts the overflow on <code>).
    for (const el of document.querySelectorAll('.md-typeset pre > code:not([tabindex])')) {
      el.tabIndex = 0;
    }
  };
  fix();
  new MutationObserver(fix).observe(document.body, { childList: true, subtree: true });
}
