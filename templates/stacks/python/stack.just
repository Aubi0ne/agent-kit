# Profil Python : uv · ruff (lint + format) · pyright strict · import-linter (frontières) · deptry
# (dépendances) · pytest (+ testmon pour check-changed, + couverture). Fichier protégé par le guard.
# lint, typecheck et couverture passent par le ratchet (scripts/ratchet.sh) : la dette enregistrée
# peut baisser, jamais monter. lint et unit se limitent à $CHANGED_FILES quand il est défini.

py := "uv run --frozen --quiet"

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
    targets=$(just _targets)
    [ -z "$targets" ] || {{ py }} ruff format --force-exclude --check --quiet $targets
    PYTHONPATH=src {{ py }} lint-imports --no-cache
    {{ py }} deptry src

typecheck:
    @just _types-report | ./scripts/ratchet.sh debt check typecheck-baseline.tsv

unit:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "${CHANGED_FILES:-}" ]; then
      {{ py }} pytest -m "not integration" -q --testmon || [ $? -eq 5 ]
      exit 0
    fi
    {{ py }} pytest -m "not integration" -q --cov --cov-report=json:.coverage.json --cov-report=term-missing:skip-covered
    just _coverage-report | ./scripts/ratchet.sh floor check coverage-floor.tsv

integration:
    @{{ py }} pytest -m integration -q || [ $? -eq 5 ]

# [TODO: CUSTOMIZE] scénario réel de .agents/skills/verify/SKILL.md ; celui-ci exerce la CLI d'exemple.
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    dir=${VERIFY_ARTIFACTS_DIR:-/tmp/verify}
    mkdir -p "$dir"
    {{ py }} python -m app Ada | tee "$dir/scenario.log"
    grep -qx 'Bonjour, Ada !' "$dir/scenario.log"

# Monte le plancher de couverture au niveau atteint (jamais de baisse).
coverage-raise:
    @{{ py }} pytest -m "not integration" -q --cov --cov-report=json:.coverage.json
    @just _coverage-report | ./scripts/ratchet.sh floor raise coverage-floor.tsv

# Abaisse les baselines de dette au niveau atteint (jamais de hausse).
debt-update:
    @just _lint-report | ./scripts/ratchet.sh debt update lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt update typecheck-baseline.tsv

# Retrofit : enregistre la dette existante. Décision humaine (commit avec ALLOW_GUARD_CHANGES=1).
debt-init:
    @just _lint-report | ./scripts/ratchet.sh debt init lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt init typecheck-baseline.tsv

# Fichiers Python ciblés : $CHANGED_FILES s'il est défini, tout le dépôt sinon.
_targets:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -z "${CHANGED_FILES:-}" ]; then echo .; exit 0; fi
    printf '%s\n' "$CHANGED_FILES" | grep -E '\.pyi?$' | while read -r f; do [ ! -f "$f" ] || printf '%s ' "$f"; done || true

_lint-report:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(just _targets)
    [ -n "$targets" ] || exit 0
    {{ py }} ruff check --force-exclude --exit-zero --output-format=json $targets \
      | {{ py }} python -c 'import json, os, sys; [print(f"{os.path.relpath(d["filename"])}\t{d["code"] or "syntax-error"}") for d in json.load(sys.stdin)]'

_types-report:
    @{ {{ py }} pyright --outputjson || [ $? -eq 1 ]; } \
      | {{ py }} python -c 'import json, os, sys; [print(f"{os.path.relpath(d.get("file", "-"))}\t{d.get("rule") or "error"}") for d in json.load(sys.stdin)["generalDiagnostics"] if d["severity"] == "error"]'

_coverage-report:
    @{{ py }} python -c 'import json; t = json.load(open(".coverage.json"))["totals"]; print(f"lines\t{100 * t["covered_lines"] / max(t["num_statements"], 1):.2f}"); n = t.get("num_branches", 0); n and print(f"branches\t{100 * t["covered_branches"] / n:.2f}")'
