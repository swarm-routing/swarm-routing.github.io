// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// Take the comments out of the JavaScript of an assembled page
// (swarm-routing.github.io#647): they were 36 of the game's 280 KB gzipped.
// Run on a build, never on the sources. Names, strings and line breaks stay,
// so a visitor who opens the browser's tools still reads the code; so do the
// copyright and SPDX lines. The printer is the terser inside the emsdk that
// compiles the module: pinned with it, nothing more to install.
//
// Usage: node strip-comments.mjs <file.js | directory>...   rewritten in place
//        node strip-comments.mjs --self-test
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const KEEP = /SPDX-License-Identifier|Copyright/;

/** The emsdk's terser: beside the emcc on PATH, else under $EMSDK. */
function printer() {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter((d) => d && fs.existsSync(path.join(d, 'emcc')))
    .map((d) => path.dirname(fs.realpathSync(path.join(d, 'emcc'))));
  if (process.env.EMSDK) dirs.push(path.join(process.env.EMSDK, 'upstream', 'emscripten'));
  // By its path: a lookup by name would also take a terser from a directory above the emsdk.
  const own = dirs.map((d) => path.join(d, 'node_modules', 'terser')).find((d) => fs.existsSync(path.join(d, 'package.json')));
  if (own) return createRequire(import.meta.url)(own).minify;
  throw new Error("no terser: activate the pinned emsdk (emcc is not on PATH, or its node_modules/terser is missing)");
}

async function strip(minify, source, module = true) {
  const { code } = await minify(source, {
    module, compress: false, mangle: false,
    format: { beautify: true, indent_level: 1, comments: KEEP, quote_style: 3 },  // 3: quotes as written, which the build's rewrites look for
  });
  return code + '\n';
}

/** Every .js file under the arguments. */
const files = (p) => (fs.statSync(p).isDirectory()
  ? fs.readdirSync(p).sort().flatMap((n) => files(path.join(p, n))) : p.endsWith('.js') ? [p] : []);

async function selfTest(minify) {
  const out = await strip(minify, `// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Someone
// what this file is for
import make from '../anthocnet.js';
/** says hello */
export function hello(name) { /* inside */ return \`// not a comment \${name}\` + "/* nor this */"; } // the end
export const made = make, re = /\\/\\/ x/;
`);
  const has = (s, yes = true) => { if (out.includes(s) !== yes) throw new Error(`${yes ? 'lost' : 'kept'}: ${s}\n${out}`); };
  for (const s of ['SPDX-License-Identifier: GPL-2.0-only', 'Copyright (c) 2026 Someone', "import make from '../anthocnet.js';",
    'function hello(name)', '`// not a comment ${name}`', '"/* nor this */"', 're = /\\/\\/ x/']) has(s);
  for (const s of ['what this file', 'says hello', 'inside', 'the end']) has(s, false);
  if (await strip(minify, out) !== out) throw new Error('a second pass changes the file');
  let refused = false;
  try { await strip(minify, 'const = 1;'); } catch { refused = true; }
  if (!refused) throw new Error('a file that does not parse was accepted');
  console.log('strip-comments self-test: ok');
}

const args = process.argv.slice(2);
try {
  if (!args.length) throw new Error('usage: strip-comments.mjs <file.js | directory>... | --self-test');
  const minify = printer();
  if (args[0] === '--self-test') await selfTest(minify);
  else {
    const all = args.flatMap(files);
    if (!all.length) throw new Error(`no .js file in ${args.join(' ')}`);
    let before = 0, after = 0;
    for (const f of all) {
      const source = fs.readFileSync(f, 'utf8');
      const code = await strip(minify, source).catch((e) => { throw new Error(`${f}:${e.line ?? '?'}: ${e.message}`); });
      fs.writeFileSync(f, code);
      before += Buffer.byteLength(source);
      after += Buffer.byteLength(code);
    }
    console.log(`strip-comments: ${all.length} files, ${Math.round(before / 1024)} -> ${Math.round(after / 1024)} KB`);
  }
} catch (e) {
  console.error(`strip-comments: ${e.message}`);
  process.exit(1);
}
