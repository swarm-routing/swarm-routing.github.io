# swarm-routing.github.io

<!-- org-sync:begin badges -->
| Group | Badges |
| --- | --- |
| Build | [![CI](https://github.com/swarm-routing/swarm-routing.github.io/actions/workflows/pages.yml/badge.svg)](https://github.com/swarm-routing/swarm-routing.github.io/actions/workflows/pages.yml) |
| Release | [![Release](https://img.shields.io/github/v/release/swarm-routing/swarm-routing.github.io?sort=semver&cacheSeconds=1800)](https://github.com/swarm-routing/swarm-routing.github.io/releases) [![Cite](https://img.shields.io/badge/cite-CITATION.cff-blue)](CITATION.cff) [![Licence: GPL-2.0-only, tools/ MIT OR GPL-2.0-only](https://img.shields.io/badge/licence-GPL--2.0--only%2C%20tools%2F%20MIT%20OR%20GPL--2.0--only-blue)](LICENSING.md) |
| Trust | [![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/swarm-routing/swarm-routing.github.io/badge)](https://scorecard.dev/viewer/?uri=github.com/swarm-routing/swarm-routing.github.io) [![OpenSSF Best Practices](https://www.bestpractices.dev/projects/16821/badge)](https://www.bestpractices.dev/projects/16821) |
| Community & docs | [![Open RCAPA](https://img.shields.io/github/issues/swarm-routing/swarm-routing.github.io/rcapa?label=open%20RCAPA&color=blue)](https://github.com/swarm-routing/swarm-routing.github.io/blob/main/docs/rcapa/README.md) [![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-yellow)](https://www.conventionalcommits.org) |
<!-- org-sync:end badges -->

**Colony Arena**, the swarm-routing organisation's site:
<https://swarm-routing.github.io/>.

- `/` — the colony map of every org project, the public repositories' package
  structure, the epics in progress as a quest log, and the architecture as
  diagrams; every status, quest and the colony level is computed from the
  repositories' issues (`data/hub.json`, written by `tools/hub_data.py`);
- `/projects/<project>/` — a page per project: what it does, UML diagrams,
  package structure, quests, how to cite it (from its `CITATION.cff`) and its
  references with their DOI links (`/arena/<project>/`, the address until #102,
  redirects, and so do the old pages of the repositories renamed on 2026-11-22:
  `/projects/ns3-swarm-core/`, `/projects/ns3-tools/` and
  `/projects/ns3-containers/` lead to `/projects/swarm-adapter-ns3/`,
  `/projects/sim-tools/` and `/projects/sim-containers/`); `/projects/` lists them and `/references/` lists every work once;
- `/AntHocNet/` — AntHocNet's game, with its docs at `/AntHocNet/docs/` and
  API at `/AntHocNet/api/`;
- `/pipeline/` — how the site runs and ships: the compile, the parity proof,
  and the package-and-deploy pipeline as diagrams.

Every simulation runs a protocol's original C++ `core/`, compiled to
WebAssembly with Emscripten from its repository at the commit pinned in
[`protocols.lock`](protocols.lock). Nothing is vendored or rewritten in
JavaScript, and a native-vs-WebAssembly parity gate checks it byte for byte
([ADR-0001](docs/adr/0001-the-site-builds-protocols-from-pinned-commits.md);
the compile, the proof and the deploy step by step:
[docs/pipeline.md](docs/pipeline.md)).
Analytics: every page but a redirect (an old address) loads Google Tag
Manager (container `GTM-TS42HT9N`, set in [`tools/gtm.py`](tools/gtm.py),
#494), which runs the site's Google Analytics tags; nothing of it reaches the WebAssembly, and the offline game
never caches it. Google Consent Mode v2 is on (#499): its default comes before the loader on every page. In
the EEA, the UK and Switzerland `ad_storage`, `ad_user_data`, `ad_personalization` and
`analytics_storage` are denied, so Google Analytics gets cookieless pings only
(no cookie, no identifier kept between pages); elsewhere it sets its analytics cookies and counts page views
and visits. Advertising storage, ad user data and ad personalisation are denied everywhere. There is no
banner.
Build: `tools/build-site.sh` (see [AGENTS.md](AGENTS.md)). Licence: GPL-2.0-only,
`tools/` MIT OR GPL-2.0-only ([LICENSING.md](LICENSING.md)).

<!-- org-sync:begin develop -->
## Develop

New here? [docs/development.md](docs/development.md) is the developer guide:
the tools to install, how to get the code and its dependencies, how to
build, test, run and lint it, the Docker images, what CI checks and how to
read a red run. How changes are proposed, reviewed and released is the org's
[CONTRIBUTING.md](https://github.com/swarm-routing/.github/blob/main/CONTRIBUTING.md).
Where this repository sits among the org's layers and hosts:
[the org's architecture](https://github.com/swarm-routing/.github/blob/main/docs/architecture.md).
Whether a regression here gets an RCAPA (root cause analysis with corrective
and preventive actions), and how: [docs/rcapa/README.md](docs/rcapa/README.md).
<!-- org-sync:end develop -->

<!-- org-sync:begin citing -->
## Releases & citing

Versions follow [SemVer](https://semver.org). Each release is listed under [Releases](https://github.com/swarm-routing/swarm-routing.github.io/releases), built by the org's release workflow.

To cite this repository, use the “Cite this repository” button (from [CITATION.cff](CITATION.cff)). Its releases are not archived on Zenodo, so it has no DOI: name the release you used by its tag.

Please also cite the work it builds on:

- D. H. Joppi, *AntHocNet for NS-3*, 2026, [doi:10.5281/zenodo.20981979](https://doi.org/10.5281/zenodo.20981979). A tool this repository uses.
- G. Di Caro, F. Ducatelle, L. M. Gambardella, *AntHocNet: An Ant-Based Hybrid Routing Algorithm for Mobile Ad Hoc Networks*, Parallel Problem Solving from Nature - PPSN VIII, pp. 461–470, 2004, [doi:10.1007/978-3-540-30217-9_47](https://doi.org/10.1007/978-3-540-30217-9_47). The work this repository implements.

Using it in your work? Contributions are welcome, and citing it helps just as much.
<!-- org-sync:end citing -->

## Epics

<!-- epics:begin -->
<!-- Generated by swarm-routing/.github tools/epics/epics.py from the issues labelled `epic`; edit the issues, then re-run it. -->

What is planned and in progress here: the issues labelled [`epic`](https://github.com/swarm-routing/swarm-routing.github.io/issues?q=label%3Aepic). An epic's open sub-issues carry a `priority:*` and a `model:*` label, so a contributor or an AI agent can pick one up ([how issues work](https://github.com/swarm-routing/.github/blob/main/CONTRIBUTING.md#issues)). The whole org's plan: the [roadmap](https://github.com/swarm-routing/.github/blob/main/ROADMAP.md#epics).

| Epic | Status | Sub-issues closed |
|------|--------|-------------------|
| [#3](https://github.com/swarm-routing/swarm-routing.github.io/issues/3) Colony Arena: the one org site, built from the protocol repos | In progress | 7 / 7 |
| [#27](https://github.com/swarm-routing/swarm-routing.github.io/issues/27) Colony Arena polish: navigation, SEO, usability, search | In progress | 13 / 14 |
| [#92](https://github.com/swarm-routing/swarm-routing.github.io/issues/92) Colony Arena for researchers: a game that is good to play and leads to evidence | In progress | 17 / 20 |
| [#120](https://github.com/swarm-routing/swarm-routing.github.io/issues/120) release sync: every org release reaches the site, by a bot PR when it is mechanical and by a ticket an agent works with a skill when it is not | In progress | 5 / 5 |
| [#165](https://github.com/swarm-routing/swarm-routing.github.io/issues/165) developer experience: a newcomer can build, test and contribute from the docs alone | In progress | 2 / 2 |
| [#21](https://github.com/swarm-routing/swarm-routing.github.io/issues/21) Campaign mode: one chapter per network type, with a game UI | Planned | 0 / 2 |

<!-- epics:end -->
