#!/usr/bin/env bash
# `just check-stacks [stack]` : validation de l'argument et dispatch vers les preuves de stack
# (tests/stacks.test.sh + tests/retrofit.test.sh), rejouées avec des stubs — aucun réseau.
# Le calcul des stacks impactés par un diff est la source unique scripts/ci-plan.mjs, la même
# que celle du job `plan` de la CI : /verify la rejoue sur le diff pour ne lancer check-stacks
# que sur les profils concernés, hors Cage (ticket #275).
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   check-stacks : %s\n' "$1"; else printf 'FAIL check-stacks : %s\n' "$1"; failures=$((failures + 1)); fi; }

# Le corps testé est celui de la vraie recette (`just --show check-stacks`), copié dans un
# justfile jetable dont tests/stacks.test.sh et tests/retrofit.test.sh consignent leurs arguments.
mkdir -p "$work/tests"
(cd "$repo" && just --show check-stacks) > "$work/justfile"
for t in stacks retrofit; do
  printf '#!/usr/bin/env bash\nprintf "%%s %%s\\n" "%s" "$1" >> calls.log\n' "$t" > "$work/tests/$t.test.sh"
done

run_recipe() {
  : > "$work/calls.log"
  if (cd "$work" && just check-stacks "$@" > "$work/out" 2>&1); then status=0; else status=$?; fi
}

show=$(cd "$repo" && just --show check-stacks)
if grep -Fq 'check-stacks stack="all":' <<<"$show"; then printf 'ok   check-stacks : la recette expose stack="all" par défaut\n'; else printf 'FAIL check-stacks : la recette expose stack="all" par défaut\n'; failures=$((failures + 1)); fi
check 'le corps enchaîne stacks.test.sh et retrofit.test.sh' 'grep -q "tests/stacks.test.sh" <<<"$show" && grep -q "tests/retrofit.test.sh" <<<"$show"'

run_recipe bogus
check 'un nom de stack inconnu est refusé avant tout appel' '[ "$status" -ne 0 ] && [ ! -s "$work/calls.log" ] && grep -q bogus "$work/out"'

run_recipe ""
check 'un argument vide est refusé avant tout appel' '[ "$status" -ne 0 ] && [ ! -s "$work/calls.log" ]'

run_recipe ts-web
check 'un stack seul appelle stacks puis retrofit pour ce stack' '[ "$status" -eq 0 ] && [ "$(cat "$work/calls.log")" = "$(printf "stacks ts-web\nretrofit ts-web")" ]'

run_recipe
all_calls=$(printf 'stacks python\nretrofit python\nstacks ts\nretrofit ts\nstacks ts-web\nretrofit ts-web\nstacks ts-effect\nretrofit ts-effect')
check 'sans argument, les quatre profils tournent dans l'\''ordre canonique' '[ "$status" -eq 0 ] && [ "$(cat "$work/calls.log")" = "$all_calls" ]'

run_recipe all
check '"all" explicite équivaut au défaut' '[ "$status" -eq 0 ] && [ "$(cat "$work/calls.log")" = "$all_calls" ]'

# Calcul des stacks impactés : fixtures de diffs passées à la CLI publique de ci-plan.
plan() {
  local input=$1 expected=$2 label=$3 out
  out=$(printf '%s\n' "$input" | node "$repo/scripts/ci-plan.mjs")
  check "$label" '[ "$out" = "$expected" ]'
}
plan 'templates/stacks/ts-web/index.html' '{"stacks":["ts-web"],"forges":false,"docs_only":false}' 'diff ts-web seul : ts-web seul'
plan 'templates/stacks/ts/tsconfig.json' '{"stacks":["ts","ts-web","ts-effect"],"forges":false,"docs_only":false}' 'diff ts : ts et ses héritiers'
plan 'templates/project-base/justfile' '{"stacks":["python","ts","ts-web","ts-effect"],"forges":true,"docs_only":false}' 'diff project-base : les quatre stacks'
plan 'scripts/compose.sh' '{"stacks":["python","ts","ts-web","ts-effect"],"forges":true,"docs_only":false}' 'diff compose.sh : les quatre stacks'
plan 'tests/retrofit.test.sh' '{"stacks":["python","ts","ts-web","ts-effect"],"forges":true,"docs_only":false}' 'diff retrofit.test.sh : les quatre stacks'
plan 'justfile' '{"stacks":["python","ts","ts-web","ts-effect"],"forges":true,"docs_only":false}' 'diff justfile : les quatre stacks'
plan 'docs/ARCHITECTURE.md' '{"stacks":[],"forges":false,"docs_only":true}' 'diff docs-only : aucun stack'

# /verify : la consigne hors Cage conditionnée au diff est dans le skill, source unique ci-plan.
check '/verify exige check-stacks hors Cage via ci-plan' 'grep -q "just check-stacks" "$repo/.agents/skills/verify/SKILL.md" && grep -q "ci-plan" "$repo/.agents/skills/verify/SKILL.md" && grep -qi "hors Cage" "$repo/.agents/skills/verify/SKILL.md"'

# Hors périmètre du ticket : les preuves de stack ne rejoignent ni `just check` ni la Cage.
checkbody=$(cd "$repo" && just --show check)
check 'just check ne lance pas check-stacks (réseau, hors Cage)' '! grep -Eq "(^|[[:space:]])check-stacks([[:space:]]|$)" <<<"$checkbody"'

[ "$failures" -eq 0 ] && echo "check-stacks : tous les cas passent" || { echo "check-stacks : $failures cas en échec" >&2; exit 1; }
