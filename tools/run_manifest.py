# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# Vendored from swarm-routing/benchmarks tools/validate_run.py at f3f0bf2280d320ba18013f89cf017577c220bc95:
# its manifest check only (`validate_run.py manifest`), with schemas/manifest.schema.json as SCHEMA, unchanged.
# One change: the known marker contracts are MARKERS, those tools/results_data.py reads. Refresh by copying both again.
"""Is a benchmark run's manifest valid? (tools/results_data.py, #56)

A copy, so that benchmarks supplies data and never code or a pattern to match:
what a data pin names must not run beside the release bot's token or in the
build of the site. A manifest of a newer schema is refused until this is
refreshed.
"""

import datetime
import json
import re
import sys

MANIFEST = "manifest.json"
BASE_TAG = re.compile(r":([0-9]+\.[0-9]+(?:\.[0-9]+)?)-")
# <commit7>-<basesha7>, or with the -optimized profile suffix that
# swarm-routing/.github reusable-ns3-image.yml appends to every tag it pushes.
CAMPAIGN_TAG = re.compile(r"^([0-9a-f]{7})-([0-9a-f]{7})(-optimized)?$")
# A campaign image's package: <repo>-dev, or <repo>-ns3-campaign before
# swarm-routing/.github#370. Any other package is a release image (<repo>, or
# <repo>-ns3 before #370); the base packages are neither.
CAMPAIGN_REPO = re.compile(r"-(ns3-campaign|dev)$")
BASE_REPOS = {"ghcr.io/swarm-routing/ns3", "ghcr.io/swarm-routing/ns3-dev"}

# --- the JSON Schema subset ---------------------------------------------------

TYPES = {
    "object": lambda v: isinstance(v, dict),
    "array": lambda v: isinstance(v, list),
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
}


def _same(a, b):
    return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def schema_errors(inst, schema, root, path="manifest"):
    """Every way `inst` breaks `schema`, as 'path: reason' strings."""
    if "$ref" in schema:
        ref = schema["$ref"]
        if not ref.startswith("#/$defs/"):
            return [f"{path}: unsupported $ref {ref}"]
        return schema_errors(inst, root["$defs"][ref[len("#/$defs/") :]], root, path)
    errs = []
    if "type" in schema and not TYPES[schema["type"]](inst):
        return [f"{path}: expected {schema['type']}, got {type(inst).__name__}"]
    if "const" in schema and not _same(inst, schema["const"]):
        errs.append(f"{path}: must be {json.dumps(schema['const'])}")
    if "enum" in schema and not any(_same(inst, e) for e in schema["enum"]):
        errs.append(f"{path}: must be one of {', '.join(map(json.dumps, schema['enum']))}")
    if isinstance(inst, str):
        if "pattern" in schema and not re.search(schema["pattern"], inst):
            errs.append(f"{path}: {inst!r} does not match {schema['pattern']}")
        if len(inst) < schema.get("minLength", 0):
            errs.append(f"{path}: shorter than {schema['minLength']}")
    if TYPES["number"](inst) and "minimum" in schema and inst < schema["minimum"]:
        errs.append(f"{path}: below the minimum {schema['minimum']}")
    if isinstance(inst, list):
        if len(inst) < schema.get("minItems", 0):
            errs.append(f"{path}: {len(inst)} items, at least {schema['minItems']} required")
        if schema.get("uniqueItems"):
            seen = [json.dumps(i, sort_keys=True) for i in inst]
            if len(set(seen)) != len(seen):
                errs.append(f"{path}: items are not unique")
        if "items" in schema:
            for i, item in enumerate(inst):
                errs += schema_errors(item, schema["items"], root, f"{path}[{i}]")
    if isinstance(inst, dict):
        for key in schema.get("required", []):
            if key not in inst:
                errs.append(f"{path}: missing required '{key}'")
        props = schema.get("properties", {})
        for key, val in inst.items():
            if key in props:
                errs += schema_errors(val, props[key], root, f"{path}.{key}")
            elif schema.get("additionalProperties") is False:
                errs.append(f"{path}: unknown field '{key}'")
            elif isinstance(schema.get("additionalProperties"), dict):
                errs += schema_errors(val, schema["additionalProperties"], root, f"{path}.{key}")
    if "anyOf" in schema:
        branches = [schema_errors(inst, s, root, path) for s in schema["anyOf"]]
        if all(branches):
            errs.append(f"{path}: matches none of its forms ({'; '.join(b[0] for b in branches)})")
    return errs


# schemas/markers/v<N>.json
MARKERS = {1}
SCHEMA = json.loads(r"""
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://github.com/swarm-routing/benchmarks/blob/main/schemas/manifest.schema.json",
  "title": "benchmarks run manifest, schema version 1",
  "description": "runs/<yyyy-mm-dd>-<campaign>/manifest.json: everything needed to reproduce one run (golden rule 11). tools/validate_run.py enforces this file with a stdlib interpreter of the keywords it uses, then checks what JSON Schema cannot (the directory name, tag/field agreement, file hashes, seeds and ##PROV## lines in the data). A field change bumps schema_version.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schema_version",
    "campaign",
    "date",
    "base_image",
    "campaign_image",
    "modules",
    "harness",
    "scenarios",
    "preregistration",
    "seeds",
    "commands",
    "markers",
    "files"
  ],
  "properties": {
    "schema_version": {
      "description": "This manifest schema's version.",
      "const": 1
    },
    "campaign": {
      "description": "The campaign id: the run directory is <date>-<campaign>.",
      "type": "string",
      "pattern": "^[a-z0-9]([a-z0-9-]*[a-z0-9])?$"
    },
    "date": {
      "description": "The UTC date the campaign was dispatched (YYYY-MM-DD).",
      "type": "string",
      "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"
    },
    "base_image": {
      "description": "The ns-3 base image the campaign image is built FROM (ns3, or ns3-dev before swarm-routing/.github#370): the immutable versioned tag and its digest (golden rules 11 and 13: the optimized profile).",
      "type": "object",
      "additionalProperties": false,
      "required": ["ref", "digest", "ns3_version", "profile"],
      "properties": {
        "ref": {
          "description": "ghcr.io/swarm-routing/ns3:<ver>[-<base>]-optimized-<sha7> (ns3-dev: before swarm-routing/.github#370), or that tag with -r<run id>-<attempt> for a later image of the same commit (swarm-routing/sim-containers#356); never a rolling tag.",
          "type": "string",
          "pattern": "^ghcr\\.io/swarm-routing/ns3(-dev)?:[0-9]+\\.[0-9]+(\\.[0-9]+)?(-(debian|slim|alpine))?-optimized-[0-9a-f]{7}(-r[0-9]+-[0-9]+)?$"
        },
        "digest": {"$ref": "#/$defs/digest"},
        "ns3_version": {
          "description": "The ns-3 release in the tag.",
          "type": "string",
          "pattern": "^[0-9]+\\.[0-9]+(\\.[0-9]+)?$"
        },
        "profile": {
          "description": "Benchmarks run on the optimized image (golden rule 13).",
          "const": "optimized"
        }
      }
    },
    "campaign_image": {
      "description": "The image every cell pulled by digest: a campaign image <repo>-dev:<commit7>-<basesha7> or <commit7>-<basesha7>-optimized (the tag reusable-ns3-image.yml pushes; <repo>-ns3-campaign before swarm-routing/.github#370), or a release image <repo>:<version>-optimized (<repo>-ns3 before #370; swarm-routing/.github#107). Never the base package, never a rolling tag.",
      "type": "object",
      "additionalProperties": false,
      "required": ["ref", "digest"],
      "properties": {
        "ref": {
          "type": "string",
          "pattern": "^ghcr\\.io/swarm-routing/[a-z0-9._-]+:[A-Za-z0-9._-]+$"
        },
        "digest": {"$ref": "#/$defs/digest"}
      }
    },
    "modules": {
      "description": "Every ns-3 module built into the campaign image, at the commit built: the protocols under test, swarm-core, routing-bench and each arm the plan names.",
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["name", "repo", "commit"],
        "properties": {
          "name": {
            "description": "The contrib module name (e.g. routing-bench, swarm-core, ara).",
            "type": "string",
            "pattern": "^[a-z0-9][a-z0-9-]*$"
          },
          "repo": {
            "description": "owner/name on github.com.",
            "type": "string",
            "pattern": "^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$"
          },
          "commit": {"$ref": "#/$defs/commit"}
        }
      }
    },
    "harness": {
      "description": "The program that printed the marker lines and the module that holds it (one of modules).",
      "type": "object",
      "additionalProperties": false,
      "required": ["program", "module"],
      "properties": {
        "program": {"type": "string", "pattern": "^[a-z0-9][a-z0-9-]*$"},
        "module": {"type": "string", "pattern": "^[a-z0-9][a-z0-9-]*$"}
      }
    },
    "scenarios": {
      "description": "Each scenario (cell) of the campaign, its arms and its parameters.",
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["name", "arms", "parameters"],
        "properties": {
          "name": {"type": "string", "pattern": "^[a-z0-9][a-z0-9._-]*$"},
          "arms": {
            "description": "The arms (protocols) the data must carry ##RUN## rows for.",
            "type": "array",
            "minItems": 1,
            "uniqueItems": true,
            "items": {"type": "string", "pattern": "^[A-Za-z][A-Za-z0-9_-]*$"}
          },
          "parameters": {
            "description": "The harness flags of this cell, by name (as in its ##CONFIG##); {} when the pre-registration file gives them.",
            "type": "object"
          }
        }
      }
    },
    "preregistration": {
      "description": "The plan written before the run: a file in the run directory (listed in files) or a pinned URL (a blob at a commit, or an issue). This schema alone accepts both, so a manifest checked on its own (validate_run.py manifest, the example) may point to an issue; a run is stricter (validate_run.py check, #89): its plan file must be TOML with a `reference` among every scenario's arms, or its URL a suite pinned at a commit, so its verdict can name the reference arm.",
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "required": ["path"],
          "properties": {"path": {"$ref": "#/$defs/relpath"}}
        },
        {
          "type": "object",
          "additionalProperties": false,
          "required": ["url"],
          "properties": {"url": {"type": "string", "pattern": "^https://github\\.com/[^\\s]+$"}}
        }
      ]
    },
    "seeds": {
      "description": "The RngRun values every arm of every scenario ran (golden rule 6: paired, >= 20).",
      "type": "array",
      "minItems": 20,
      "uniqueItems": true,
      "items": {"type": "integer", "minimum": 1}
    },
    "commands": {
      "description": "The exact command lines run, in order (dispatch and harness).",
      "type": "array",
      "minItems": 1,
      "items": {"type": "string", "minLength": 1}
    },
    "markers": {
      "description": "The marker-line contract the data follows: a version in schemas/markers/.",
      "type": "object",
      "additionalProperties": false,
      "required": ["schema_version"],
      "properties": {
        "schema_version": {"type": "integer", "minimum": 1}
      }
    },
    "files": {
      "description": "Every file of the run directory except manifest.json, with its sha256. A cell holds marker lines and names its scenario.",
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["path", "sha256", "kind"],
        "properties": {
          "path": {"$ref": "#/$defs/relpath"},
          "sha256": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
          "kind": {"enum": ["cell", "preregistration", "other"]},
          "scenario": {"type": "string", "pattern": "^[a-z0-9][a-z0-9._-]*$"}
        }
      }
    },
    "supersedes": {
      "description": "A correction names the run it replaces and the issue that says why (golden rule 10).",
      "type": "object",
      "additionalProperties": false,
      "required": ["run", "issue"],
      "properties": {
        "run": {
          "type": "string",
          "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]([a-z0-9-]*[a-z0-9])?$"
        },
        "issue": {
          "type": "string",
          "pattern": "^https://github\\.com/swarm-routing/[A-Za-z0-9._-]+/issues/[0-9]+$"
        }
      }
    },
    "notes": {
      "description": "Free text: anything a reader needs that no field holds.",
      "type": "string"
    }
  },
  "$defs": {
    "digest": {"type": "string", "pattern": "^sha256:[0-9a-f]{64}$"},
    "commit": {"type": "string", "pattern": "^[0-9a-f]{40}$"},
    "relpath": {
      "description": "A path inside the run directory: relative, no '..', no leading '/'.",
      "type": "string",
      "pattern": "^(?!/)(?!.*(^|/)\\.\\.(/|$))[A-Za-z0-9._/-]+$"
    }
  }
}
""")

# --- the manifest's own consistency ------------------------------------------


def manifest_errors(m, run_name=None):
    """Schema, then the checks that need no data. `run_name` is the directory's name."""
    errs = schema_errors(m, SCHEMA, SCHEMA)
    if errs:
        return errs  # the semantic checks below assume the shape
    try:
        datetime.date.fromisoformat(m["date"])
    except ValueError:
        errs.append(f"date: {m['date']} is not a calendar date")
    if run_name is not None and run_name != f"{m['date']}-{m['campaign']}":
        errs.append(f"directory {run_name} is not <date>-<campaign> = {m['date']}-{m['campaign']}")
    base = m["base_image"]
    tag_ver = BASE_TAG.search(base["ref"]).group(1)
    if tag_ver != base["ns3_version"]:
        errs.append(f"base_image: tag names ns-3 {tag_ver}, ns3_version says {base['ns3_version']}")
    if base["digest"] == m["campaign_image"]["digest"]:
        errs.append("campaign_image: same digest as the base image (the modules are not in it)")
    commits = [mod["commit"] for mod in m["modules"]]
    names = [mod["name"] for mod in m["modules"]]
    if len(set(names)) != len(names):
        errs.append("modules: a module is listed twice")
    ref = m["campaign_image"]["ref"]
    repo, tag = ref.rsplit(":", 1)
    if "latest" in tag:
        errs.append(f"campaign_image: {ref} is a rolling tag (golden rule 11)")
    elif repo in BASE_REPOS:
        errs.append(f"campaign_image: {repo} is the base image, not a campaign or release image")
    elif CAMPAIGN_REPO.search(repo):
        t = CAMPAIGN_TAG.match(tag)
        if not t:
            errs.append(f"campaign_image: tag {tag} is not <commit7>-<basesha7>[-optimized]")
        elif not any(c.startswith(t.group(1)) for c in commits):
            errs.append(f"campaign_image: tag commit {t.group(1)} is none of the modules' commits")
    elif not tag.endswith("-optimized"):
        errs.append(
            f"campaign_image: release tag {tag} is not <version>-optimized (golden rule 13)"
        )
    if m["harness"]["module"] not in names:
        errs.append(f"harness: module {m['harness']['module']} is not in modules")
    scen = [s["name"] for s in m["scenarios"]]
    if len(set(scen)) != len(scen):
        errs.append("scenarios: a scenario is listed twice")
    paths = [f["path"] for f in m["files"]]
    if len(set(paths)) != len(paths):
        errs.append("files: a path is listed twice")
    if MANIFEST in paths:
        errs.append("files: manifest.json lists itself")
    for f in m["files"]:
        if f["kind"] == "cell" and f.get("scenario") not in scen:
            errs.append(f"files: cell {f['path']} names no scenario of the manifest")
        if f["kind"] != "cell" and "scenario" in f:
            errs.append(f"files: {f['path']} is not a cell but names a scenario")
    for s in scen:
        if not any(f["kind"] == "cell" and f.get("scenario") == s for f in m["files"]):
            errs.append(f"scenarios: {s} has no cell file")
    prereg = m["preregistration"].get("path")
    listed_prereg = [f["path"] for f in m["files"] if f["kind"] == "preregistration"]
    if prereg is not None and prereg not in listed_prereg:
        errs.append(f"preregistration: {prereg} is not a files entry of kind preregistration")
    if prereg is None and listed_prereg:
        errs.append("files: a preregistration file is listed but the manifest points to a URL")
    if m["markers"]["schema_version"] not in MARKERS:
        errs.append(
            f"markers: schema_version {m['markers']['schema_version']} has no "
            "schemas/markers/v<N>.json"
        )
    sup = m.get("supersedes")
    if sup and run_name is not None and sup["run"] == run_name:
        errs.append("supersedes: a run cannot supersede itself")
    return errs


# --- the self-test (not vendored) ---------------------------------------------


def self_test():
    """A valid manifest is accepted; one change at a time, every rule refuses it for its own reason."""
    a, h = "a" * 40, "0" * 64
    cell = {"path": "cells/g.txt", "kind": "cell", "scenario": "g", "sha256": h}
    plan = {"path": "plan.md", "kind": "preregistration", "sha256": h}
    repo = "ghcr.io/swarm-routing/"
    good = {
        "schema_version": 1, "campaign": "x", "date": "2026-01-02", "seeds": list(range(1, 21)), "commands": ["run"],
        "base_image": {"ref": repo + "ns3:3.49-optimized-1a2b3c4", "digest": "sha256:" + h, "ns3_version": "3.49", "profile": "optimized"},
        "campaign_image": {"ref": repo + "ant:1.0.0-optimized", "digest": "sha256:" + "1" * 64},
        "modules": [{"name": "ant", "repo": "o/ant", "commit": a}], "harness": {"program": "run", "module": "ant"},
        "scenarios": [{"name": "g", "arms": ["ant"], "parameters": {}}], "preregistration": {"path": "plan.md"},
        "markers": {"schema_version": 1}, "files": [cell, plan],
    }
    run = "2026-01-02-x"
    assert manifest_errors(good, run) == [], manifest_errors(good, run)
    dev = good["campaign_image"] | {"ref": repo + "ant-dev:aaaaaaa-1a2b3c4-optimized"}
    assert manifest_errors(good | {"campaign_image": dev}, run) == []

    def image(ref):
        return {"campaign_image": good["campaign_image"] | {"ref": repo + ref}}

    for change, why in (
        ({"commands": "run"}, "expected array, got str"),
        ({"schema_version": True}, "must be 1"),
        ({"files": [plan | {"kind": "x"}]}, "must be one of"),
        ({"campaign": "X"}, "does not match"),
        ({"commands": [""]}, "shorter than 1"),
        ({"seeds": list(range(20))}, "below the minimum 1"),
        ({"seeds": [1]}, "1 items, at least 20 required"),
        ({"seeds": [1] * 20}, "items are not unique"),
        ({"harness": {"program": "run"}}, "missing required 'module'"),
        ({"new": 1}, "unknown field 'new'"),
        ({"files": [cell | {"path": "../g.txt"}]}, "does not match"),
        ({"preregistration": {}}, "matches none of its forms"),
        ({"date": "2026-02-30"}, "is not a calendar date"),
        ({"campaign": "y"}, "is not <date>-<campaign>"),
        ({"base_image": good["base_image"] | {"ns3_version": "3.48"}}, "tag names ns-3 3.49"),
        ({"base_image": good["base_image"] | {"digest": "sha256:" + "1" * 64}}, "same digest as the base image"),
        ({"modules": good["modules"] * 2}, "a module is listed twice"),
        (image("ant:latest"), "is a rolling tag"),
        (image("ns3:1.0-optimized"), "is the base image"),
        (image("ant-dev:1.0.0"), "is not <commit7>-<basesha7>"),
        (image("ant-dev:bbbbbbb-1a2b3c4"), "is none of the modules' commits"),
        (image("ant:1.0.0"), "is not <version>-optimized"),
        ({"harness": {"program": "run", "module": "bee"}}, "bee is not in modules"),
        ({"scenarios": good["scenarios"] * 2}, "a scenario is listed twice"),
        ({"files": [cell, plan, plan]}, "a path is listed twice"),
        ({"files": [cell, plan, plan | {"path": MANIFEST}]}, "lists itself"),
        ({"files": [cell | {"scenario": "z"}, plan]}, "names no scenario of the manifest"),
        ({"files": [cell, plan | {"scenario": "g"}]}, "is not a cell but names a scenario"),
        ({"files": [plan]}, "g has no cell file"),
        ({"files": [cell]}, "is not a files entry of kind preregistration"),
        ({"preregistration": {"url": "https://github.com/o/r"}}, "the manifest points to a URL"),
        ({"markers": {"schema_version": 2}}, "has no schemas/markers"),
        ({"supersedes": {"run": run, "issue": "https://github.com/swarm-routing/r/issues/1"}}, "cannot supersede itself"),
    ):
        errs = manifest_errors(good | change, run)
        assert any(why in e for e in errs), (why, errs)
    print("run_manifest.py self-test: ok")


if __name__ == "__main__":
    if sys.argv[1:] != ["--self-test"]:
        sys.exit("usage: run_manifest.py --self-test (tools/results_data.py uses the check)")
    self_test()
