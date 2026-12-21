#!/usr/bin/env bash
# Preuve de bout en bout d'un retrofit (dépôt existant, legacy) avec un profil de stack, en suivant
# les étapes de /init-project : socle posé sans code d'exemple, dépendances fusionnées, chemins
# adaptés, dette existante enregistrée par un humain, puis le ratchet bloque toute dette nouvelle
# sans exiger de toucher au legacy. Réseau requis (registres). Usage : retrofit.test.sh <python|ts|ts-web|ts-effect>
set -euo pipefail
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE
export CHECK_QUEUE=0 # contrôles de projets jetables : jamais dans la file d'attente de la machine

stack=${1:?python|ts|ts-web|ts-effect}
repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   retrofit %s : %s\n' "$stack" "$1"; }
ko() { printf 'FAIL retrofit %s : %s\n' "$stack" "$1"; tail -n 25 "$work/out" | sed 's/^/     /'; failures=$((failures + 1)); }
git() { command git -c user.email=t@t -c user.name=t "$@"; }
p="$work/legacy" && mkdir -p "$p" && cd "$p" && git init -q -b main

# ── 1. Un dépôt legacy : hors structure, dette partout, aucun test, hook husky existant ──
mkdir -p .husky && printf 'touch .husky-a-tourne\n' > .husky/pre-commit && printf '.husky-a-tourne\n' > .gitignore
case $stack in
  python)
    printf '[project]\nname = "legacy-billing"\nversion = "3.2.0"\nrequires-python = ">=3.12"\ndependencies = []\n' > pyproject.toml
    mkdir -p billing/invoices billing/customers && touch billing/__init__.py
    printf 'from billing.customers import lookup\ndef total(lines):\n    try:\n        return sum( l["amount"] for l in lines )\n    except:\n        return 0\n' > billing/invoices/__init__.py
    printf 'from billing import invoices\ndef lookup(id):\n    return {"id":id}\n' > billing/customers/__init__.py
    ;;
  ts | ts-web | ts-effect)
    printf '{\n  "name": "legacy-web",\n  "version": "3.2.0",\n  "private": true,\n  "type": "module"\n}\n' > package.json
    printf '{ "compilerOptions": { "target": "es2022", "module": "preserve", "moduleResolution": "bundler", "noEmit": true, "allowImportingTsExtensions": true, "types": [] }, "include": ["lib"] }\n' > tsconfig.json
    mkdir -p lib
    printf 'import { lookup } from "./customers.ts";\nexport function total(lines: any[]) {\n  debugger;\n    return lines.reduce((s, l) => s + l.amount, lookup(1).id * 0)\n}\nexport const unused = 1;\n' > lib/invoices.ts
    printf 'import { total } from "./invoices.ts";\nexport const lookup = (id: number) => ({ id, total });\n' > lib/customers.ts
    printf 'import { total } from "./invoices.ts";\nconsole.log(total([]));\n' > lib/main.ts
    ;;
esac
git add -A && git commit -qm "legacy" --no-verify

# ── 2. /init-project en retrofit : branche dédiée, socle sans code d'exemple ──
git checkout -q -b chore/agent-harness
"$repo/scripts/compose.sh" --retrofit --forge gitlab "$stack" . >"$work/out"
if [ "$stack" = ts-web ]; then
  if [ -f docs/agents/ui-rules.md ] && grep -q 'docs/agents/ui-rules.md' AGENTS.md; then
    ok "règles UI/UX posées en retrofit et pointées"
  else ko "règles UI/UX retrofit"; fi
fi
manifest=$([ "$stack" = python ] && echo pyproject.toml || echo package.json)
if grep -qx "CONFLIT $manifest" "$work/out" && [ ! -e src ] && [ -f .gitlab-ci.yml ] && [ ! -e .github ] && [ -f .gitlab/CODEOWNERS ] && [ ! -e canaries/boundary ] && [ -d canaries/adr-edit ] \
  && [ ! -e index.html ] && [ ! -e e2e ] && [ ! -e canaries/a11y ] \
  && ! ls "$p/docs/adr/0003-"* "$p/docs/adr/0004-"* "$p/docs/adr/0005-"* >/dev/null 2>&1; then
  ok "compose --retrofit --forge gitlab : manifeste préservé, ni exemple ni .github/, aucune ADR de profil (0003 à 0005), CODEOWNERS dans .gitlab/, canaries posés"
else ko "compose --retrofit"; fi

# ── 3. Spécialisation (ce que fait /init-project) : dépendances, chemins, dette existante ──
case $stack in
  python)
    tools=$(python3 -c 'import tomllib; print(" ".join(tomllib.load(open("'"$repo"'/templates/stacks/python/pyproject.toml", "rb"))["dependency-groups"]["dev"]))')
    uv add --quiet --dev $tools
    sed -i 's/^src := .*/src := "."/; s/^pkgs := .*/pkgs := "billing"/; s/^format_scope := .*/format_scope := "changed"/' stack.just
    sed -i 's/"include": \["src", "tests"\]/"include": ["billing", "tests"]/' pyrightconfig.json
    sed -i 's/^    app$/    billing/' .importlinter
    mkdir -p tests && touch tests/__init__.py  # vide : les tests de caractérisation y viendront
    sed -i 's/^source = app/source = billing/' .coveragerc
    sed -i 's/^pythonpath = src/pythonpath = ./' pytest.ini
    mkdir -p canaries/type-error/files/billing && echo typecheck > canaries/type-error/expect && echo reportReturnType > canaries/type-error/match
    printf 'def canary() -> int:\n    return "pas un entier"\n' > canaries/type-error/files/billing/canary_types.py
    ;;
  ts | ts-web | ts-effect)
    dev=$(node -e 'const d = require("'"$repo"'/templates/stacks/'"$stack"'/package.json").devDependencies; console.log(Object.entries(d).filter(([n]) => n !== "@types/node").map(([n, v]) => `${n}@${v}`).join(" "))')
    pnpm add --silent -D $dev >/dev/null 2>&1
    sed -i 's/^src := .*/src := "lib"/; s/^format_scope := .*/format_scope := "changed"/' stack.just
    node -e 'const fs = require("node:fs"); const k = JSON.parse(fs.readFileSync("knip.json", "utf8")); k.entry = ["lib/main.ts"]; k.project = ["lib/**/*.ts"]; fs.writeFileSync("knip.json", JSON.stringify(k, null, 2) + "\n");'
    sed -i 's#src/\*\*#lib/**#g; s#"src/main.ts"#"lib/main.ts"#' vitest.config.ts
    sed -i 's#"src/\*\*"#"lib/**"#' biome.json
    mkdir -p canaries/lint-rule/files/lib && echo lint > canaries/lint-rule/expect && echo no-debugger > canaries/lint-rule/match
    printf 'export function canary(): void {\n  debugger;\n}\n' > canaries/lint-rule/files/lib/canary-lint.ts
    ;;
esac
just setup >/dev/null
ALLOW_GUARD_CHANGES=1 just debt-init >"$work/out" 2>&1
just coverage-raise >/dev/null 2>&1 || true
debt=$(cat lint-baseline.tsv typecheck-baseline.tsv | wc -l)
if [ "$debt" -ge 3 ] && grep -q 'import-linter\|depcruise' lint-baseline.tsv; then ok "debt-init : $debt couples de dette existante (lint, types, frontières) enregistrés"; else cp lint-baseline.tsv "$work/out"; ko "debt-init"; fi
git add -A
if ALLOW_GUARD_CHANGES=1 git commit -qm "chore: socle agentique (retrofit)" >"$work/out" 2>&1 && [ -f .husky-a-tourne ]; then
  ok "commit du socle avec levée humaine ; le hook husky existant a tourné (enchaîné)"
else ko "commit du socle"; fi
git checkout -q main && git merge -q --ff-only chore/agent-harness && git checkout -q -b feature

# ── 4. Ensuite : vert sans toucher au legacy, rouge dès qu'une dette nouvelle apparaît ──
canaries=$(find canaries -mindepth 1 -maxdepth 1 -type d | wc -l)
if VERBOSE=1 just check >"$work/out" 2>&1 && grep -qx 'RESULT: PASS' "$work/out" && [ "$(grep -c '^ok   canary' "$work/out")" = "$canaries" ]; then
  ok "just check vert sur le legacy intact (format limité aux fichiers modifiés, $canaries canaries : socle, GitLab, stack)"
else ko "just check sur le legacy"; fi
case $stack in
  python) printf 'def nouveau(x):\n    return x\n' > billing/nouveau.py ;;
  ts | ts-web | ts-effect) printf 'export function nouveau(x: any) {\n  debugger;\n  return x;\n}\n' > lib/nouveau.ts && printf 'import { nouveau } from "./nouveau.ts";\nnouveau(1);\n' >> lib/main.ts ;;
esac
if ! just check >"$work/out" 2>&1 && grep -qx 'RESULT: FAIL (lint)' "$work/out"; then ok "dette nouvelle refusée par le ratchet, la dette ancienne tolérée"; else ko "dette nouvelle"; fi
git checkout -q -- . && git clean -fdq

[ "$failures" -eq 0 ] && echo "retrofit $stack : tous les cas passent" || { echo "retrofit $stack : $failures cas en échec" >&2; exit 1; }
