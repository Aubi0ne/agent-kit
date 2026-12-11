#!/usr/bin/env python3
"""Spike jetable (2026-12-10) — valide l'arbre `out/` contre les schémas Open Factory Spec v0.1.

Python est utilisé **uniquement pour ce Harness de vérification** (jsonschema + PyYAML déjà présents
sur le VPS) : rien de Python n'entre dans le kit. Le script valide, fichier par fichier, puis vérifie
les invariants que JSON Schema ne peut pas exprimer (SPEC.md §5).

Usage : python3 validate.py [--out <dir>]
"""
import json
import pathlib
import sys

import yaml
from jsonschema import Draft202012Validator

HERE = pathlib.Path(__file__).resolve().parent
SCHEMAS = HERE / "schemas"
OUT = pathlib.Path(sys.argv[sys.argv.index("--out") + 1]) if "--out" in sys.argv else HERE / "out"

DOCS = {path.name: json.loads(path.read_text(encoding="utf-8")) for path in sorted(SCHEMAS.glob("*.json"))}


def inline_refs(node):
    """Les schémas OFS ne référencent que `common.schema.json#/$defs/...` : on fusionne ce fichier
    et on réécrit les `$ref` en `#/$defs/...`, ce qui évite toute résolution d'URI."""
    if isinstance(node, dict):
        if isinstance(node.get("$ref"), str) and node["$ref"].startswith("common.schema.json#/"):
            node["$ref"] = node["$ref"][len("common.schema.json") :]
        for value in node.values():
            inline_refs(value)
    elif isinstance(node, list):
        for value in node:
            inline_refs(value)
    return node


def schema(name: str) -> Draft202012Validator:
    doc = json.loads(json.dumps(DOCS[name]))
    doc.setdefault("$defs", {}).update(DOCS["common.schema.json"]["$defs"])
    return Draft202012Validator(inline_refs(doc))


def frontmatter(path: pathlib.Path) -> tuple[dict, str]:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        raise SystemExit(f"{path} : frontmatter absent")
    _, fm, body = text.split("---\n", 2)
    return (yaml.safe_load(fm) or {}), body


def check(schema_name: str, path: pathlib.Path, payload: dict) -> list[str]:
    errors = [f"{path.relative_to(OUT)} : {e.message} (à {list(e.absolute_path)})" for e in schema(schema_name).iter_errors(payload)]
    return errors


def main() -> int:
    failures: list[str] = []
    checked = 0

    factory = yaml.safe_load((OUT / "factory.yaml").read_text(encoding="utf-8"))
    failures += check("factory.schema.json", OUT / "factory.yaml", factory)
    checked += 1

    workers = {}
    for path in sorted(OUT.glob("workers/*/worker.md")):
        fm, _ = frontmatter(path)
        workers[path.parent.name] = fm
        failures += check("worker.schema.json", path, fm)
        checked += 1

    automations = {}
    for path in sorted(OUT.glob("automations/*/automation.md")):
        fm, body = frontmatter(path)
        automations[path.parent.name] = (fm, body)
        failures += check("automation.schema.json", path, fm)
        checked += 1

    for path in sorted(OUT.glob("runners/*.yaml")):
        failures += check("runner.schema.json", path, yaml.safe_load(path.read_text(encoding="utf-8")))
        checked += 1

    scorers = {}
    for path in sorted(OUT.glob("scorers/*/scorer.md")):
        fm, body = frontmatter(path)
        scorers[path.parent.name] = (fm, body)
        failures += check("scorer.schema.json", path, fm)
        checked += 1

    suites = {}
    for path in sorted(OUT.glob("benchmarks/*/suite.yaml")):
        suites[path.parent.name] = yaml.safe_load(path.read_text(encoding="utf-8"))
        failures += check("benchmark-suite.schema.json", path, suites[path.parent.name])
        checked += 1

    tasks = {}
    for path in sorted(OUT.glob("benchmarks/*/tasks/*.yaml")):
        tasks.setdefault(path.parent.parent.name, {})[path.stem] = yaml.safe_load(path.read_text(encoding="utf-8"))
        failures += check("benchmark-task.schema.json", path, tasks[path.parent.parent.name][path.stem])
        checked += 1

    # --- invariants de SPEC.md §5 (non exprimables en JSON Schema) -----------------------------
    foremen = [name for name, fm in workers.items() if fm.get("workerRole") == "foreman"]
    if len(foremen) != 1:
        failures.append(f"workers : {len(foremen)} foreman au lieu d'un ({foremen})")

    blueprint = factory.get("blueprint") or {}
    stage_names: set[str] = set()
    stage_workers: list[str] = []

    def walk(stages: dict) -> None:
        for name, stage in (stages or {}).items():
            stage_names.add(name)
            stage_workers.append(stage["worker"])
            if "stages" in stage:
                walk(stage["stages"])

    if blueprint:
        walk(blueprint["stages"])
        if blueprint["worker"] not in workers:
            failures.append(f"blueprint : worker racine {blueprint['worker']} absent de workers/")
    for name in sorted(set(stage_workers)):
        if name not in workers:
            failures.append(f"blueprint : le worker {name} d'une stage est absent de workers/")

    for name, stage in (blueprint.get("stages") or {}).items():
        prompt = stage.get("prompt")
        if isinstance(prompt, dict) and not (OUT / prompt["file"]).is_file():
            failures.append(f"blueprint.{name} : prompt {prompt['file']} introuvable")

    for name, (fm, body) in automations.items():
        if fm.get("worker") and fm["worker"] not in workers:
            failures.append(f"automations/{name} : worker {fm['worker']} absent de workers/")
        if fm.get("stage") and fm["stage"] not in stage_names:
            failures.append(f"automations/{name} : stage {fm['stage']} absent du blueprint")
        if not body.strip():
            failures.append(f"automations/{name} : corps vide")

    for slug, (fm, body) in scorers.items():
        targets = [k for k in ("workers", "stages", "scopeMode") if fm.get(k)]
        if len(targets) != 1:
            failures.append(f"scorers/{slug} : {len(targets)} cibles (workers/stages/scopeMode), il en faut exactement une")
        if not body.strip():
            failures.append(f"scorers/{slug} : rubrique vide")
        scores = [label["score"] for label in fm.get("labels", [])]
        passing = fm.get("passingScore", 0.5)
        if not (any(s >= passing for s in scores) and any(s < passing for s in scores)):
            failures.append(f"scorers/{slug} : labels incohérents avec passingScore={passing}")

    for slug, suite in suites.items():
        listed = list(suite.get("tasks") or [])
        on_disk = list(tasks.get(slug, {}))
        if sorted(listed) != sorted(on_disk):
            failures.append(f"benchmarks/{slug} : tâches listées {listed} ≠ fichiers {on_disk}")
        for configuration in suite.get("configurations") or []:
            if configuration.get("worker") and configuration["worker"] not in workers:
                failures.append(f"benchmarks/{slug} : configuration vers worker inconnu {configuration['worker']}")

    for name, fm in workers.items():
        for repo in fm.get("requiredRepos") or []:
            declared = any(r["owner"] == repo["owner"] and r["name"] == repo["name"] for r in factory.get("repositories") or [])
            if not declared:
                failures.append(f"workers/{name} : requiredRepos {repo['owner']}/{repo['name']} absent de factory.yaml")

    print(f"{checked} fichiers validés contre les schémas OFS v0.1")
    if failures:
        print(f"\n{len(failures)} échec(s) :")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    print("0 échec de schéma, 0 invariant violé")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
