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

# ── 2 bis. Manifeste de pose et --diff : lecture seule, sans manifeste refusé ──
tree_snapshot() {
  (cd "$1" && {
    find . -printf '%y %p\n' | sort
    find . -type f -print0 | sort -z | xargs -0 -r sha256sum
  })
}

sans="$work/sans-manifeste" && mkdir -p "$sans" && printf 'témoin\n' >"$sans/README.md"
sans_before=$(tree_snapshot "$sans")
sans_code=0
"$repo/scripts/compose.sh" --diff "$sans" >"$work/out" 2>&1 || sans_code=$?
sans_after=$(tree_snapshot "$sans")
if [ "$sans_code" = 2 ] && grep -q 'manifeste absent' "$work/out" \
  && [ "$sans_before" = "$sans_after" ] && [ ! -e "$sans/.agent-kit.json" ]; then
  ok "--diff sans manifeste : refus explicite (code 2), arbre intact"
else ko "--diff sans manifeste (code $sans_code)"; fi

diffproj="$work/diff-projet"
"$repo/scripts/compose.sh" --forge gitlab --delivery external "$stack" "$diffproj" >"$work/out" 2>&1
case $stack in
  python) expected_chain='["python"]' ;;
  ts) expected_chain='["ts"]' ;;
  ts-web) expected_chain='["ts-web","ts"]' ;;
  ts-effect) expected_chain='["ts-effect","ts"]' ;;
esac
if [ -f "$diffproj/.agent-kit.json" ] && node -e '
const fs = require("node:fs");
const [file, stack, chain] = process.argv.slice(1);
const m = JSON.parse(fs.readFileSync(file, "utf8"));
if (typeof m.kit_ref !== "string" || m.kit_ref.trim() === "") process.exit(1);
if (m.forge !== "gitlab" || m.delivery !== "external") process.exit(1);
if (JSON.stringify(m.stack) !== chain) process.exit(1);
if (m.stack[0] !== stack) process.exit(1);
' "$diffproj/.agent-kit.json" "$stack" "$expected_chain" >/dev/null 2>&1; then
  ok "manifeste : chaîne $expected_chain, forge gitlab, delivery external"
else ko "manifeste du projet de diff"; fi

diff_code=0
diff_out=$("$repo/scripts/compose.sh" --diff "$diffproj" 2>"$work/err") || diff_code=$?
if [ "$diff_code" = 0 ] && [ -z "$diff_out" ]; then
  ok "--diff sans dérive : code 0, aucune ligne"
else ko "--diff sans dérive (code $diff_code)"; fi

cp "$diffproj/GLOSSARY.md" "$work/glossary.orig"
printf '\n# Dérive locale\n' >>"$diffproj/GLOSSARY.md"
before_diff=$(tree_snapshot "$diffproj")
diff_code=0
diff_out=$("$repo/scripts/compose.sh" --diff "$diffproj" 2>"$work/err") || diff_code=$?
after_diff=$(tree_snapshot "$diffproj")
if [ "$diff_code" = 1 ] && [ "$diff_out" = "DIFF GLOSSARY.md" ] && [ "$before_diff" = "$after_diff" ]; then
  ok "--diff : fichier modifié signalé seul (DIFF GLOSSARY.md), code 1, arbre intact"
else ko "--diff fichier modifié (code $diff_code, sortie : $diff_out)"; fi

cp "$work/glossary.orig" "$diffproj/GLOSSARY.md"
mv "$diffproj/CLAUDE.md" "$work/claude.orig"
before_diff=$(tree_snapshot "$diffproj")
diff_code=0
diff_out=$("$repo/scripts/compose.sh" --diff "$diffproj" 2>"$work/err") || diff_code=$?
after_diff=$(tree_snapshot "$diffproj")
mv "$work/claude.orig" "$diffproj/CLAUDE.md"
if [ "$diff_code" = 1 ] && [ "$diff_out" = "DIFF CLAUDE.md" ] && [ "$before_diff" = "$after_diff" ]; then
  ok "--diff : fichier absent signalé seul (DIFF CLAUDE.md), code 1, arbre intact"
else ko "--diff fichier absent (code $diff_code, sortie : $diff_out)"; fi

case $stack in
  python) example=tests/test_greeting.py ;;
  ts) example=src/main.ts ;;
  ts-web) example=e2e/shots.spec.ts ;;
  ts-effect) example=index.html ;;
esac
printf '\n# Exemple modifié\n' >>"$diffproj/$example"
diff_code=0
diff_out=$("$repo/scripts/compose.sh" --diff "$diffproj" 2>"$work/err") || diff_code=$?
if [ "$diff_code" = 0 ] && [ -z "$diff_out" ]; then
  ok "--diff : fichier .example-files modifié ignoré (hors socle d'origine)"
else ko "--diff exemple (code $diff_code, sortie : $diff_out)"; fi

# Régression : la pose fusionne un .gitignore existant ; seule une ligne du socle retirée est une dérive.
gi="$work/diff-gitignore" && mkdir -p "$gi" && printf 'local-au-projet\n' >"$gi/.gitignore"
"$repo/scripts/compose.sh" --retrofit "$stack" "$gi" >"$work/out" 2>&1
gi_code=0
gi_out=$("$repo/scripts/compose.sh" --diff "$gi" 2>"$work/err") || gi_code=$?
gi_line=$(grep -vE '^(#|$|local-au-projet$)' "$gi/.gitignore" | head -1)
grep -vxF -- "$gi_line" "$gi/.gitignore" >"$work/gi" && cp "$work/gi" "$gi/.gitignore"
gi_code2=0
gi_out2=$("$repo/scripts/compose.sh" --diff "$gi" 2>"$work/err") || gi_code2=$?
if [ "$gi_code" = 0 ] && [ -z "$gi_out" ] && [ "$gi_code2" = 1 ] && [ "$gi_out2" = "DIFF .gitignore" ]; then
  ok "--diff : .gitignore fusionné sans dérive, ligne du socle retirée signalée"
else ko "--diff .gitignore (codes $gi_code/$gi_code2, sorties : $gi_out / $gi_out2)"; fi

# Régression : un commit du kit sans changement de template ne rend pas --diff rouge (manifeste exclu).
kitm="$work/kit-moved"
mkdir -p "$kitm/scripts" && cp "$repo/scripts/compose.sh" "$kitm/scripts/" && cp -r "$repo/templates" "$kitm/"
git -C "$kitm" init -q -b main && git -C "$kitm" add -A && git -C "$kitm" commit -qm "chore: kit de test"
"$kitm/scripts/compose.sh" ts "$work/drift-moved" >"$work/out" 2>&1
git -C "$kitm" commit -q --allow-empty -m "chore: kit avance sans changer les templates"
moved_code=0
moved_out=$("$kitm/scripts/compose.sh" --diff "$work/drift-moved" 2>"$work/err") || moved_code=$?
if [ "$moved_code" = 0 ] && [ -z "$moved_out" ]; then
  ok "--diff : commit du kit sans changement de template reste sans dérive (manifeste exclu)"
else ko "--diff après commit du kit (code $moved_code, sortie : $moved_out)"; fi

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
