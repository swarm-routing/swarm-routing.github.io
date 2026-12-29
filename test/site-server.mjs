// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The local file server of protocol-smoke.mjs, duel-smoke.mjs and
// lighthouse.mjs: a built site on a free port of the loopback. The site's
// files are indexed once by their address, and a request is a key into that
// index, never a path itself: nothing outside the site can be asked for.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

/** Answers with the file as it is. */
export function send(req, res, { file, type }) {
  res.writeHead(200, { 'content-type': type });
  fs.createReadStream(file).pipe(res);
}

/** Serves the site under `root`; `answer(req, res, { address, file, type })` answers for a file it has.
 *  Returns the server, its port and the index (address -> file). */
export async function serveSite(root, answer = send) {
  const files = new Map();
  for (const e of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) files.set('/' + path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'), path.join(e.parentPath, e.name));
  }
  const server = http.createServer((req, res) => {
    let address = '';  // one that cannot be decoded is no file's
    try { address = decodeURIComponent(req.url.split('?')[0].split('#')[0]); } catch { /* 404 below */ }
    if (address.endsWith('/')) address += 'index.html';
    const file = files.get(address);
    if (!file) { res.writeHead(404); res.end(); return; }
    answer(req, res, { address, file, type: TYPES[path.extname(address)] || 'application/octet-stream' });
  });
  // Loopback only; with a host, listen() resolves it first, so wait for it.
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, port: server.address().port, files };
}
