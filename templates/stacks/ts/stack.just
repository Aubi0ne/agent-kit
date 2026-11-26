# Profil TypeScript : pnpm · TypeScript 7 (tsc natif, strict) · oxlint · Biome (format seul) ·
# dependency-cruiser (frontières) · knip (code mort) · Vitest (+ couverture V8). Protégé par le guard.
# lint, typecheck et couverture passent par le ratchet (scripts/ratchet.sh) : la dette enregistrée
# peut baisser, jamais monter. lint et unit se limitent à $CHANGED_FILES quand il est défini.

x := "node_modules/.bin/"

# Corrections automatiques des fichiers donnés (tout src/ sinon). Lancé par le pre-commit.
fix *files:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(printf '%s\n' {{ files }} | grep -E '\.[cm]?[jt]sx?$' | grep -v '^canaries/' || true)
    [ -n "{{ files }}" ] || targets='src *.ts'
    [ -n "$targets" ] || exit 0
    {{ x }}oxlint --fix --quiet $targets || true
    {{ x }}biome format --write --no-errors-on-unmatched $targets

lint:
    #!/usr/bin/env bash
    set -euo pipefail
    just _lint-report | ./scripts/ratchet.sh debt check lint-baseline.tsv
    targets=$(just _targets)
    [ -z "$targets" ] || {{ x }}biome format --no-errors-on-unmatched $targets
    {{ x }}depcruise src --config .dependency-cruiser.cjs --output-type err
    {{ x }}knip --no-progress

typecheck:
    @just _types-report | ./scripts/ratchet.sh debt check typecheck-baseline.tsv

unit:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "${CHANGED_FILES:-}" ]; then
      {{ x }}vitest run --project unit --changed "$CHANGED_BASE" --passWithNoTests
      exit 0
    fi
    {{ x }}vitest run --project unit --coverage
    just _coverage-report | ./scripts/ratchet.sh floor check coverage-floor.tsv

integration:
    @{{ x }}vitest run --project integration --passWithNoTests

# [TODO: CUSTOMIZE] scénario réel de .agents/skills/verify/SKILL.md ; celui-ci exerce la CLI d'exemple.
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    dir=${VERIFY_ARTIFACTS_DIR:-/tmp/verify}
    mkdir -p "$dir"
    node src/main.ts Ada | tee "$dir/scenario.log"
    grep -qx 'Bonjour, Ada !' "$dir/scenario.log"

# Monte le plancher de couverture au niveau atteint (jamais de baisse).
coverage-raise:
    @{{ x }}vitest run --project unit --coverage
    @just _coverage-report | ./scripts/ratchet.sh floor raise coverage-floor.tsv

# Abaisse les baselines de dette au niveau atteint (jamais de hausse).
debt-update:
    @just _lint-report | ./scripts/ratchet.sh debt update lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt update typecheck-baseline.tsv

# Retrofit : enregistre la dette existante. Décision humaine (commit avec ALLOW_GUARD_CHANGES=1).
debt-init:
    @just _lint-report | ./scripts/ratchet.sh debt init lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt init typecheck-baseline.tsv

# Fichiers ciblés : $CHANGED_FILES s'il est défini (hors canaries/), src/ et la config sinon.
_targets:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -z "${CHANGED_FILES:-}" ]; then echo 'src *.ts'; exit 0; fi
    printf '%s\n' "$CHANGED_FILES" | grep -E '\.[cm]?[jt]sx?$' | grep -v '^canaries/' | while read -r f; do [ ! -f "$f" ] || printf '%s ' "$f"; done || true

_lint-report:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(just _targets)
    [ -n "$targets" ] || exit 0
    { {{ x }}oxlint --format json $targets || [ $? -eq 1 ]; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const d of JSON.parse(s).diagnostics) console.log(`${d.filename}\t${d.code}`); });'

_types-report:
    @{ {{ x }}tsc --noEmit --pretty false || [ $? -le 2 ]; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const l of s.split("\n")) { const m = /^(?:(.+?)\(\d+,\d+\): )?error (TS\d+)/.exec(l); if (m) console.log(`${m[1] ?? "-"}\t${m[2]}`); } });'

_coverage-report:
    @node -e 'const t = JSON.parse(require("node:fs").readFileSync("coverage/coverage-summary.json", "utf8")).total; console.log(`lines\t${t.lines.pct}`); if (t.branches.total) console.log(`branches\t${t.branches.pct}`);'
