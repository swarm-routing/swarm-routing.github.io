# AGENTS.md — guide for AI coding agents

Operational guide for LLM agents working in `swarm-routing/swarm-routing.github.io`. Read this
before changing anything. Org-wide conventions:
[`swarm-routing/.github` CONTRIBUTING.md](https://github.com/swarm-routing/.github/blob/main/CONTRIBUTING.md). Shape and rules mirror
[AntHocNet's AGENTS.md](https://github.com/swarm-routing/AntHocNet/blob/main/AGENTS.md), the source repository.

## What this repo is

**Status: serving from `main` (#8, #9, #10; ADR-0001 accepted, #7).** The org's only Pages site, "Colony Arena": the hub at `/` (a gamified colony map of every org project in six regions, Protocols, Adapters, Core, Infra, Others and AI, as the org profile groups the repositories (#282), the public repositories' package structure, the epics in progress as a quest log, the org architecture as diagrams), a page per project at `/projects/<id>/` (what it does, UML sequence/package/class diagrams, its package structure, its quests, how to cite it, its references with DOI links; `/projects/` lists them, `/references/` lists every work once, and the old address `/arena/<id>/` (moved in #102) redirects, as do a renamed repository's old `/projects/<was>/`, e.g. `/projects/ns3-tools/` to `/projects/sim-tools/`), an `/images/` page (the org's container images and their tags, digests, sizes and dates, from `data/images.json`), a `/leaderboard/` page (each protocol's paired verdict against the reference, from `data/leaderboard.json`), `/results/` (the seeds behind each verdict, from `data/results.json`), a `/pipeline/` page (the browser runs AntHocNet's original C++ `core/` compiled to WebAssembly, the parity proof, and the package-and-deploy pipeline as diagrams), and AntHocNet's game, docs and API at `/AntHocNet/{,docs/,api/}`, built from `swarm-routing/AntHocNet` at the commit pinned in `protocols.lock`. AntHocNet's CI fetches `site/anthocnet/` as a git-ignored `web/` and `site/sim/` as `sim/` beside it (`tools/checks/fetch-site-web.sh`, AntHocNet#850, AntHocNet#1295), so a `core/` PR there still runs parity against this adapter.

```
protocols.lock        protocol -> repo, 40-char commit, tag (ADR-0001); bump by PR only (release-sync.yml's bot/lock PR, or tools/lock.py bump)
projects.lock         the same format for the other C++ projects whose class docs and docs/ the site publishes, each at a release (#334, #437); tools/lock.py --file projects.lock (pin, bump); release sync moves it with protocols.lock
site/anthocnet/       AntHocNet's web/ (adapter src, game, shell, tests), moved as-is; overlaid onto the pinned checkout as its web/
site/sim/             the world every protocol plays in (ADR-0002): include/arena_sim/ (world.h: IHost, IProtocolNode, Frame, Inspector; scenarios, trace, bindings; test_host.h, for the glue tests only: a recording IHost and a small bench that turns a node off at any of its sends, #443), src/world.cpp, src/scenarios.cpp; laid beside web/ as sim/ in the AntHocNet checkout
site/ara/             ARA's glue (src/node.cpp over ARA's own core/ at the pin), its trace runner, module and tests, and site/js/protocol.js: what /ARA/ puts in the game's shell (ADR-0002)
site/beeadhoc/        BeeAdHoc's glue (src/node.cpp over its own core/ at the pin), its trace runner, module and tests, and site/js/protocol.js: what /BeeAdHoc/ puts in the game's shell; parity by tools/protocol_parity.sh
site/termite/         Termite's glue (src/node.cpp over its own core/ at the pin; it overhears, IProtocolNode::overhears), its trace runner, module and tests, and site/js/protocol.js: what /Termite/ puts in the game's shell; parity by tools/protocol_parity.sh
site/hopnet/          HOPNET's glue (src/node.cpp over its own core/ at the pin: IntraZone and InterZone), its trace runner, module and tests, and site/js/protocol.js: what /HOPNET/ puts in the game's shell; parity by tools/protocol_parity.sh
site/duel/            Duel mode at /duel/ (#100): duel.js (two protocols' modules, one World each on the same scenario and seed, advanced in lockstep; a device switched in both at the same now(); the game's iso.js draws each), duel.css; built by tools/duel_page.py (every protocol whose play page the build has: the module URL its engine.js imports, its protocol.js, its pin, its fidelity sheet; size line "duel" in site/anthocnet/size-budget.json); test/duel-same-world.mjs (same places and offered traffic, every pair of modules), test/duel-smoke.mjs (browser, axe); /duel/compare/ (#486): compare.js and paired.js, both protocols on each seed, right minus left with Experiment mode's statistics (copied to duel/lib/), size line "duel-compare"; test/duel-paired.mjs (a protocol against itself is zero on every seed); data.js reads and checks data.json for both pages
site/hub/             projects.json (the hand-kept facts per project and the public repos: no status, no quests), arena.css, arena.js; i18n/pt-BR.json (the hub's Portuguese, keyed by the English text, #37)
site/anthocnet/shell/ the site shell, for every page of the site (#97): tokens.css (the one token file: every colour, radius, font and shadow, day and night), topbar.html (the one top bar; inject.py fills it for the game, docs and API, render_hub.py for the hub), shell.css, theme.js (the one day/night choice, `arena-theme`), shell.js
site/cmake/           swarm-core-from-lock.cmake: the one reader of a protocol's own swarm-core.lock (fetch by URL and SHA256, or SWARM_CORE_DIR for a local copy), included by every site/<name>/CMakeLists.txt (#434)
tools/build-site.sh   the one build: fetch the pin, overlay, AntHocNet's web/build-pages.sh, render the hub, crawl
site/anthocnet/tools/strip-comments.mjs  takes the comments out of the built scripts of the game, the protocol pages, Duel and, in the full build, the hub (#647; the emsdk's own terser); never run it on the sources
tools/protocol_page.py  a protocol's play page (/ARA/, /BeeAdHoc/, /Termite/, /HOPNET/; smoke: test/protocol-smoke.mjs <site> <Name>, with site/<name>/test/page.mjs; live after a deploy: <url> <Name> <module-hash>, #433): the game's shell (site/anthocnet/site/, minus its <!--AHN-ONLY--> blocks) with the protocol's own js/protocol.js, module and words, and its experiment.html (the form from the module's tunables(), #432); offline play, #436: its own sw.js (the game's, scoped to /<Name>/, cache "<name>-game-") and manifest; its size-report.json, checked against its line in site/anthocnet/size-budget.json (#431)
tools/project_api.py  a pinned C++ project's class docs at /<name>/api/ (#334): its own Doxyfile (org-sync.toml `doxyfile`, else docs/api/Doxyfile) at the pin, run on a copy outside build/, under the site's top bar, noindex; none at the pin: a warning, the build stays green; the project space links it. Every protocols.lock pin but AntHocNet (whose API is its build-pages.sh's) and every projects.lock pin
tools/project_docs.py  the same projects' docs/ at /<name>/docs/ (#437): mkdocs-material (AntHocNet's pin) from a config written here, the shell's theme (site/anthocnet/shell/mkdocs/, docs.css), docs/README.md the index; a link out of docs/ goes to GitHub at the pinned commit (the file is also the mkdocs hook); no docs/README.md at the pin: a warning, the build stays green; the project space links it, the sitemap index names its sitemap
tools/protocol_parity.sh  native-vs-WASM parity for a protocol under site/<name>/ (ara, beeadhoc, termite, hopnet): byte-identical traces, and each frame's bytes (FRAMES_GATE=1 gates them; KNOWN_ISSUE names where a reported difference is tracked)
test/protocol-module.mjs  a protocol's module in Node, one test for all four: site/<name>/test/module.test.mjs hands it what is the protocol's own (its control kinds, its routes, its tunables cases, its small-battery worlds)
tools/translate_hub.py  the hub in Portuguese under /pt-BR/ (#37): PAGES from the finished English pages and site/hub/i18n/pt-BR.json; a text without an entry stays English (lang="en") and never fails the build, `--missing <site>` lists them; hreflang pairs, the language switch (`ahn-lang`, the game's key, read by theme.js), the sitemap's alternates
tools/llms_txt.py     /llms.txt and /llms-full.txt (llmstxt.org, #234) from the data render_hub.py reads; check_hub.py checks their site links
tools/search_index.py  /search.json, what the site's search reads (#35): the hub's sections in the shape of mkdocs' search_index.json, and where each docs/ index is; written by render_hub.py, checked by check_hub.py (addresses, anchors, 100 KB gzipped); the box is site/anthocnet/shell/find.js, opened by the bar's Search or the / key, and /search/
tools/render_hub.py   hub + /projects/<id>/ + /references/ + /images/ + /pipeline/ pages and the redirects from old addresses (/arena/<id>/, a renamed project's /projects/<was>/), and the site's one /404.html (#32); tools/diagrams.py: the SVG diagram library (UML package, sequence, class; hexagon; pipeline; org graph; each drawing also as <figure-id>.svg beside its page, #33)
tools/bib.py          the docs/references.bib reader, vendored from swarm-routing/.github tools/fidelity/bib.py (commit in its header)
tools/run_manifest.py the check of a benchmark run's manifest, vendored from swarm-routing/benchmarks tools/validate_run.py (commit in its header): results_data.py runs nothing of benchmarks
docs/references.bib   the works this site relies on (the AntHocNet paper its game implements, AntHocNet's release)
tools/lock.py         reads/validates protocols.lock, `bump` moves an entry to a release (never backwards); tools/check_hub.py: crawls the hub pages and compares every page's top bar
tools/check_tokens.py fails on a colour literal, a radius or a font stack outside shell/tokens.css, and on night blocks that differ (#97)
tools/check_image_refs.py  fails on a container image named under site/ that data/images.json does not list (owner, package, tag; #386)
tools/gtm.py          Google Tag Manager (#494): GTM_ID (GTM-TS42HT9N, the one place), Google's standard head snippet in every built page, after the Consent Mode v2 default (#499: REGIONS, EEA+UK+CH, all denied; elsewhere analytics granted, ads denied; no banner) (build-site.sh, before check_hub.py, which requires it; none on a redirect); `live` checks the deployed pages; smokes stub its requests (site/anthocnet/test/no-tags.mjs)
tools/browser-smokes.sh  every browser smoke of a built site, in three lanes side by side (#47), as pages.yml runs them
tools/install-chromium.sh  CI's Chromium with its system packages: the pinned playwright-core's, a failed apt update tried again
tools/stamp_build.py  the build marker (#28): stamps every page with the site commit; the live smoke requires it
test/hub-smoke.mjs    the hub, /pipeline/ and every project space in Chromium, day and night, axe
test/site-server.mjs  the local file server of the protocol and duel smokes and of Lighthouse: only files of the built site, by an index
test/lighthouse.mjs   Lighthouse on five pages of a built site, phone and desktop (#36): pages.yml's `Lighthouse (report)` job, not a required check, fails past a limit of lighthouse-limits.mjs (#658); pinned in test/lighthouse/
test/og-image.mjs     draws site/hub/og.png (the link-preview image) and icon-32.png from a built hub (#29); render_hub.py writes each page's head (canonical, Open Graph, icons, JSON-LD), /robots.txt, /sitemap.xml and /favicon.ico, and check_hub.py requires them
.claude/skills/learn-site/  the procedure for the game: parity, smokes, README figures (moved from AntHocNet, #850)
.claude/skills/release-sync/  works a `[release-sync] <repo> <tag>` issue: the hand-kept facts brought up to a release (#122)
docs/adr/             ADR-0001: how the site consumes protocol code; ADR-0002 (accepted, #377): one simulator, one glue class per protocol; `site/sim/src/world.cpp` names no protocol, `site/anthocnet/src/node.cpp` is AntHocNet's glue
docs/pipeline.md      the compile (core/ -> WebAssembly), the parity proof, package and deploy, step by step
data/                 hub.json: each public repository's epics, sub-issue counts and latest release, written by tools/hub_data.py (#104);
                      images.json: the container images and their tags, written by tools/images_data.py;
                      leaderboard.json: the paired verdicts of swarm-routing/benchmarks at the commit it names, written by tools/leaderboard.py (#12);
                      results.json: the seeds, cost and history behind them, at the same commit, written by tools/results_data.py (#56)
tools/hub_data.py     writes data/hub.json from the GitHub API (`--self-test` against a fake API; `--check`)
tools/images_data.py  writes data/images.json from ghcr.io's anonymous registry API (PACKAGES: the listed images; NOT_LISTED: candidates, caches, frozen names, and why; `--self-test` against a fake registry; `--check`)
tools/leaderboard.py  writes data/leaderboard.json (the /leaderboard/ page) from benchmarks' verdicts/{latest,index}.json at a pinned commit (`--check`, run by the full build: regenerates at that pin, fails on a hand edit; `--self-test`; refreshed by release-sync.yml's bot/leaderboard PR)
tools/results_data.py  writes data/results.json from benchmarks' runs/ at data/leaderboard.json's commit (the one pin; `--check`, run by the full build; `--self-test`); tools/results_page.py: /results/, the explorer (#56), every chart drawn at build time
tools/evidence.py     the card that ends a campaign level (#101): writes evidence.json into the game before AntHocNet's build, from the levels' own mapping (site/anthocnet/site/js/campaign/levels.js: `cell` per chapter, `ref` and `terms` per level), data/leaderboard.json (only a run of a commit AntHocNet tagged as a release shows a number) and AntHocNet's references.bib at the pin; a scenario or bib key that does not exist fails the build
tools/release_sync.py what a release changed in the files the facts come from: the [release-sync] issue's body (#122)
.devcontainer/, tools/dev-setup.sh  the dev container for the full build, parity and smokes (#171): the script installs the tools, each version read from the file CI reads (never typed)
tools/bot_pr.sh       opens or updates one bot/ PR from a change (release-sync.yml)
.github/workflows/release-sync.yml  on an org release (repository_dispatch org-release) and weekly: redeploy, bot/hub-data, bot/lock, the ticket (#120)
.github/workflows/images-data.yml  daily: data/images.json in the bot/images-data PR (ns3-dev's rolling tags move on every sim-containers main push)
.github/workflows/release.yml  the site's own releases through swarm-routing/.github's reusable-release.yml, on the maintainer's request only; .cz.toml, CITATION.cff, `make dist` (the source tree), docs/roadmap.md (the ladder) (swarm-routing/.github#636)
```

## Build & verify

The step-by-step version for people (prerequisites, every command, the CI
map, troubleshooting) is [`docs/development.md`](docs/development.md).

CI is `.github/workflows/pages.yml` (every PR: shellcheck, build, parity,
AntHocNet's web tests, both crawls, both browser smokes with axe, in the
required build job; ruff and tools/'s self-tests under coverage, report-only,
to Codecov; `main` also deploys and runs the live smoke) and `licence.yml`. Locally (needs emsdk 4.0.10 activated,
AntHocNet's pinned mkdocs-material, doxygen, Node 22):

```bash
tools/build-site.sh build/site                 # fetches AntHocNet at the pin; AHN_SRC=<checkout> to reuse one
SKIP_ANTHOCNET=1 tools/build-site.sh build/hub # hub + project spaces only, python3 alone
python3 tools/lock.py --self-test && python3 tools/check_hub.py --self-test && python3 tools/stamp_build.py --self-test && python3 tools/gtm.py --self-test && python3 tools/llms_txt.py --self-test && python3 tools/search_index.py --self-test && python3 tools/protocol_page.py --self-test
python3 tools/hub_data.py --self-test && python3 tools/hub_data.py --check   # the generator; is data/hub.json what the issues say today?
python3 tools/images_data.py --self-test && python3 tools/images_data.py --check   # is data/images.json what the registry says today? (~80 s)
python3 tools/release_sync.py --self-test && python3 tools/release_sync.py body swarm-routing/ns3-tools v0.2.0   # a release's ticket, read-only
python3 site/anthocnet/shell/inject.py --self-test && python3 tools/check_tokens.py --self-test && python3 tools/check_tokens.py   # the one top bar, the one token file
(cd build/src/AntHocNet && FRAMES_GATE=1 web/test/parity.sh 120 "1 2 7 42")   # native vs WASM, byte-identical
# browsers: the pinned playwright-core + axe-core resolve from the working directory, as in CI
repo=$PWD; pw=$(mktemp -d)
cp site/anthocnet/test/browser-tools/package.json site/anthocnet/test/browser-tools/package-lock.json "$pw/"
(cd "$pw" && npm ci --ignore-scripts --no-audit --no-fund && npx --no-install playwright-core install chromium \
  && "$repo/tools/browser-smokes.sh" "$repo/build/site")   # every smoke, in three lanes (#47)
make headers   # licence headers: the Go gate CI runs (swarm-routing/.github tools/checks/check-headers.sh: docker, or go)
```

Each project page's "Cite this project" and References sections are read at
build time from that public repository's `CITATION.cff` and
`docs/references.bib` (at the `protocols.lock` pin, else `main`;
`render_hub.py` fetches raw.githubusercontent.com, and a missing, empty or
unreachable file shows no section and never fails the build). The DOI of the
version shown is read from Zenodo's record in the same build; the same citation
is in the page's head as `citation_*` tags. No citation field, reference or DOI
is typed here (#103). Every repository links its page
at `/projects/<id>/`: the address changes only with `swarm-routing/.github`
(org-sync's badge, each `[settings] homepage`; swarm-routing/.github#361).
Facts on the hub come from two places (#104). What the issues say is
generated, never typed: each project's status chip, the map's lock, its
quests (its repository's epics with their sub-issue counts), the quest log
(the epics in progress) and the colony level (closed sub-issues over all
sub-issues) are computed by `render_hub.py` (`repo_status`: the rule) from
`data/hub.json`, which `python3 tools/hub_data.py` writes from each public
repository's `epic` issues and latest release (the source and the states of
`swarm-routing/.github` `tools/epics/epics.py`; never edit the file by hand;
a failed request writes nothing). The build makes no API call for it: with
no file, or a repository missing from it, that status reads "status not
available" and the build succeeds. To change a status, change the issues,
then re-run `tools/hub_data.py` in a PR, or let `release-sync.yml` do it (weekly and on every org release, in the `bot/hub-data` PR, #108). What an issue cannot say (region,
`group`: the profile's section, checked by `render_hub.py`; place,
glyph, tagline, summary, links, facts, package tree, sources) changes in
`site/hub/projects.json` (cite the repository's AGENTS.md; never a status, a
quest or a benchmark number, rule 12; only public repositories:
`render_hub.py` refuses others and `hub_data.py` never reads them). A change to the game is a
change to `site/anthocnet/`; a newer AntHocNet core, docs or API is a
`protocols.lock` bump PR.

Releases elsewhere in the org reach the site without a hand step (epic #120):
every release sends `org-release` (`repository_dispatch`, from
swarm-routing/.github's `reusable-release.yml` and AntHocNet's
`release.yml`), and `.github/workflows/release-sync.yml` redeploys Pages
(citation, references, DOIs), opens the `bot/hub-data` PR when the hub data
changed, opens or updates the `bot/lock` PR when a pin moves
(`tools/lock.py carry` takes the open `bot/lock` PR's pins first, then
`tools/lock.py release <repo> <tag>`: the released repository's entries to the
tag's commit, every other entry to its latest release, so the branch, rebuilt
from `main` each run, keeps every pending bump, #459; never backwards; the full
gate decides it), and opens one `[release-sync] <repo> <tag>` issue (never rewritten once it exists),
written by `tools/release_sync.py`, for the facts that need judgement; work it
with the `release-sync` skill (`.claude/skills/release-sync/`). A weekly run
does the same as a backstop (every pin to its latest release, a ticket for any
release of the last 14 days that has none). The PRs need the org bot's token
(`BOT_APP_ID`/`BOT_APP_PRIVATE_KEY`, else `ORG_BOT_TOKEN`): a PR opened with
`GITHUB_TOKEN` would run no checks.

## Golden rules (invariants — do not break)

Org-wide (1–9), then this repo's own.

<!-- org-sync:begin org-rules -->
1. **Licensing per directory, as AntHocNet** ([`LICENSING.md`](LICENSING.md);
   AntHocNet [LICENSING.md](https://github.com/swarm-routing/AntHocNet/blob/main/LICENSING.md),
   [ADR-0028](https://github.com/swarm-routing/AntHocNet/blob/main/docs/adr/0028-core-is-dual-licensed.md)). A
   simulator-free `core/` and the standalone tooling are `MIT OR GPL-2.0-only`;
   ns-3 modules, the site, docs and data are `GPL-2.0-only`. Every original
   `.h`/`.hpp`/`.cc`/`.cpp`/`.go`/`.py`/`.sh` starts with
   `// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)` +
   `// SPDX-License-Identifier: <MIT OR GPL-2.0-only | GPL-2.0-only>` (`#`
   comments where needed), matching its directory in `LICENSING.md`; an
   outside contributor may add their own `Copyright (c) <year> <Name>` line
   beneath the org line, never replace it, and signs off every commit (DCO,
   CONTRIBUTING "Outside contributions"). CI (`reusable-licence-check.yml`)
   checks the SPDX line, and the org line's place when a header names more
   than one holder; a header with a single, other holder (a replaced org line,
   or third-party code) passes it, so review catches that. A new directory
   gets its row in `LICENSING.md` in the same PR.
2. **The licence boundary only goes one way.** GPL code may use the dual
   parts; dual code never pulls GPL-only code in: a `core/` file includes only
   the C++ standard library, other `core/` files and the dual-licensed `core/`
   of a dependency pinned by commit and declared as the `core-deps` input of
   every workflow that runs the licence check (one calling
   `reusable-licence-check.yml`, or one calling `reusable-ns3-ci.yml`, which
   forwards it; workflow file names differ per repo), each with the same pin,
   with `core-roots` naming the repo's own `core/`
   (without it the check skips core includes; a protocol's `core/` on
   swarm-core's; CI checks it, `check-headers --core-dep`), and a dual script imports no GPL-only code. Code coming from AntHocNet keeps its
   licence: its `core/`/`tools/` (dual) may land in dual or GPL paths here; its
   `ns3/` modules and `web/` (GPL-2.0-only) only in GPL paths. Third-party code
   (AntHocNet's vendored `aomdv`/`gpsr`, IITP RAS) lands only in GPL paths with
   its provenance recorded. Write clean implementations against public ns-3
   interfaces rather than copying ns-3's `src/aodv`/`src/olsr`.
3. **Wire formats are POD + versioned.** Control headers are
   simulator-independent POD structs with bounds-checked little-endian
   readers/writers, a leading version byte, and deterministic roundtrip + fuzz
   tests. Changing a field or its units bumps the version byte.
4. **No contrib module named `core`** (collides with ns-3's `src/core`). The
   shared module is `swarm-core` (`#include "ns3/swarm-core-module.h"`), and
   every protocol builds on it, AntHocNet included: `core/` on its `core/`, the
   ns-3 adapter on `SwarmRoutingBase` (swarm-routing/swarm-adapter-ns3#14).
5. **Determinism.** A fixed `--seed=<N>` gives byte-identical output. All
   randomness through the simulator's seeded streams or an injected RNG port;
   never libc `rand()`, wall-clock time, or unordered-container iteration order
   in anything that reaches an output.
6. **Comparisons are paired.** Per-seed deltas across >= 20 seeds, emitting the
   canonical `##CONFIG##`, `##RUN##`, `##BENCH##`, `##DIAG##` lines. A
   comparator arm (a protocol we did not design) counts only after its three
   gates: a fidelity sheet from its paper, the per-PR delivery smoke, and an
   anchor reproducing the paper's own trend. Non-paper mechanisms ship
   default-off (CONTRIBUTING invariant 9).
7. **Keep bounded structures bounded** (visited paths, dedup histories, queues
   carry a configured cap).
8. **CI hygiene.** Actions pinned by full commit SHA with a `# vX.Y.Z` comment;
   buildx caches scoped per profile; transient artifacts `retention-days` <= 7.
   Every job that runs steps has a `timeout-minutes` cap (a job that only
   calls a reusable workflow cannot take one: the called workflow's jobs carry it), and every apt, npm or installer step
   its own, sized from recent green runs; `apt-get update` runs with
   `--error-on=any` inside a shell retry. Ubuntu mirror outages are the usual
   cause of a red run.
9. **Nothing shipped depends on `.claude/`.** Skills hold procedures; scripts
   that anything shipped needs live in `tools/` (AntHocNet ADR-0014).
<!-- org-sync:end org-rules -->
10. **No routing logic in the site.** A simulation in the browser runs a protocol's own `core/` compiled to WebAssembly; the site only renders (AntHocNet ADR-0021).
11. **Browser simulations stay deterministic**: randomness drawn into named locals, no libm trig in mobility, `-ffp-contract=off`, native-vs-WASM traces byte-identical (AntHocNet golden rule 9).
12. **Leaderboard numbers come from `benchmarks` data**, regenerated by a script, never edited by hand.
13. **The site is GPL-2.0-only, like AntHocNet's `web/`**, so `web/` code may be reused as-is; only `tools/` is dual.

## Conventions

<!-- org-sync:begin conventions -->
- Issues follow the org taxonomy ([CONTRIBUTING.md](https://github.com/swarm-routing/.github/blob/main/CONTRIBUTING.md#issues), from
  [AntHocNet ADR-0013](https://github.com/swarm-routing/AntHocNet/blob/main/docs/adr/0013-track-bugs-and-findings-as-issues.md)): one type label
  (`bug`/`enhancement`/`chore`/`documentation`/`verification`, plus `epic` for
  umbrellas), area label(s) (`protocol`/`adapter`/`ns3`/`benchmark`/
  `observability`/`packaging`/`ci`/`learn-site`/`literature`), one `model:*`
  suggestion (a model on the Claude Pro plan), one `priority:P1|P2|P3` on
  non-epic issues (none on an epic), and a `release:vX.Y.Z` label only when
  a release in the repository's ladder (`docs/roadmap.md`, else the org
  ROADMAP's release train) gates the issue: that label set is the version's
  scope, released when its issues are done (CONTRIBUTING "Cutting a
  release"). Labels come from `.github`'s `labels.json`, applied to every
  repository as soon as it changes (never deleting one); a release version
  it lacks is added there (and to CONTRIBUTING's label table), or, in a
  repository that keeps its own release labels (AntHocNet), created with
  `gh label create release:vX.Y.Z`.
- Issue bodies: **Context** (evidence, numbers, links) · **Scope** ·
  **Acceptance criteria** (checkboxes) · **Depends on** (cross-repo form
  `swarm-routing/<repo>#N`) · **References**. Children of an epic say "Part of
  #N" and are linked as sub-issues. Comments you post end with the Claude Code
  footer.
- Issues migrated from AntHocNet carry `migrated` and start with *Migrated from
  `danieljoppi/AntHocNet#N`*.
- Epics are listed in a public repository's README `## Epics` and the org
  [ROADMAP](https://github.com/swarm-routing/.github/blob/main/ROADMAP.md#epics),
  generated from the `epic` issues by `.github`'s `tools/epics/epics.py`. An
  open epic is Planned (no sub-issue closed) or In progress (some closed); it
  is Done or Dropped only once the epic itself is closed (completed or not
  planned). The lists follow the issues with no hand step: an issue change
  that can move them makes the org-managed `epics-changed.yml` run org-bot's
  `epics` task, which opens the refresh PRs. Never edit a generated section
  by hand; private repositories keep none.
<!-- org-sync:end conventions -->

## Git workflow

<!-- org-sync:begin git-workflow -->
- Branch from `main` (`claude/<short-topic>`), one focused change per PR.
- **Always open a PR to `main`** once the branch is pushed — every change is
  tracked through one.
- **PRs are squash-merged** (the only merge method enabled). The PR title is
  the commit on `main`: a lowercase Conventional Commit, `type(scope)!:
  subject`, type one of `feat fix docs style refactor perf test build ci
  chore revert`, subject starting lowercase.
- Push with `git push -u origin <branch>`; merge when CI is green.
- **`main` takes no direct push**, in any repo: its ruleset requires a PR and
  the required checks, not an up-to-date branch. Bots push `bot/<name>`
  branches and open PRs; a release is the bump PR from `bot/release`, tagged
  after it merges (CONTRIBUTING "Cutting a release").
- A PR behind `main` may merge as it is. Update it
  (`gh api -X PUT "repos/<owner>/<repo>/pulls/<n>/update-branch"`, the PR's
  base repository) only when `main` changed what it touches (a template, a
  workflow, a required check), then merge after its CI. Never update a
  merge-queue PR by hand: enable auto-merge and the queue tests it on the
  latest `main` (CONTRIBUTING "Merge when CI is green"). Never force-push a
  branch someone else pushed. A behind `bot/release` PR: dispatch the release
  `bump` again.
- **Settings are code.** Settings, rulesets, required checks and the Actions
  allowlist change only by a PR to the repo's `[settings]` in
  `.github/org-sync.toml` or to `templates/rulesets/` in
  `swarm-routing/.github`, never in the UI or by a direct API write. A
  rulesets change applies on merge, a `[settings]` change on its push through
  the org-managed `settings-apply.yml` (swarm-routing/.github#569). A required
  check runs on every PR (no `paths:` filter; skip work inside a gate job) and
  is named exactly as its check run. A new third-party action goes into
  `defaults.json` `selected_actions` (`templates/rulesets/`) in swarm-routing/.github
  before or with the workflow that uses it, or `repo-settings` refuses the repo.
<!-- org-sync:end git-workflow -->

<!-- org-sync:begin skills -->
## Agent skills

The org's procedures ship as the Claude Code plugin **`swarm-routing`**
([`swarm-routing/skills`](https://github.com/swarm-routing/skills)), which this
repository's `.claude/settings.json` enables; other agents install the same
skills with `npx skills add swarm-routing/skills` ([skills.sh](https://skills.sh)).
A skill is the procedure; its script does the work without it (golden rule 9),
so an agent without the skill starts from the script. Plugin missing? Run
`claude plugin marketplace update swarm-routing` and start a new session.

| Task | Script (any agent; in `swarm-routing/.github` unless named) | Skill |
|---|---|---|
| Bring a repository onto the org templates, or fix drift | `tools/org-sync/org_sync.py` | `org-repo` |
| Write or review a protocol's paper-fidelity sheet (`docs/fidelity.md`) | `tools/fidelity/fidelity.py` | `fidelity-sheet` |
| Check a diff against the org golden rules before a PR or review | `tools/protocol-review/check_invariants.py` | `protocol-review` |
| Bring the README, AGENTS/CLAUDE/CONTEXT and docs/ to the org standard | `tools/docs-review/check_docs.py` | `docs-review` |
| Find new papers on a topic, or confirm a reference (free sources only) | `tools/lit-search/lit_search.py` | `lit-search` |
| Write or review docs/references.bib (every paper and org release relied on, confirmed from its record) | `tools/fidelity/fidelity.py` (bib), `tools/zenodo/zenodo.py` | `references` |
| Take open pull requests from review to merge | `tools/pr-status/pr_status.py` | `pr-shepherd` |
| Measure what the agent files cost a session, or where its tokens went | `swarm-routing/skills` `tools/token-audit/token_audit.py` | `token-audit` |
| Register for the OpenSSF Best Practices badge, or check the answers | `cmd/bestpractices` (Go) | `bestpractices` |
| Check or bump the release a repository builds on (`swarm-core.lock`, `ns3-tools.lock`) | `tools/checks/release_lock.py`, `tools/checks/check-swarm-core-pin.py` | `dependency-bump` |
| Repair or add a port of the org's vcpkg registry | `swarm-routing/vcpkg-registry` `tools/port_bump.py` | `vcpkg-port` |
| Cut a release on the maintainer's request, and its aftercare | `tools/release/release_check.py`, `tools/zenodo/zenodo.py` | `release` |
| Run a benchmark campaign from a plan | `swarm-routing/sim-tools` `python/ns3_tool/campaign.py` | `ns3-campaign` |
| Record a reviewed SonarQube Cloud false positive or accepted finding | `tools/sonar-triage/sonar_triage.py` | `sonar-triage` |
| Coordinate workers across repositories (tickets, PRs, handoffs) | `tools/issues/handoff.py`, `tools/status/status.py`, `tools/issues/criteria.py` | `orchestrate` |

A skill only this repository uses lives in its own `.claude/skills/`; one two
repositories need moves to the plugin. Skills that file, cite and extract
papers stay in the maintainer's private library; a public skill may point to
them, never carry their content.
<!-- org-sync:end skills -->

<!-- org-sync:begin agent-defaults -->
## Working defaults

Condensed from [andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills).

- **Assumptions:** state the ones that matter. Ask only when the choice
  belongs to the maintainer (a default, a published number, a cell, the
  scope), with your recommendation and its reason, never the options alone.
  Otherwise pick the sensible option, say which, and keep going: long
  unattended runs, like campaigns, depend on that.
- **Simplicity:** the least code that solves the task. No speculative
  features, configurability or abstractions for one use.
- **Surgical diffs:** every changed line traces to the request. Match the
  surrounding style. Mention unrelated dead code rather than deleting it, and
  remove only the orphans your own change created. Update the doc or ADR of a
  documented decision you change.
- **Verifiable goals:** a bug gets a reproducing test first; a refactor passes
  before and after. Finish when the check passes, not when the code looks right.

## Session habits

- **Handoffs are always a ticket**: work in flight at a session's end, or a
  handoff asked for, is an issue from the *Handoff* template (label
  `handoff`), never a file in the repo; a session continuing a handoff
  updates that issue. Continued work starts from the newest open `handoff`
  issue for it, a new task from the request; close the issue, and any older
  one it superseded, when its work is done ([AntHocNet ADR-0013](https://github.com/swarm-routing/AntHocNet/blob/main/docs/adr/0013-track-bugs-and-findings-as-issues.md) item 5).
- **Attach only the repositories the task needs**: every request loads each
  attached repository's agent files.
- **Start from the record, not from memory:** the matching `handoff` issue,
  then the issue's acceptance criteria, then `main`. Check a claim against its
  source before it goes into an issue or a PR.
- **Script what repeats**: a check or lookup run more than a few times
  becomes a script in `tools/` that prints a summary; read the verdict, not
  the raw data (AntHocNet ADR-0014).
- **Automate what can be automated** (org CONTRIBUTING invariant 8): a step
  stays manual only when no API or permission exists for it, or the
  maintainer reserves the decision; list it in swarm-routing/.github#568.
- **Measure before cutting or adding agent text** with the `token-audit`
  skill (`swarm-routing/skills` `tools/token-audit/token_audit.py`). MCP
  servers, plugins, token habits and the long form of each pitfall below:
  [`docs/agents.md`](https://github.com/swarm-routing/.github/blob/main/docs/agents.md)
  in swarm-routing/.github (ADR-0005).

## Response style — caveman (token economy)

Answer in tight, low-filler prose: no hedging, pleasantries or preamble; same
information, fewer output tokens. **The record stays full:** code, commands,
paths, error text and benchmark numbers byte-for-byte, and commit messages,
PR bodies, ADRs, `docs/` and issue threads detailed (AntHocNet's AC_BE_NQOS /
A2 investigation was recoverable only from thorough threads). Caveman the
chat, not the record.

## Agent pitfalls

- **Before every push, run `make check`** (none: the "Build & verify"
  commands; `make pre-push TITLE='…'` where it exists) **and check the PR
  title** (Git workflow): a skipped step costs a CI round
  (swarm-routing/.github#586).
- `gh api … -F body=@file` reads the file; `-f body=@file` posts the literal
  text `@file`.
- When the permission system refuses a command (a merge, say), stop and report
  it. Never retry it another way, and never ask another agent to run it.
- Edit files with the editor tools, never a shell heredoc or `sed -i`, and
  touch one repository per command (swarm-routing/.github#578).
- Stage files by name, never `git add -A`; keep build output in `.gitignore`
  (swarm-routing/.github#644).
- A Go test reads only files under `cmd/` or `internal/` (`testdata/`)
  (swarm-routing/.github#587).
- Clean up only your own directory, never a shared one
  (swarm-routing/.github#644).
- Search an output the harness saved to a file (`grep`, `head`, `sed -n`),
  never read it whole; wait on a PR with `pr_status.py wait` or `wait
  --merged`, not by subscribing to its activity (swarm-routing/.github#794).
- A PR body's `Closes #N` closes the issue on merge; write `Part of #N` while
  acceptance criteria remain open.
- Before saying a tool or check is missing, look at `main` (`git fetch`,
  `origin/main`), not a stale local checkout.
- Write another repository's issue in full, `swarm-routing/<repo>#N`, also in
  a list or range: a bare `#N` links to the repository the text is in
  (swarm-routing/.github#277). An ns-3 item is its GitLab URL (or link text
  `nsnam/ns-3-dev#N`); text bound for ns-3's GitLab names ours by full GitHub
  URL (CONTRIBUTING "ns-3 bugs (RCAPA)").
- An issue called done in `ROADMAP.md` or an AGENTS.md is not evidence: read
  its acceptance criteria (swarm-routing/.github#274).
- Change text inside `org-sync:begin/end` markers only through
  `swarm-routing/.github` `templates/`, then org-bot's refresh PRs; never add
  such commits to an unrelated PR (swarm-routing/.github#236).
- With a merge queue, merge by enabling auto-merge (squash); a direct merge is
  refused (HTTP 405). Only the required checks (`rules/branches/main`) gate
  a merge; a report-only check (`codecov/patch`, Sonar) is triaged, not
  waited on. Merge an outside contributor's PR only after `dco` passed on its
  head, and never push to it (swarm-routing/.github#288; CONTRIBUTING "Merge
  when CI is green").
- `review / coderabbit` is required (swarm-routing/.github#294), so
  auto-merge may be enabled at once; still fix or answer every CodeRabbit
  thread before resolving it, and call a PR thread-free only after
  `pulls/N/comments` and the reviews show none. Where the gate is not
  required yet, wait with `pr_status.py gate REPO#N`
  (swarm-routing/.github#238).
- Never add a `Signed-off-by` trailer, for the maintainer or anyone else.
- Never delete a stale branch or ask the maintainer to: org-bot's daily
  `branch-sweep` does (swarm-routing/.github#595).
- Releases are cut on request only, once the version's `release:vX.Y.Z`
  issues and its ladder exit criteria are done; never approve a gated publish;
  recover a failed publish with "Re-run all jobs"; read a DOI from Zenodo,
  never type it; never dispatch the site's `release-sync.yml` by hand
  (swarm-routing/.github#571).
- Cite a paper by its `https://doi.org/<DOI>` link, read from its record
  (`lit-search`), or a DOI-less work by its publisher's page; never point into
  or name the private paper library.
- Never dismiss a security alert or handle a leaked secret: both are the
  maintainer's; review `security-autofix.yml`'s PRs like any other
  (swarm-routing/.github#629).
- A suspected bug gets its RCAPA ticket before any investigation, pausing
  other work: ns-3 in swarm-routing/sim-tools, a published-library
  regression in its repository. Open it with swarm-routing/.github
  `tools/rcapa/rcapa.py open` (the API sets no form labels), log each step
  (`rcapa.py log`). Workarounds link the ID; upstream reports go only through
  swarm-routing/ns3-upstream-report; `git tag --contains` decides, never
  memory (CONTRIBUTING "RCAPA"; swarm-routing/.github#952).
- Coordination (swarm-routing/.github#1140): tags by `campaign-tag.yml`
  (maintainer; orchestrator: reviewed frozen plans), no REST `git/refs`
  write (use `git push`); say "needs <repo>" first; reply to `@parent`;
  tick boxes, then close; a post-merge review: a normal "do not merge" PR.
<!-- org-sync:end agent-defaults -->

## Where to look

| You want to… | Go to |
|--------------|-------|
| The game and its adapter | `site/anthocnet/` (AntHocNet's `web/`, README there), AntHocNet `docs/learn-campaign.md`, the `learn-site` skill (`.claude/skills/learn-site/`) |
| How the site consumes protocol code | `docs/adr/0001-the-site-builds-protocols-from-pinned-commits.md`, `protocols.lock`, `tools/build-site.sh` |
| How a second protocol joins the game (the host/node seam, one module per protocol) | `docs/adr/0002-one-simulator-one-glue-class-per-protocol.md` (accepted, #377; #13); the seam: `site/sim/include/arena_sim/world.h` (`IHost`, `IProtocolNode`, `Frame`) |
| How the core is compiled to WebAssembly, proven identical, packaged and deployed | `docs/pipeline.md` (the record), `/pipeline/` (`pipeline_page()` in `tools/render_hub.py`; keep the two in step) |
| The hub's facts, map and diagrams | `site/hub/projects.json`, `tools/render_hub.py`, `tools/diagrams.py` |
| Sync the site with a release of another org repository | `.github/workflows/release-sync.yml` (epic #120); the `[release-sync]` issue and the `release-sync` skill (`.claude/skills/release-sync/`); `tools/lock.py bump`, `tools/release_sync.py` |
| The /images/ page: which packages, their tags and digests | `tools/images_data.py` (PACKAGES, NOT_LISTED) → `data/images.json` (`images-data.yml`, daily); `images_page` in `tools/render_hub.py`; an image's title and description come from its labels or index annotations |
| A project's status, quests, or the colony level | the repository's issues, then `tools/hub_data.py` → `data/hub.json`; the rule: `repo_status` in `tools/render_hub.py` |
| The plan: site only here, cores built from pinned protocol commits | epic #3 (decision 2026-11-03); children #7 ADR, #8 scaffold, #9 game move, #10 docs/API, #11 cutover, #12 leaderboard, #13 second protocol; AntHocNet's half swarm-routing/AntHocNet#850 |
| Learn-site issues migrated from AntHocNet | #21 campaign epic (AntHocNet#562; children #22, #23), #24 mesh smoke flake (#751) |
| The org's invariants, labels, issue shape | [`swarm-routing/.github` CONTRIBUTING.md](https://github.com/swarm-routing/.github/blob/main/CONTRIBUTING.md) |
| The reference implementation and its history | [`swarm-routing/AntHocNet`](https://github.com/swarm-routing/AntHocNet) (`AGENTS.md`, `CONTEXT.md`, `docs/adr/`) |
| Pick up open work | this repo's issues — highest open `priority:P*` first; newest open `handoff` issue for work in flight |
