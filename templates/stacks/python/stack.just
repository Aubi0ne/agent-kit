# Profil Python : uv · ruff (lint + format) · pyright strict · import-linter (frontières) · deptry
# (dépendances) · pytest (+ testmon pour check-changed, + couverture). Fichier protégé par le guard.
# Tout contrôle passe par le ratchet (scripts/ratchet.sh) : lint, frontières et dépendances dans
# lint-baseline.tsv, types dans typecheck-baseline.tsv, couverture dans coverage-floor.tsv.
# La dette enregistrée peut baisser, jamais monter. lint et unit se limitent à $CHANGED_FILES s'il est défini.

# ── À adapter dans un dépôt existant (retrofit) ──────────────────────────────────
src := "src"           # dossier(s) du code, séparés par des espaces
pkgs := "app"          # package(s) du projet (deptry : first-party ; verify : python -m <premier>)
format_scope := "all"  # "changed" : format vérifié sur les seuls fichiers modifiés (legacy non reformaté)

py := "uv run --frozen --quiet"

# CI (toutes forges) : installation verrouillée des dépendances, après la toolchain.
ci-setup:
    uv sync --frozen

# Corrections automatiques des fichiers Python donnés (tout le dépôt sinon). Lancé par le pre-commit.
fix *files:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(printf '%s\n' {{ files }} | grep -E '\.pyi?$' || true)
    [ -n "{{ files }}" ] || targets=.
    [ -n "$targets" ] || exit 0
    {{ py }} ruff check --force-exclude --fix --exit-zero --quiet $targets
    {{ py }} ruff format --force-exclude --quiet $targets

lint:
    #!/usr/bin/env bash
    set -euo pipefail
    just _lint-report | ./scripts/ratchet.sh debt check lint-baseline.tsv
    targets=$(just _targets format)
    [ -z "$targets" ] || {{ py }} ruff format --force-exclude --check --quiet $targets

typecheck:
    @just _types-report | ./scripts/ratchet.sh debt check typecheck-baseline.tsv

unit:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "${CHANGED_FILES:-}" ]; then
      {{ py }} pytest -m "not integration and not live" -q --testmon || [ $? -eq 5 ]
      exit 0
    fi
    rm -f .coverage.json
    {{ py }} pytest -m "not integration and not live" -q --cov --cov-report=json:.coverage.json --cov-report=term-missing:skip-covered || [ $? -eq 5 ]
    just _coverage-report | ./scripts/ratchet.sh floor check coverage-floor.tsv

integration:
    @{{ py }} pytest -m integration -q || [ $? -eq 5 ]

# Contrats contre les vrais services ou leurs sandbox (STD-037, marqueur `live`) : hors `check` et
# `test`, à lancer à la main ou en CI planifiée avec les variables du service. Échoue sans elles.
integration-live:
    @{{ py }} pytest -m live -q || [ $? -eq 5 ]

# [TODO: CUSTOMIZE] scénario réel de .agents/skills/verify/SKILL.md ; celui-ci exerce la CLI d'exemple.
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    dir=${VERIFY_ARTIFACTS_DIR:-/tmp/verify}
    mkdir -p "$dir"
    {{ py }} python -m {{ replace_regex(pkgs, ' .*', '') }} Ada | tee "$dir/scenario.log"
    grep -qx 'Bonjour, Ada !' "$dir/scenario.log"

# Monte le plancher de mutation des fichiers mutés au score atteint (jamais de baisse).
mutate-raise *files:
    @just _mutate raise-subset {{ files }}

# Mutation testing incrémental (mutmut) : fichiers modifiés (ou donnés, ou --all), et plancher.
mutate *files:
    @just _mutate check-subset {{ files }}

_mutate action *files:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(just _mutate-targets {{ files }})
    if [ -z "$targets" ]; then
      [ "{{ action }}" != check-subset ] || printf '' | ./scripts/ratchet.sh floor check-subset mutation-floor.tsv
      echo "mutate: aucun fichier source à muter" >&2
      exit 0
    fi
    selectors=()
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      m=$f
      [ "{{ src }}" = "." ] || m=${m#"{{ src }}"/}
      m=${m%.py}
      m=${m//\//.}
      m=${m%.__init__}
      selectors+=("${m}.x*")
    done <<<"$targets"
    log=$(mktemp)
    trap 'rm -f "$log"' EXIT
    rm -rf mutants
    rc=0
    {{ py }} mutmut run "${selectors[@]}" >"$log" 2>&1 || rc=$?
    cat "$log" >&2
    if [ "$rc" -ne 0 ]; then
      grep -q 'Filtered for specific mutants, but nothing matches' "$log" || exit "$rc"
    fi
    just _mutate-report | ./scripts/ratchet.sh floor {{ action }} mutation-floor.tsv

# Cibles source à muter : --all, fichiers donnés, ou modifiés vs base ; un test cible ses imports.
_mutate-targets *files:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "{{ files }}" ]; then
      inputs=$(printf '%s\n' {{ files }})
    else
      inputs=$(./scripts/changed-files.sh 2>/dev/null || true)
    fi
    MUTATE_INPUT="$inputs" {{ py }} python - "{{ src }}" <<'PY'
    import ast
    import os
    from pathlib import Path
    import sys

    roots = [Path(r).as_posix().rstrip("/") or "." for r in sys.argv[1].split()]
    raw = [line.strip() for line in os.environ.get("MUTATE_INPUT", "").splitlines() if line.strip()]
    if not raw:
        raise SystemExit(0)

    def in_root(s: str, root: str) -> bool:
        if root == ".":
            return not s.startswith("../") and s != ".."
        return s == root or s.startswith(f"{root}/")

    def in_src(p: Path) -> bool:
        return any(in_root(p.as_posix(), root) for root in roots)

    def is_test(p: Path) -> bool:
        return "tests" in p.parts or p.name.startswith("test_") or p.name.endswith("_test.py")

    def is_source(p: Path) -> bool:
        return p.suffix == ".py" and p.is_file() and in_src(p) and not is_test(p) and "mutants" not in p.parts

    if raw == ["--all"]:
        for root_arg in roots:
            root = Path(root_arg)
            if root.is_dir():
                for p in sorted(root.rglob("*.py")):
                    if is_source(p):
                        print(p.as_posix())
        raise SystemExit(0)

    def resolve_module(mod: str) -> Path | None:
        parts = mod.split(".")
        for root_arg in roots:
            base = Path(root_arg)
            for cand in (base.joinpath(*parts).with_suffix(".py"), base.joinpath(*parts, "__init__.py")):
                if is_source(cand):
                    return cand
        return None

    targets: set[str] = set()
    for item in raw:
        p = Path(item)
        if is_source(p):
            targets.add(p.as_posix())
            continue
        if p.suffix == ".py" and p.is_file() and is_test(p):
            try:
                tree = ast.parse(p.read_text(encoding="utf-8"))
            except SyntaxError:
                continue
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        hit = resolve_module(alias.name)
                        if hit:
                            targets.add(hit.as_posix())
                elif isinstance(node, ast.ImportFrom) and node.module:
                    hit = resolve_module(node.module)
                    if hit:
                        targets.add(hit.as_posix())
                    for alias in node.names:
                        hit = resolve_module(f"{node.module}.{alias.name}")
                        if hit:
                            targets.add(hit.as_posix())
    for t in sorted(targets):
        print(t)
    PY

_mutate-report:
    #!/usr/bin/env bash
    set -euo pipefail
    [ -d mutants ] || exit 0
    {{ py }} python - "{{ src }}" <<'PY'
    import json
    from pathlib import Path
    import sys
    from mutmut.__main__ import status_by_exit_code

    mutants_root = Path("mutants")
    if not mutants_root.is_dir():
        raise SystemExit(0)
    detected = {"killed", "timeout", "caught by type check", "segfault"}
    undetected = {"survived", "no tests", "suspicious"}
    for meta in sorted(mutants_root.rglob("*.py.meta")):
        data = json.loads(meta.read_text(encoding="utf-8"))
        d = u = 0
        for code in data.get("exit_code_by_key", {}).values():
            status = status_by_exit_code[code]
            if status in detected:
                d += 1
            elif status in undetected:
                u += 1
        if d + u > 0:
            rel = meta.relative_to(mutants_root).as_posix().removesuffix(".meta")
            print(f"{rel}\t{100 * d / (d + u):.2f}")
    PY

# Monte le plancher de couverture au niveau atteint (jamais de baisse).
coverage-raise:
    @rm -f .coverage.json
    @{{ py }} pytest -m "not integration and not live" -q --cov --cov-report=json:.coverage.json || [ $? -eq 5 ]
    @just _coverage-report | ./scripts/ratchet.sh floor raise coverage-floor.tsv

# Abaisse les baselines de dette au niveau atteint (jamais de hausse).
debt-update:
    @just _lint-report | ./scripts/ratchet.sh debt update lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt update typecheck-baseline.tsv

# Retrofit : enregistre la dette existante. Décision humaine (commit avec ALLOW_GUARD_CHANGES=1).
debt-init:
    @just _lint-report | ./scripts/ratchet.sh debt init lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt init typecheck-baseline.tsv

# Fichiers Python ciblés : $CHANGED_FILES s'il est défini ; pour le format avec format_scope=changed,
# les fichiers modifiés depuis la base ; tout le dépôt sinon.
_targets scope="lint":
    #!/usr/bin/env bash
    set -euo pipefail
    files=${CHANGED_FILES:-}
    if [ -z "$files" ] && [ "{{ scope }}" = format ] && [ "{{ format_scope }}" = changed ]; then
      files=$(./scripts/changed-files.sh 2>/dev/null || true)
      [ -n "$files" ] || exit 0
    fi
    if [ -z "$files" ]; then echo .; exit 0; fi
    printf '%s\n' "$files" | grep -E '\.pyi?$' | while read -r f; do [ ! -f "$f" ] || printf '%s ' "$f"; done || true

# Rapport « clé<TAB>règle » : ruff (fichiers ciblés), import-linter et deptry (projet entier).
_lint-report:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(just _targets)
    if [ -n "$targets" ]; then
      {{ py }} ruff check --force-exclude --exit-zero --output-format=json $targets \
        | {{ py }} python -c 'import json, os, sys; [print(f"{os.path.relpath(d["filename"])}\t{d["code"] or "syntax-error"}") for d in json.load(sys.stdin)]'
    fi
    { PYTHONPATH={{ src }} {{ py }} lint-imports --no-cache || [ $? -eq 1 ]; } | {{ py }} python -c "$(cat <<'PY'
    import re, sys
    lines, contract, broken, edges = sys.stdin.read().splitlines(), None, False, {}
    for prev, line in zip([""] + lines, lines):
        if line == "Broken contracts":
            broken = True
        elif broken and re.fullmatch(r"-{3,}", line) and prev != "Broken contracts":
            contract = prev
            edges[contract] = 0
        elif broken and contract and line.startswith("- ") and " -> " in line:
            edges[contract] += 1
            edge = re.sub(r" \((l\.[0-9, l.]+|[0-9]+ imports?)\)$", "", line[2:])
            print(f"import-linter:{contract}\t{edge}")
    for contract, count in edges.items():
        if count == 0:
            print(f"import-linter:{contract}\tcontrat cassé (sortie non reconnue)")
    PY
    )"
    rm -f .deptry.json
    {{ py }} deptry {{ src }} {{ prepend('--known-first-party ', pkgs) }} --json-output .deptry.json >/dev/null 2>&1 || [ $? -eq 1 ]
    {{ py }} python -c 'import json; [print(f"{d["location"]["file"]}\tdeptry:{d["error"]["code"]}:{d["module"]}") for d in json.load(open(".deptry.json"))]'
    rm -f .deptry.json

_types-report:
    @{ {{ py }} pyright --outputjson || [ $? -eq 1 ]; } \
      | {{ py }} python -c 'import json, os, sys; [print(f"{os.path.relpath(d.get("file", "-"))}\t{d.get("rule") or "error"}") for d in json.load(sys.stdin)["generalDiagnostics"] if d["severity"] == "error"]'

_coverage-report:
    @[ ! -f .coverage.json ] || {{ py }} python -c 'import json; t = json.load(open(".coverage.json"))["totals"]; print(f"lines\t{100 * t["covered_lines"] / max(t["num_statements"], 1):.2f}"); n = t.get("num_branches", 0); n and print(f"branches\t{100 * t["covered_branches"] / n:.2f}")'
