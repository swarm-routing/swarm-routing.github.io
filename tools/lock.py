#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Read protocols.lock (ADR-0001): the protocol commits the site builds from.

projects.lock has the same format: the other C++ projects whose class docs
(and docs/) the site publishes, each at a release (#334, #437). Every command
reads it with `--file projects.lock` first.

Usage:  python3 tools/lock.py [--file <lock>] <command>   any command below, on <lock>
        python3 tools/lock.py <name> repo|commit|tag   one field
        python3 tools/lock.py pin <name> <owner/repo> <tag>   add <name> at release <tag> (the
                                                       commit read from the tag, #334)
        python3 tools/lock.py names                    every entry's name, one per line
        python3 tools/lock.py --check                  validate the file
        python3 tools/lock.py bump <name> [--to <tag>]  move <name> to a release (#121)
        python3 tools/lock.py bump --all               move every entry to its latest release
        python3 tools/lock.py release <owner/repo> <tag>   a release: its entries to <tag>, every
                                                       other entry to its latest release (#459)
        python3 tools/lock.py carry <file>             take the pins of <file> (the open bot/lock
                                                       PR's lock) that are ahead of this one (#459)
        python3 tools/lock.py --self-test

bump resolves the tag to its commit with `git ls-remote` (the peeled commit of
an annotated tag) and rewrites that entry's line only; without --to it takes
the repository's latest release (not a draft, not a pre-release) from the
GitHub REST API (a token in GH_TOKEN or GITHUB_TOKEN is sent when set). An
entry already at the tag is left alone (with --all, also one whose latest
release is behind its pin: reported as skipped), and an entry is never moved backwards:
the new commit must contain the pinned one (the REST API's compare says
`ahead`), else bump refuses and writes nothing (a protocol's latest release
can be older than a pin taken from its main, as AntHocNet's v2.6.1 is). It prints one line per entry, and
`changed: <name> <tag>` for each one it moved. release-sync.yml runs it and
opens the bot/lock PR; by hand it is the same command, then a PR.
Stdlib only.
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCK = os.path.join(ROOT, "protocols.lock")
LOCKS = {"protocols.lock": LOCK, "projects.lock": os.path.join(ROOT, "projects.lock")}  # what --file names
FIELDS = ("repo", "commit", "tag")
NAME = re.compile(r"^[A-Za-z][A-Za-z0-9._-]*$")
REPO = re.compile(r"^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$")
SHA = re.compile(r"^[0-9a-f]{40}$")
TAG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]*$")


def read(path: str = LOCK) -> dict[str, dict[str, str]]:
    """Every entry, keyed by name; raises ValueError on a malformed line."""
    out: dict[str, dict[str, str]] = {}
    with open(path, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            line = line.split("#", 1)[0].strip()
            if not line:
                continue
            parts = line.split()
            if len(parts) != 4:
                raise ValueError(f"line {n}: expected 4 fields, got {len(parts)}")
            name, repo, commit, tag = parts
            if not NAME.match(name):
                raise ValueError(f"line {n}: bad name {name!r}")
            if not REPO.match(repo):
                raise ValueError(f"line {n}: bad repo {repo!r}")
            if not SHA.match(commit):
                raise ValueError(f"line {n}: commit must be a full 40-char SHA, got {commit!r}")
            if name in out:
                raise ValueError(f"line {n}: duplicate name {name!r}")
            out[name] = {"repo": repo, "commit": commit, "tag": tag}
    return out


def ls_remote(repo: str, tag: str) -> str:
    """The commit a tag points to (peeled when annotated); ValueError if absent."""
    if not REPO.match(repo) or not TAG.match(tag):
        raise ValueError(f"bad repo or tag: {repo!r} {tag!r}")
    ref = f"refs/tags/{tag}"
    out = subprocess.run(["git", "ls-remote", f"https://github.com/{repo}.git", ref, ref + "^{}"],
                         capture_output=True, text=True, timeout=60, check=False)
    if out.returncode != 0:
        raise ValueError(f"git ls-remote {repo} {tag}: {out.stderr.strip()}")
    refs = dict(reversed(line.split("\t", 1)) for line in out.stdout.splitlines() if "\t" in line)
    commit = refs.get(ref + "^{}") or refs.get(ref)
    if not commit or not SHA.match(commit):
        raise ValueError(f"{repo} has no tag {tag!r}")
    return commit


def latest_release(repo: str) -> str:
    """The tag of the repository's latest release (GitHub's: no draft, no pre-release)."""
    tag = api_json(f"repos/{repo}/releases/latest").get("tag_name", "")
    if not TAG.match(tag):
        raise ValueError(f"{repo}: latest release has a bad tag {tag!r}")
    return tag


def api_json(path: str) -> dict:
    req = urllib.request.Request("https://api.github.com/" + path, headers={
        "Accept": "application/vnd.github+json", "User-Agent": "lock-bump"})
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise ValueError(f"GET {path}: HTTP {e.code}") from None
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise ValueError(f"GET {path}: {e}") from None


def forward(repo: str, old: str, new: str) -> bool:
    """True when commit `new` contains commit `old` (the move goes forward)."""
    return api_json(f"repos/{repo}/compare/{old}...{new}").get("status") in ("ahead", "identical")


def bump(names: list[str], to: str | None, path: str = LOCK,
         resolve=ls_remote, latest=latest_release, ahead=forward, strict: bool = True) -> list[str]:
    """Move each named entry to `to` (else its latest release); return the names moved.

    Rewrites only the entries' own lines, so comments and order stay. Raises
    ValueError before writing anything when a name, tag or commit is wrong.
    """
    entries = read(path)
    moves: dict[str, tuple[str, str]] = {}
    for name in names:
        if name not in entries:
            raise ValueError(f"no entry {name!r}")
        e = entries[name]
        tag = to or latest(e["repo"])
        if not TAG.match(tag):
            raise ValueError(f"bad tag {tag!r}")
        commit = resolve(e["repo"], tag)
        if (commit, tag) == (e["commit"], e["tag"]):
            print(f"{name}: already at {tag} ({commit[:12]})")
            continue
        if not ahead(e["repo"], e["commit"], commit):
            if not strict:  # --all: report it and move the others
                print(f"{name}: skipped, {tag} ({commit[:12]}) is behind the pinned {e['commit'][:12]}")
                continue
            raise ValueError(f"{name}: {tag} ({commit[:12]}) does not contain the pinned "
                             f"{e['commit'][:12]}; a bump never moves backwards")
        print(f"{name}: {e['tag']} {e['commit'][:12]} -> {tag} {commit[:12]}")
        moves[name] = (commit, tag)
    write(path, moves)
    return sorted(moves)


def write(path: str, moves: dict[str, tuple[str, str]]) -> None:
    """Rewrite each moved entry's line (commit, tag) in place, validated, through a temporary file."""
    if moves:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines(keepends=True)
        for i, line in enumerate(lines):
            parts = line.split("#", 1)[0].split()
            if len(parts) == 4 and parts[0] in moves:
                commit, tag = moves[parts[0]]
                tail = line[len(line.rstrip("\n")):]
                comment = line.rstrip("\n").split("#", 1)[1] if "#" in line else None
                lines[i] = " ".join((parts[0], parts[1], commit, tag)) + (f"  #{comment}" if comment else "") + tail
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write("".join(lines))
        read(tmp)  # still valid before it replaces the file
        os.replace(tmp, path)


def in_temp(path: str) -> bool:
    """Whether `path` is under the temp directory or the runner's RUNNER_TEMP (where `carry`'s pending lock lives)."""
    temps = [os.path.realpath(d) for d in (tempfile.gettempdir(), os.environ.get("RUNNER_TEMP") or tempfile.gettempdir())]
    return any(os.path.realpath(path).startswith(t + os.sep) for t in temps)


def carry(pending: str, path: str = LOCK, resolve=ls_remote, ahead=forward) -> list[str]:
    """Take the pins of `pending` (the open bot/lock PR's protocols.lock) that are ahead of `path`'s.

    The bot/lock branch is rebuilt from main on every run, so a pin the open
    PR carries, at a tag that need not be any repository's latest release,
    would be lost (#459). Each is checked before it is taken: same repository,
    its tag still resolves to its commit, and the commit contains the pinned
    one; one that fails is reported and left out. Returns the names moved.
    """
    entries, theirs = read(path), read(pending)
    moves: dict[str, tuple[str, str]] = {}
    for name, p in theirs.items():
        e = entries.get(name)
        if e is None or e["repo"] != p["repo"] or (p["commit"], p["tag"]) == (e["commit"], e["tag"]):
            continue
        if not TAG.match(p["tag"]) or resolve(p["repo"], p["tag"]) != p["commit"]:
            print(f"{name}: pending {p['tag']} ({p['commit'][:12]}) is not that tag's commit; left out")
            continue
        if not ahead(e["repo"], e["commit"], p["commit"]):
            print(f"{name}: pending {p['tag']} ({p['commit'][:12]}) is behind the pinned {e['commit'][:12]}; left out")
            continue
        print(f"{name}: {e['tag']} {e['commit'][:12]} -> {p['tag']} {p['commit'][:12]} (pending)")
        moves[name] = (p["commit"], p["tag"])
    write(path, moves)
    return sorted(moves)


def release(repo: str, tag: str, path: str = LOCK, resolve=ls_remote, latest=latest_release,
            ahead=forward) -> list[str]:
    """A release of `repo` at `tag` (release-sync.yml's release mode); return the names moved.

    Its entries go to `tag`, strictly, and every other entry to its latest
    release, as --all does (one behind its pin is skipped). The bot/lock branch
    each run pushes is made from main and replaces the one before, so it must
    carry every pending bump, not only this release's (#459; `carry` takes the
    open PR's own pins first). Both groups are worked on a copy that replaces
    `path` only when both succeeded: a failure writes nothing.
    """
    entries = read(path)
    mine = [n for n, e in entries.items() if e["repo"] == repo]
    others = sorted(n for n in entries if n not in mine)
    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(path))) as d:
        work = os.path.join(d, "protocols.lock")
        with open(path, encoding="utf-8") as src, open(work, "w", encoding="utf-8") as dst:
            dst.write(src.read())
        moved = bump(mine, tag, work, resolve, latest, ahead) if mine else []
        moved += bump(others, None, work, resolve, latest, ahead, strict=False)
        if moved:
            os.replace(work, path)
    return sorted(moved)


def self_test() -> None:
    good = "# c\nA o/r " + "a" * 40 + " v1\n\nB o/s " + "b" * 40 + " -  # trailing\n"
    bad = ["A o/r abc v1\n", "A o/r " + "a" * 40 + "\n", "A bad " + "a" * 40 + " -\n",
           ("A o/r " + "a" * 40 + " -\n") * 2]
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "lock")
        with open(p, "w") as f:
            f.write(good)
        got = read(p)
        assert got["B"] == {"repo": "o/s", "commit": "b" * 40, "tag": "-"}, got
        for text in bad:
            with open(p, "w") as f:
                f.write(text)
            try:
                read(p)
            except ValueError:
                continue
            raise AssertionError(f"accepted {text!r}")
        # bump: a fake remote and a fake release list
        tags = {("o/r", "v2"): "c" * 40, ("o/s", "v9"): "d" * 40}
        resolve = lambda repo, tag: tags[(repo, tag)] if (repo, tag) in tags else (_ for _ in ()).throw(ValueError("no tag"))  # noqa: E731
        latest = lambda repo: {"o/r": "v2", "o/s": "v9"}[repo]  # noqa: E731
        behind = {"e" * 40}  # a tag whose commit is older than the pin
        tags[("o/r", "v0")] = "e" * 40
        ahead = lambda repo, old, new: new not in behind  # noqa: E731
        with open(p, "w") as f:
            f.write(good)
        assert bump(["A"], "v2", p, resolve, latest, ahead) == ["A"]
        got = read(p)
        assert got["A"] == {"repo": "o/r", "commit": "c" * 40, "tag": "v2"}, got
        assert got["B"]["commit"] == "b" * 40, "an entry not named moved"
        text = open(p).read()
        assert text.startswith("# c\n") and "\n\nB o/s" in text and "# trailing" in text, text
        assert bump(["A"], "v2", p, resolve, latest, ahead) == [], "an entry at its tag moved again"
        assert bump(sorted(read(p)), None, p, resolve, latest, ahead) == ["B"]  # --all: latest release
        assert read(p)["B"] == {"repo": "o/s", "commit": "d" * 40, "tag": "v9"}
        tags[("o/s", "v9")] = "e" * 40  # B's latest release now behind its pin: --all skips it
        assert bump(sorted(read(p)), None, p, resolve, latest, ahead, strict=False) == []
        tags[("o/s", "v9")] = "d" * 40
        # release: two releases in a row, each job starting from the same main (#459). The second
        # job's branch replaces the first's, so it must carry the first release's bump too.
        base = "A o/r " + "a" * 40 + " v1\nB o/s " + "b" * 40 + " v8\n"  # both at their latest release
        tags[("o/s", "v8")] = "b" * 40
        first = lambda repo: {"o/r": "v2", "o/s": "v8"}[repo]  # noqa: E731  (o/r has just released v2)
        with open(p, "w") as f:
            f.write(base)
        assert release("o/r", "v2", p, resolve, first, ahead) == ["A"]
        with open(p, "w") as f:
            f.write(base)  # the second job checks out main again: A not yet moved there
        assert release("o/s", "v9", p, resolve, latest, ahead) == ["A", "B"], "a pending bump was dropped"
        assert read(p)["A"]["tag"] == "v2" and read(p)["B"]["tag"] == "v9"
        assert release("o/x", "v1", p, resolve, latest, ahead) == [], "a repo not in the lock moved something"
        # release is one write: the released entry's bump succeeds, then another's lookup fails
        with open(p, "w") as f:
            f.write(base)
        def down(repo):
            if repo == "o/s":
                raise ValueError("GET repos/o/s/releases/latest: HTTP 502")
            return "v2"
        try:
            release("o/r", "v2", p, resolve, down, ahead)
            raise AssertionError("release accepted a failed lookup")
        except ValueError:
            assert open(p).read() == base, "a failed release wrote the file"
        # carry: the open bot/lock PR pins A at a pre-release, ahead of A's latest release (v2);
        # a later release of B rebuilds from main and must keep it
        tags[("o/r", "v3-rc1")] = "f" * 40
        behind.add("c" * 40)  # from here A's latest release (v2) is behind the pre-release
        pending = os.path.join(d, "pending")
        with open(pending, "w") as f:
            f.write("A o/r " + "f" * 40 + " v3-rc1\nB o/s " + "b" * 40 + " v8\nC o/z " + "1" * 40 + " v1\n")
        with open(p, "w") as f:
            f.write(base)
        assert carry(pending, p, resolve, ahead) == ["A"], "the pending pin was not carried (C: not in main)"
        assert release("o/s", "v9", p, resolve, latest, ahead) == ["B"]  # A: v2 is behind v3-rc1, skipped
        assert read(p)["A"]["tag"] == "v3-rc1" and read(p)["B"]["tag"] == "v9", read(p)
        for wrong in ("A o/r " + "9" * 40 + " v3-rc1\n",   # not that tag's commit
                      "A o/r " + "e" * 40 + " v0\n",       # behind main's pin
                      "A o/q " + "f" * 40 + " v3-rc1\n"):  # another repository
            with open(pending, "w") as f:
                f.write(wrong)
            with open(p, "w") as f:
                f.write(base)
            assert carry(pending, p, resolve, ahead) == [] and open(p).read() == base, wrong
        with open(p, "w") as f:
            f.write(good)
        before = open(p).read()
        for names, to in ((["Z"], "v2"), (["A"], "v3"), (["A"], "bad tag"), (["A"], "v0")):
            try:
                bump(names, to, p, resolve, latest, ahead)
            except ValueError:
                assert open(p).read() == before, "a failed bump wrote the file"
                continue
            raise AssertionError(f"bump {names} {to} accepted")
    # pin (#334): a new entry at a release, its commit from the tag; --file reads another lock of this format
    with tempfile.TemporaryDirectory() as d:
        other = os.path.join(d, "projects.lock")
        fake = {("o/core", "v2"): "c" * 40}
        resolve = lambda repo, tag: fake[(repo, tag)] if (repo, tag) in fake else (_ for _ in ()).throw(ValueError("no tag"))  # noqa: E731
        pin("core", "o/core", "v2", other, resolve)
        assert read(other) == {"core": {"repo": "o/core", "commit": "c" * 40, "tag": "v2"}}, read(other)
        for args in (("core", "o/core", "v2"), ("x", "o/x", "v9"), ("bad name", "o/x", "v1")):
            try:
                pin(*args, other, resolve)
            except ValueError:
                continue
            raise AssertionError(f"pin {args} accepted")
        assert read(other) == {"core": {"repo": "o/core", "commit": "c" * 40, "tag": "v2"}}, "a refused pin wrote the file"
        # a last line with no newline: the new entry still goes on its own line, written through a checked copy
        fake[("o/two", "v1")] = "d" * 40
        with open(other, "w", encoding="utf-8") as f:
            f.write("core o/core " + "c" * 40 + " v2")
        pin("two", "o/two", "v1", other, resolve)
        assert sorted(read(other)) == ["core", "two"] and not os.path.exists(other + ".tmp"), open(other).read()
        # --file takes this repository's two locks by name, nothing else; carry reads only a temp copy
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            assert main(["--file", other, "names"]) == 2 and main(["--file", "../protocols.lock", "names"]) == 2
        # both temp roots under the test's control, wherever the checkout is (it may itself be under /tmp)
        roots = os.path.join(d, "temp")
        os.makedirs(roots)
        saved = tempfile.tempdir, os.environ.get("RUNNER_TEMP")
        tempfile.tempdir, os.environ["RUNNER_TEMP"] = roots, roots
        try:
            inside = os.path.join(roots, "pending.lock")
            shutil.copy(other, inside)
            assert in_temp(inside) and not in_temp(other) and not in_temp(roots), (inside, other)
            with contextlib.redirect_stderr(err):
                assert main(["carry", other]) == 2 and main(["carry", os.path.join(roots, "..", "x.lock")]) == 2
        finally:
            tempfile.tempdir = saved[0]
            if saved[1] is None:
                os.environ.pop("RUNNER_TEMP", None)
            else:
                os.environ["RUNNER_TEMP"] = saved[1]
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            assert main(["--file", "projects.lock", "names"]) == 0 and main(["--file", "protocols.lock", "names"]) == 0
        assert out.getvalue().split() == list(read(LOCKS["projects.lock"])) + list(read()), out.getvalue()
    names = list(read())  # the real file parses
    assert names and names[0] == "AntHocNet" and all(re.fullmatch(r"[A-Za-z0-9-]+", n) for n in names), names  # `names`: safe as shell words
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        assert main(["names"]) == 0
    assert out.getvalue().split() == names, "the names command prints every entry's name, in the file's order"
    print("lock.py self-test: ok")


def pin(name: str, repo: str, tag: str, path: str = LOCK, resolve=ls_remote) -> None:
    """Add entry `name` for `repo` at release `tag` (its commit read from the tag, never typed); an entry
    that exists is moved with bump, not here."""
    if not NAME.match(name) or not REPO.match(repo) or not TAG.match(tag):
        raise ValueError(f"bad name, repo or tag: {name!r} {repo!r} {tag!r}")
    entries = read(path) if os.path.isfile(path) else {}
    if name in entries:
        raise ValueError(f"{name} is pinned already ({entries[name]['tag']}): move it with bump")
    commit = resolve(repo, tag)
    text = ""
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            text = f.read()
    if text and not text.endswith("\n"):
        text += "\n"  # a last line without its newline would merge with the new one
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(f"{text}{name} {repo} {commit} {tag}\n")
    try:
        read(tmp)  # still valid before it replaces the file, as write() does
    except ValueError:
        os.remove(tmp)
        raise
    os.replace(tmp, path)
    print(f"{name}: {repo} {tag} {commit[:12]} (pinned)")


def main(argv: list[str]) -> int:
    # Any lock of this format: protocols.lock by default, projects.lock with --file (#334).
    path = LOCK
    if argv[:1] == ["--file"] and len(argv) >= 2:
        # Only this repository's own locks, by name: a command-line path never reaches a file elsewhere.
        if argv[1] not in LOCKS:
            print(f"lock.py: --file takes {' or '.join(LOCKS)}, not {argv[1]!r}", file=sys.stderr)
            return 2
        path, argv = LOCKS[argv[1]], argv[2:]
    name_of = os.path.basename(path)
    if argv == ["--self-test"]:
        self_test()
        return 0
    if argv == ["--check"]:
        print(f"{name_of}: {len(read(path))} entries ok")
        return 0
    if argv[:1] == ["pin"] and len(argv) == 4:
        try:
            pin(argv[1], argv[2], argv[3], path)
        except ValueError as e:
            print(f"lock.py pin: {e}; nothing written", file=sys.stderr)
            return 1
        print(f"changed: {argv[1]} {argv[3]}")
        return 0
    if argv[:1] == ["bump"]:
        rest = argv[1:]
        to = None
        if len(rest) >= 2 and rest[-2] == "--to":
            to, rest = rest[-1], rest[:-2]
        strict = True
        if rest == ["--all"] and to is None:
            names, strict = sorted(read(path)), False
        elif len(rest) == 1 and not rest[0].startswith("-"):
            names = rest
        else:
            print(__doc__, file=sys.stderr)
            return 2
        try:
            moved = bump(names, to, path, strict=strict)
        except ValueError as e:
            print(f"lock.py bump: {e}; nothing written", file=sys.stderr)
            return 1
        for name in moved:
            e = read(path)[name]
            print(f"changed: {name} {e['tag']}")
        return 0
    if argv[:1] == ["release"] and len(argv) == 3:
        try:
            moved = release(argv[1], argv[2], path)
        except ValueError as e:
            print(f"lock.py release: {e}; nothing written", file=sys.stderr)
            return 1
        for name in moved:
            print(f"changed: {name} {read(path)[name]['tag']}")
        return 0
    if argv[:1] == ["carry"] and len(argv) == 2:
        # The pending lock is a copy release-sync.yml writes to the runner's temp directory (or a test's).
        pending = os.path.realpath(argv[1])
        if not in_temp(pending):
            print(f"lock.py carry: {argv[1]!r} is not under the temp directory", file=sys.stderr)
            return 2
        try:
            moved = carry(pending, path)
        except ValueError as e:
            print(f"lock.py carry: {e}; nothing written", file=sys.stderr)
            return 1
        for name in moved:
            print(f"changed: {name} {read(path)[name]['tag']}")
        return 0
    if argv == ["names"]:
        print("\n".join(read(path)))
        return 0
    if len(argv) == 2 and argv[1] in FIELDS:
        entries = read(path)
        if argv[0] not in entries:
            print(f"lock.py: no entry {argv[0]!r}", file=sys.stderr)
            return 1
        print(entries[argv[0]][argv[1]])
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
