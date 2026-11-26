"""Contrôle de structure d'un .gitlab-ci.yml, sans runner GitLab (lancé par tests/gitlab-ci.test.sh).

YAML valide (ancres comprises), cibles d'`extends` et de `needs` existantes, stages déclarés,
pas de `when` de niveau job à côté de `rules`, chaque job a un `script`, `parallel.matrix` bien formé.
Usage : uvx --with pyyaml python tests/gitlab-ci.check.py <fichier>…
"""

import sys

import yaml

RESERVED = {"default", "include", "stages", "variables", "workflow", "image", "services", "cache", "before_script", "after_script"}


def check(path: str) -> list[str]:
    with open(path, encoding="utf-8") as f:
        doc = yaml.safe_load(f)
    errors: list[str] = []
    keys = {k for k in doc if k not in RESERVED}
    jobs = {k: v for k, v in doc.items() if k in keys and not str(k).startswith(".")}
    stages = doc.get("stages", ["build", "test", "deploy"]) + [".pre", ".post"]

    def resolved(name: str, seen: tuple[str, ...] = ()) -> dict:
        node = doc[name]
        if not isinstance(node, dict):
            return {}
        merged: dict = {}
        parents = node.get("extends", [])
        for parent in [parents] if isinstance(parents, str) else parents:
            if parent not in keys:
                errors.append(f"{name} : extends « {parent} » introuvable")
            elif parent not in seen:
                merged.update(resolved(parent, (*seen, name)))
        merged.update(node)
        return merged

    for name in keys:
        if str(name).startswith(".") and not isinstance(doc[name], (dict, list)):
            errors.append(f"{name} : clé cachée de type inattendu")
    for name, raw in jobs.items():
        if not isinstance(raw, dict):
            errors.append(f"{name} : un job doit être un objet")
            continue
        job = resolved(name)
        if "rules" in raw and "when" in raw:
            errors.append(f"{name} : `when` de niveau job à côté de `rules` (le mettre dans la règle)")
        if "script" not in job and "trigger" not in job:
            errors.append(f"{name} : aucun script")
        if job.get("stage", "test") not in stages:
            errors.append(f"{name} : stage « {job.get('stage')} » non déclaré dans stages")
        for need in job.get("needs", []):
            target = need["job"] if isinstance(need, dict) else need
            if target not in jobs:
                errors.append(f"{name} : needs « {target} » n'est pas un job")
        matrix = (job.get("parallel") or {}).get("matrix") if isinstance(job.get("parallel"), dict) else None
        if matrix is not None and not (isinstance(matrix, list) and all(isinstance(m, dict) for m in matrix)):
            errors.append(f"{name} : parallel.matrix doit être une liste d'objets")
    return errors


failed = False
for path in sys.argv[1:]:
    problems = check(path)
    for p in problems:
        print(f"{path} : {p}")
    print(f"{'FAIL' if problems else 'ok  '} {path}")
    failed = failed or bool(problems)
sys.exit(1 if failed else 0)
