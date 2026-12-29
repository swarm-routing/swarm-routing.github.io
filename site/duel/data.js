// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// The duel's facts (tools/duel_page.py writes data.json beside this file), for
// /duel/ and /duel/compare/ (#486). Every field is checked against the shape the
// build writes before it becomes a URL or an import; a protocol whose entry does
// not fit is left out. Module URLs are relative to this directory, so the
// scripts that import them live here too.
const NAME = /^[A-Za-z0-9-]{1,40}$/;
const fits = (p) => p && NAME.test(p.name) && /^[\w.-]+\/[\w.-]+$/.test(p.repo) && /^[0-9a-f]{40}$/.test(p.commit)
  && /^(-|[\w.+-]{1,40})$/.test(p.tag) && p.module.startsWith(`../${p.name}/`) && /^\.\.\/[A-Za-z0-9-]+\/[a-z0-9-]+\.js\?v=[0-9a-f]+$/.test(p.module)
  && p.protocol === `../${p.name}/js/protocol.js` && p.page === `../${p.name}/`
  && (p.fidelity === `../${p.name}/docs/fidelity/` || p.fidelity === `https://github.com/${p.repo}/blob/${p.commit}/docs/fidelity.md`);

// The words these scripts write, in Portuguese on the pages under /pt-BR/ (#37); the pages' own text is translated at
// build time (tools/translate_hub.py). The CSV stays English: its columns are Experiment mode's.
export const pt = document.documentElement.lang === 'pt-BR';
const PT = {
  '{name}\'s fidelity sheet': 'ficha de fidelidade de {name}', '20 seeds of {name}': '20 sementes de {name}',
  'Loading both cores…': 'Carregando os dois núcleos…', 'The cores did not load: {err}': 'Os núcleos não carregaram: {err}',
  '{a} and {b} on the same world, seed {s}.': '{a} e {b} no mesmo mundo, semente {s}.', 'Device {i}': 'Dispositivo {i}',
  'Switch device {i} off in both': 'Desligar o dispositivo {i} nos dois', 'Switch device {i} on in both': 'Ligar o dispositivo {i} nos dois',
  'Device {i} switched off in both worlds at t = {t} s.': 'Dispositivo {i} desligado nos dois mundos em t = {t} s.',
  'Device {i} switched on in both worlds at t = {t} s.': 'Dispositivo {i} ligado nos dois mundos em t = {t} s.',
  'Pick two different protocols.': 'Escolha dois protocolos diferentes.',
  'Delivered (%)': 'Entregues (%)', 'Delay (ms)': 'Atraso (ms)',
  'Control per delivered packet, hellos not counted': 'Controle por pacote entregue, sem contar os hellos',
  'right better': 'direita melhor', 'right worse': 'direita pior', 'no difference shown': 'nenhuma diferença demonstrada',
  'too few seeds': 'sementes de menos', Seed: 'Semente',
  '{a} (left) and {b} (right) on {world}, seeds {from}–{to}, {t} s': '{a} (esquerda) e {b} (direita) em {world}, sementes {from}–{to}, {t} s',
  'Seed {seed}: {n} of {all} run with both protocols.': 'Semente {seed}: {n} de {all} executadas com os dois protocolos.',
  'Done: {n} seeds, each with {a} and {b}.': 'Pronto: {n} sementes, cada uma com {a} e {b}.',
  'The comparison did not run: {err}': 'A comparação não rodou: {err}',
};
/** `text` in the page's language, each {key} filled from `values`. */
export const say = (text, values = {}) => ((pt && PT[text]) || text).replace(/\{(\w+)\}/g, (all, k) => (k in values ? String(values[k]) : all));

const raw = await fetch(new URL('data.json', import.meta.url)).then((r) => r.json());
export const DATA = {
  protocols: (raw.protocols || []).filter(fits),
  worlds: (raw.worlds || []).filter((w) => w && /^[\w-]{1,30}$/.test(w.id) && /^\w{1,20}$/.test(w.sprite) && typeof w.title === 'string')
    .map((w) => (pt && typeof w.pt === 'string' ? { ...w, title: w.pt } : w)),
};
export const byName = new Map(DATA.protocols.map((p) => [p.name, p]));  // a Map: '#a=constructor' is no entry

/** A protocol's core, as `name.js?v=<hash>` plus its commit: what a page or a CSV says it ran. */
export const coreOf = (p) => `${p.module.split('/').pop()} (${p.name} ${p.tag !== '-' ? p.tag + ' ' : ''}${p.commit.slice(0, 12)})`;
