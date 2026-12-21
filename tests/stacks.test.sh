#!/usr/bin/env bash
# Preuve de bout en bout d'un profil de stack : le socle composé (scripts/compose.sh) s'installe,
# passe son premier commit par les hooks, `just check` est vert et chaque canary mord, les commandes
# rapides et la preuve /verify marchent. Réseau requis (registres de paquets). Usage : stacks.test.sh <stack>
set -euo pipefail
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE
export CHECK_QUEUE=0 # contrôles de projets jetables : jamais dans la file d'attente de la machine

stack=${1:?python|ts|ts-web|ts-effect}
repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   %s : %s\n' "$stack" "$1"; }
ko() { printf 'FAIL %s : %s\n' "$stack" "$1"; tail -n 25 "$work/out" | sed 's/^/     /'; failures=$((failures + 1)); }
git() { command git -c user.email=t@t -c user.name=t "$@"; }

p="$work/app"
"$repo/scripts/compose.sh" "$stack" "$p" >"$work/out"
if [ "$stack" = ts-web ]; then
  if [ -f "$p/docs/agents/ui-rules.md" ] && grep -q 'docs/agents/ui-rules.md' "$p/AGENTS.md"; then
    ok "règles UI/UX : fichier posé et pointé dans AGENTS.md"
  else ko "règles UI/UX"; fi
fi
cd "$p"
git init -q -b main
case $stack in
  python) uv lock --quiet && uv sync --frozen --quiet ;;
  ts | ts-web | ts-effect) pnpm install --silent >/dev/null 2>&1 ;;
esac
[ ! -d e2e ] || node_modules/.bin/playwright install chromium >/dev/null
just setup >/dev/null
if uvx --quiet --from actionlint-py actionlint >"$work/out" 2>&1; then ok "workflows CI valides (actionlint : ci, promote, release)"; else ko "actionlint"; fi

git add -A
if git commit -q -m "chore: socle" >"$work/out" 2>&1; then ok "premier commit à travers les hooks (fix, lint)"; else ko "premier commit"; fi
if ! git commit -q --allow-empty -m "socle sans type" >"$work/out" 2>&1 && grep -q 'Conventional Commit' "$work/out"; then ok "commit-msg refuse un message non conventionnel"; else ko "commit-msg"; fi

canaries=$(find canaries -mindepth 1 -maxdepth 1 -type d | wc -l)
if VERBOSE=1 just check >"$work/out" 2>&1 && grep -qx 'RESULT: PASS' "$work/out" && [ "$(grep -c '^ok   canary' "$work/out")" = "$canaries" ] && [ "$canaries" -ge 6 ]; then
  ok "just check : RESULT: PASS, $canaries canaries rejetés (5 du socle, le reste de la stack)"
else ko "just check"; fi

git checkout -q -b work
case $stack in
  python) printf 'def sans_annotation(x):\n    return x\n' > src/app/greeting/_lib/extra.py ;;
  ts | ts-web | ts-effect) printf 'export function canary(): void {\n  debugger;\n}\n' > src/modules/greeting/lib/extra.ts ;;
esac
if ! just check-changed >"$work/out" 2>&1 && grep -qx 'RESULT: FAIL (lint)' "$work/out" && grep -q '1 fichier(s) modifié' "$work/out"; then
  ok "check-changed : limité au fichier modifié, RESULT: FAIL (lint) par le ratchet"
else ko "check-changed rouge"; fi
git clean -fdq

if just coverage-raise >"$work/out" 2>&1 && grep -q '^lines' coverage-floor.tsv; then ok "coverage-raise pose le plancher"; else ko "coverage-raise"; fi

# Mutation incrémentale : le run complet prouve la recette, le plancher par fichier, et un mutant
# survivant dans un fichier déjà figé doit faire échouer le gate.
if just mutate --all >"$work/out" 2>&1; then ok "mutate --all : run vert"; else ko "mutate --all"; fi
if just mutate-raise --all >"$work/out" 2>&1 && grep -q '^src/' mutation-floor.tsv; then ok "mutate-raise --all pose le plancher par fichier"; else ko "mutate-raise"; fi
canary=$(awk -F '\t' 'NF >= 2 && $2 + 0 > 0 { print $1; exit }' mutation-floor.tsv)
case $stack in
  python) printf '\n\ndef untested_mutant(n):\n    return n + 1 if n > 0 else 0\n' >>"$canary" ;;
  *) printf '\nexport const untestedMutant = (n: number): number => (n > 0 ? n + 1 : 0);\n' >>"$canary" ;;
esac
if ! just mutate "$canary" >"$work/out" 2>&1 && grep -q 'sous le plancher' "$work/out"; then
  ok "mutate : un mutant survivant sous le plancher échoue"
else ko "mutate : mutant survivant"; fi
git checkout -q -- "$canary"

if VERIFY_ARTIFACTS_DIR="$work/verify" just verify >"$work/out" 2>&1 && [ -s "$work/verify/scenario.log" ]; then ok "verify : scénario joué, artefact écrit"; else ko "verify"; fi
if just test >"$work/out" 2>&1 && grep -qx 'RESULT: PASS' "$work/out"; then ok "just test : RESULT: PASS (check + integration)"; else ko "just test"; fi
# Recette shots (#296 AC-1) : PNG clair et sombre des écrans du gabarit dans $SHOTS_DIR.
if [ "$stack" = ts-web ]; then
  if SHOTS_DIR="$work/shots" just shots >"$work/out" 2>&1 && [ -s "$work/shots/accueil-light.png" ] && [ -s "$work/shots/accueil-dark.png" ]; then
    ok "just shots : PNG clair et sombre produits dans SHOTS_DIR"
  else ko "just shots"; fi
fi
# Contrats contre les vrais services (STD-037) : hors check/test, choisis par le runner, jamais sautés.
if ! env -u DIRECTORY_URL just integration-live >"$work/out" 2>&1 && grep -q 'DIRECTORY_URL absent' "$work/out"; then
  ok "integration-live : sans service réel, échoue en nommant la variable (jamais sauté)"
else ko "integration-live"; fi

# Adapter Sentry opt-in (#289) : absent avant la recette, installé puis retiré par la recette.
if [ "$stack" = ts-web ]; then
  if ! grep -rq '"@sentry/browser"' package.json && ! grep -rq '@sentry/browser' src; then
    ok "sentry absent avant la recette : ni import dans src/, ni dépendance"
  else ko "sentry absent avant la recette"; fi
  if just observe-sentry >"$work/out" 2>&1 && grep -q '"@sentry/browser"' package.json \
    && [ -f src/observability/sentry-reporter.ts ] && [ -f src/observability/tests/sentry-reporter.test.ts ] \
    && grep -q 'createSentryReporter' src/main.ts; then
    ok "observe-sentry : adapter, conformité et dépendance épinglée installés"
  else ko "observe-sentry"; fi
  git add -A
  if git commit -q -m "feat: adapter sentry opt-in" >"$work/out" 2>&1 \
    && VERBOSE=1 just check >"$work/out" 2>&1 && grep -qx 'RESULT: PASS' "$work/out"; then
    ok "sentry installé : just check vert (conformité, knip, budget séparé)"
  else ko "sentry installé : just check"; fi
  if just observe-sentry remove >"$work/out" 2>&1 && ! grep -rq '"@sentry/browser"' package.json \
    && ! grep -rq '@sentry/browser' src && [ ! -e src/observability/sentry-reporter.ts ] \
    && just lint >>"$work/out" 2>&1 && just typecheck >>"$work/out" 2>&1 \
    && just unit >>"$work/out" 2>&1 && just contract >>"$work/out" 2>&1; then
    ok "observe-sentry remove : socle restauré, lint/types/tests/budget ciblés verts"
  else ko "observe-sentry remove"; fi
fi

[ "$failures" -eq 0 ] && echo "stack $stack : tous les cas passent" || { echo "stack $stack : $failures cas en échec" >&2; exit 1; }
