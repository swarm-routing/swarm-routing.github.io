# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# Vendored from swarm-routing/benchmarks tools/validate_run.py at f3f0bf2280d320ba18013f89cf017577c220bc95:
# its manifest check only (`validate_run.py manifest`). Two changes: the schemas' directory is an argument, and a
# schema with a keyword this copy does not check is refused. Refresh by copying those functions again.
"""Is a benchmark run's manifest valid? (tools/results_data.py, #56)

A copy, so that benchmarks supplies data and never code: what a data pin names
must not run beside the release bot's token or in the build of the site.
"""

import datetime
import json
import os
import re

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

ANNOTATIONS = {"$schema", "$id", "title", "description", "$defs"}
KEYWORDS = {
    "$ref",
    "type",
    "const",
    "enum",
    "pattern",
    "minLength",
    "minimum",
    "items",
    "minItems",
    "uniqueItems",
    "properties",
    "required",
    "additionalProperties",
    "anyOf",
}
TYPES = {
    "object": lambda v: isinstance(v, dict),
    "array": lambda v: isinstance(v, list),
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
}


def unsupported_keywords(schema, where="$"):
    """Keywords of `schema` this interpreter does not enforce (must be none)."""
    out = []
    if isinstance(schema, dict):
        for k, v in schema.items():
            if k not in KEYWORDS and k not in ANNOTATIONS:
                out.append(f"{where}.{k}")
            if k in ("properties", "$defs"):
                for name, sub in v.items():
                    out += unsupported_keywords(sub, f"{where}.{k}.{name}")
            elif k == "items" or (k == "additionalProperties" and isinstance(v, dict)):
                out += unsupported_keywords(v, f"{where}.{k}")
            elif k == "anyOf":
                for i, sub in enumerate(v):
                    out += unsupported_keywords(sub, f"{where}.anyOf[{i}]")
    return out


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


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def known_marker_versions(schemas):
    out = {}
    for name in sorted(os.listdir(os.path.join(schemas, "markers"))):
        m = re.fullmatch(r"v([0-9]+)\.json", name)
        if m:
            out[int(m.group(1))] = load_json(os.path.join(schemas, "markers", name))
    return out


# --- the manifest's own consistency ------------------------------------------


def manifest_errors(m, schemas, run_name=None):
    """Schema, then the checks that need no data. `run_name` is the directory's name."""
    schema = load_json(os.path.join(schemas, "manifest.schema.json"))
    unknown = unsupported_keywords(schema)
    if unknown:
        return [f"manifest.schema.json: keywords this copy does not check: {', '.join(unknown)}"]
    errs = schema_errors(m, schema, schema)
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
    if m["markers"]["schema_version"] not in known_marker_versions(schemas):
        errs.append(
            f"markers: schema_version {m['markers']['schema_version']} has no "
            "schemas/markers/v<N>.json"
        )
    sup = m.get("supersedes")
    if sup and run_name is not None and sup["run"] == run_name:
        errs.append("supersedes: a run cannot supersede itself")
    return errs
