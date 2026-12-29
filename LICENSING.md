# Licensing

`swarm-routing/swarm-routing.github.io` is licensed per directory, under the same rules as
[AntHocNet](https://github.com/swarm-routing/AntHocNet/blob/main/LICENSING.md), the source repository
([ADR-0028](https://github.com/swarm-routing/AntHocNet/blob/main/docs/adr/0028-core-is-dual-licensed.md)):

| Path | What | Licence |
|------|------|---------|
| `tools/` | standalone scripts: site build, hub renderer and diagrams, a protocol's play page (it reads the shell's files, never imports them), the results explorer, the hub, image, leaderboard and results data generators, lock reader, crawler, vendored bib reader and run-manifest check | `MIT OR GPL-2.0-only` |
| `site/`, `data/` | the site and its adapter code (as AntHocNet's `web/`) | `GPL-2.0-only` |
| `site/cmake/` | CMake shared by the protocols' glue: `swarm-core-from-lock.cmake` reads a protocol's own `swarm-core.lock` and fetches that swarm-core release (ADR-0002 item 5) | `GPL-2.0-only` |
| `site/anthocnet/` | AntHocNet's `web/`, moved as-is from `swarm-routing/AntHocNet` at `0dc6782` (its files keep their `Daniel Henrique Joppi` notices) | `GPL-2.0-only` |
| `site/sim/` | the browser simulator's world every protocol plays in (ADR-0002): moved from `site/anthocnet/`, so its files keep their notices | `GPL-2.0-only` |
| `site/ara/` | ARA's glue to the browser simulator and its parity runner, written here (ADR-0002); ARA's `core/` is built from the pinned commit, never copied | `GPL-2.0-only` |
| `site/beeadhoc/` | BeeAdHoc's glue to the browser simulator, its parity runner, module and page descriptor, written here (ADR-0002); BeeAdHoc's `core/` is built from the pinned commit, never copied | `GPL-2.0-only` |
| `site/termite/` | Termite's glue to the browser simulator, its parity runner, module and page descriptor, written here (ADR-0002); Termite's `core/` is built from the pinned commit, never copied | `GPL-2.0-only` |
| `site/hopnet/` | HOPNET's glue to the browser simulator, its parity runner, module and page descriptor, written here (ADR-0002); HOPNET's `core/` is built from the pinned commit, never copied | `GPL-2.0-only` |
| `site/hub/` | the Colony Arena hub: `projects.json`, styles, script | `GPL-2.0-only` |
| `site/hub/i18n/` | the hub's translations, keyed by the English text (#37) | `GPL-2.0-only` |
| `site/duel/` | Duel mode (#100): the page's script and styles | `GPL-2.0-only` |
| `test/` | browser smokes: the hub and project spaces, and a protocol's play page; a protocol's module in Node (`protocol-module.mjs`); the Lighthouse report (`lighthouse.mjs`); their local file server (`site-server.mjs`) | `GPL-2.0-only` |
| `test/lighthouse/` | the npm manifest and lockfile that pin the Lighthouse report's tools; the tools are installed from npm, never copied | `GPL-2.0-only` |
| `docs/` | ADRs, the pipeline record, prototypes (`docs/prototypes/`: storyboards, not shipped) | `GPL-2.0-only` |
| `.claude/skills/` | agent skills: procedures only, nothing shipped depends on them (golden rule 9) | `GPL-2.0-only` |
| `protocols.lock`, `projects.lock`, `.github/`, `.devcontainer/` | the pinned protocol and project commits; workflows; the dev container | `GPL-2.0-only` |
| `README.md`, `AGENTS.md`, `CLAUDE.md` | docs | `GPL-2.0-only` |
| everything else | | `GPL-2.0-only` |

<!-- org-sync:begin licence-texts -->
Texts: [`LICENSE`](LICENSE) (GPL-2.0) and [`LICENSE-MIT`](LICENSE-MIT) (the
MIT option). Each source file states its licence in its
`SPDX-License-Identifier` line; CI checks it
(`swarm-routing/.github` `cmd/check-headers`; locally `make headers`).
<!-- org-sync:end licence-texts -->

## What this means in practice

- **The dual-licensed paths** (a simulator-free `core/`, the standalone
  tooling) may be used under MIT on their own — in another simulator, a routing
  daemon, firmware, or a closed product — keeping the copyright notice and the
  MIT text, or under GPL-2.0-only.
- **The ns-3 modules, the site, docs and data are GPL-2.0-only.** An ns-3
  module builds only inside a GPL-2.0 ns-3 tree, so an MIT option would change
  nothing for it.
- **The dependency only goes one way.** GPL code may use the dual-licensed
  parts; they never pull GPL-only code in. A `core/` file includes only the C++
  standard library and other `core/` files. CI enforces it.
- **Combined artifacts** (an ns-3 build, a published image, the site) are
  distributed under GPL-2.0; each dual-licensed file inside keeps its notice.
- **Contributions** to the dual-licensed paths are accepted under both
  licences; anywhere else under GPL-2.0-only. Code arriving from another
  project keeps its own licence and may only land where that licence fits
  (GPL-2.0-only code never in a dual path; third-party code, such as AntHocNet's
  vendored AOMDV/GPSR, only with its provenance recorded).
