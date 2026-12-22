#!/usr/bin/env bash
# Preuve de compose.sh --delivery (kit | external), sans réseau : fichiers posés ou omis, blocs
# « livraison-kit » / « livraison-externe » résolus, fichier préexistant intact, et projet composé en
# livraison externe vert sur `just check` (stack factice, comme tests/template.test.sh).
set -euo pipefail
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE
export CHECK_QUEUE=0 # contrôles de projets jetables : jamais dans la file d'attente de la machine

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   delivery : %s\n' "$1"; }
ko() { printf 'FAIL delivery : %s\n' "$1"; failures=$((failures + 1)); }
check() { if eval "$2"; then ok "$1"; else ko "$1"; fi; }
compose() { "$repo/scripts/compose.sh" "$@" >"$work/out" 2>&1; }
git() { command git -c user.email=t@t -c user.name=t "$@"; }
manifest_check() { # <fichier> <forge> <delivery> [chaîne de profils séparée par des espaces]
  node -e '
const fs = require("node:fs");
const [file, forge, delivery, chain] = process.argv.slice(1);
const m = JSON.parse(fs.readFileSync(file, "utf8"));
if (typeof m.kit_ref !== "string" || m.kit_ref.trim() === "") process.exit(1);
if (m.forge !== forge || m.delivery !== delivery) process.exit(1);
if (!Array.isArray(m.stack) || JSON.stringify(m.stack) !== JSON.stringify(chain ? chain.split(" ") : [])) process.exit(1);
' "$1" "$2" "$3" "${4:-}" >/dev/null 2>&1
}

kit_only='deploy.just scripts/deploy.sh scripts/promote.sh scripts/release.sh docs/adr/0002-livraison-continue.md'

for forge in github gitlab; do
  t="$work/kit-$forge"; compose --forge "$forge" none "$t"
  check "$forge, kit : livraison du kit posée" \
    'for f in $kit_only; do [ -f "$t/$f" ] || exit 1; done; [ ! -e "$t/docs/adr/0002-livraison-externe.md" ]'
  check "$forge, kit : manifeste .agent-kit.json (kit_ref, stack vide, forge, delivery kit)" \
    'manifest_check "$t/.agent-kit.json" "$forge" kit ""'
  check "$forge, kit : aucun marqueur ni bloc externe restant" '! grep -rqE "(>>>|<<<) livraison-|Livraison externe" "$t"'
  check "$forge, kit : recettes deploy et promote" '(cd "$t" && just --summary) | grep -qw promote'

  t="$work/ext-$forge"; compose --forge "$forge" --delivery external none "$t"
  check "$forge, external : manifeste .agent-kit.json (kit_ref, stack vide, forge, delivery external)" \
    'manifest_check "$t/.agent-kit.json" "$forge" external ""'
  check "$forge, external : livraison du kit omise" \
    'for f in $kit_only; do [ ! -e "$t/$f" ] || exit 1; done; [ -f "$t/docs/adr/0002-livraison-externe.md" ]'
  check "$forge, external : aucun marqueur restant" '! grep -rqE "(>>>|<<<) livraison-" "$t"'
  check "$forge, external : ni deploy ni promote dans le justfile" \
    '! (cd "$t" && just --summary) | grep -qwE "deploy|promote|build|smoke"'
  check "$forge, external : AGENTS.md et README décrivent la livraison externe" \
    'grep -q "Livraison externe" "$t/AGENTS.md" && grep -q "Livraison externe" "$t/README.md" && ! grep -q "promotion approuvée" "$t/AGENTS.md"'
done
check "github, external : ci.yml sans deploy-dev, ni promote/release" \
  '[ -f "$work/ext-github/.github/workflows/ci.yml" ] && ! grep -q deploy "$work/ext-github/.github/workflows/ci.yml" && [ ! -e "$work/ext-github/.github/workflows/promote.yml" ] && [ ! -e "$work/ext-github/.github/workflows/release.yml" ]'
check "gitlab, external : .gitlab-ci.yml sans jobs de livraison ni DEPLOY_TOKEN" \
  '! grep -qE "^(deploy-dev|promote-|release|\.writer)|DEPLOY_TOKEN" "$work/ext-gitlab/.gitlab-ci.yml" && grep -q "^check:" "$work/ext-gitlab/.gitlab-ci.yml"'

# Fichier préexistant (retrofit) : jamais modifié, même s'il contient des marqueurs.
t="$work/pre"; mkdir -p "$t"
printf '# >>> livraison-kit\nà moi\n# <<< livraison-kit\n' > "$t/README.md"
compose --retrofit --delivery external none "$t"
check "fichier préexistant intact" 'grep -q "à moi" "$t/README.md" && grep -q "CONFLIT README.md" "$work/out"'

check "livraison inconnue refusée (code 2)" '! compose --delivery cd none "$work/bad"; [ "$(cd "$work" && { "$repo/scripts/compose.sh" --delivery cd none bad >/dev/null 2>&1; echo $?; })" = 2 ]'

# Projet composé en livraison externe : `just check` vert sans aucun fichier de livraison.
p="$work/ext-github"; cd "$p"
mkdir -p src && printf 'export const a = 1;\n' > src/a.js
sed -i -E 's#^( +)@echo "just (lint|typecheck|unit|integration|verify) : .*#\1true#' stack.just
git init -q -b main && git add -A && git commit -qm "chore: socle" && just setup >/dev/null 2>&1
if just check >"$work/out" 2>&1 && grep -qx 'RESULT: PASS' "$work/out"; then ok "external : just check vert"
else ko "external : just check"; sed 's/^/     /' "$work/out"; fi

[ "$failures" -eq 0 ] && echo "delivery: tous les cas passent" || { echo "delivery: $failures cas en échec" >&2; exit 1; }
