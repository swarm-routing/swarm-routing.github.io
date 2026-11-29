// The X-ray (#637): an ant in flight as the core's own codec sees it. The
// adapter keeps a copy of the last few hundred serialized ants (World.antBytes,
// a read-only ring: nothing decides on it, and the parity trace is unchanged);
// the fields shown are those bytes decoded by core::codec (the module's decode), and
// web/test/xray.test.mjs holds a native build of the codec to the same fields.
// Each byte range is coloured per field and named after the frame layout in
// docs/wire-format.md.
import { t, num } from './i18n.js';
import { PROTOCOL } from './protocol.js';

/** The frame's byte ranges, as the protocol lays them out (protocol.js). */
export const segments = (bytes) => PROTOCOL.xray.segments(bytes);

const hex = (b) => b.toString(16).padStart(2, '0');

/** The X-ray of transmission `id` in world `w`, into `box`. Returns false if gone. */
export function renderAnt(M, w, id, box, openApi) {
  const bytes = w.antBytes(id);
  box.replaceChildren();
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const k of kids) if (k !== null && k !== undefined) e.append(k);
    return e;
  };
  if (!bytes.length) { box.append(el('p', { class: 'muted small' }, t('xray.gone'))); return false; }
  const f = JSON.parse(M.decode(bytes));
  if (!f.ok) { box.append(el('p', { class: 'muted small' }, t('xray.bad'))); return false; }
  const segs = segments(bytes);
  const X = PROTOCOL.xray;
  const line = [el('strong', {}, t('xray.title', { id }))];
  for (const key of X.words(f)) line.push(' · ', t(key));
  box.append(el('p', {}, ...line, ' · ', t('xray.bytes', { n: bytes.length })));
  // The fields, decoded by the core.
  box.append(el('table', { class: 'ph xray-fields' },
    el('caption', {}, t('xray.fieldsCaption')),
    el('tbody', {}, ...X.rows(f, num).map(([k, v, cls]) => el('tr', {}, el('th', { scope: 'row' }, el('span', { class: `xr-sw xr-${cls}`, 'aria-hidden': 'true' }), el('code', {}, k)), el('td', {}, String(v)))))));
  // The bytes, coloured per field.
  const pre = el('p', { class: 'xray-bytes', tabindex: '0', 'aria-label': t('xray.bytesLabel') });
  for (const s of segs) {
    const span = el('span', { class: `xr xr-${s.cls}`, title: `${s.key}${s.index !== undefined ? ` [${s.index}]` : ''}: ${t('xray.offset', { from: s.from, to: s.to - 1 })}` });
    span.textContent = Array.from(bytes.slice(s.from, s.to), hex).join(' ');
    pre.append(span, ' ');
  }
  box.append(pre);
  // The wire format's page and the codec's, where the protocol has them beside the game.
  if (PROTOCOL.features.docs) {
    const [codec, name] = X.codec;
    const api = el('a', { href: codec, onclick: (e) => { if (openApi) { e.preventDefault(); openApi(codec, name); } } }, `${name} →`);
    box.append(el('p', { class: 'small' }, el('a', { href: X.wire }, t('xray.wire')), ' · ', api));
  }
  box.append(el('p', { class: 'muted small' }, t('xray.note')));
  return true;
}
