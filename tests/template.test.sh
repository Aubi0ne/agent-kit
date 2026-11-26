#!/usr/bin/env bash
# Preuve comportementale des scripts du template (check.sh, canaries.sh, pre-commit) sur un projet
# jetable issu de templates/project-base, recettes [TODO: CUSTOMIZE] remplacées par des commandes simples.
set -euo pipefail
# Les variables du guard héritées (ex. posées par la CI pour le dépôt réel) faussent les dépôts jetables.
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA

tpl="$(cd "$(dirname "$0")/.." && pwd)/templates/project-base"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   %s\n' "$1"; }
ko() { printf 'FAIL %s\n' "$1"; sed 's/^/     /' "$work/out" 2>/dev/null || true; failures=$((failures + 1)); }
git() { command git -c user.email=t@t -c user.name=t "$@"; }

p="$work/app"
cp -a "$tpl/." "$p" && cd "$p"
# Projet minimal : lint = pas de « FIXME » dans src/, fix = retire les espaces de fin de ligne.
mkdir -p src && printf 'export const a = 1;\n' > src/a.js
sed -i -E 's#^( +)@echo "just (typecheck|unit|integration|verify) : .*#\1true#' justfile
sed -i 's|^\(\s*\)@echo "just lint : .*|\1! grep -rn FIXME src/ >\&2|' justfile
sed -i 's|^\(\s*\)@echo "just fix : .*|\1sed -i "s/[[:space:]]*$//" {{ files }}|' justfile
git init -q -b main && git add -A && git commit -qm base && just setup >/dev/null

# check.sh : ligne RESULT et arrêt à la première étape rouge.
if just check >"$work/out" 2>&1 && grep -qx 'RESULT: PASS' "$work/out"; then ok "check : RESULT: PASS (canaries compris)"; else ko "check vert"; fi
printf '// FIXME\n' >> src/a.js
if ! just check >"$work/out" 2>&1 && grep -qx 'RESULT: FAIL (lint)' "$work/out"; then ok "check : RESULT: FAIL (lint)"; else ko "check rouge"; fi
git checkout -q src/a.js

# canaries : chacun mord ; un guard neutralisé est détecté.
if just canaries >"$work/out" 2>&1 && [ "$(grep -c '^ok   canary' "$work/out")" = 3 ]; then ok "canaries : les 3 garde-fous mordent"; else ko "canaries"; fi
cp scripts/agent-guard.sh "$work/guard.bak" && printf '#!/usr/bin/env bash\nexit 0\n' > scripts/agent-guard.sh
git add -A && git commit -qm "neutralise le guard" --no-verify
if ! just canaries >"$work/out" 2>&1 && grep -q 'garde-fou cassé' "$work/out"; then ok "canaries : guard neutralisé détecté"; else ko "guard neutralisé non détecté"; fi
cp "$work/guard.bak" scripts/agent-guard.sh && git add -A && git commit -qm "restaure" --no-verify

# canaries : une recette déjà rouge sans canary rend le canary non concluant (pas de faux vert).
mkdir -p canaries/lint-red/files/src && echo lint > canaries/lint-red/expect && printf 'x\n' > canaries/lint-red/files/src/x.js
printf '// FIXME\n' >> src/a.js && git add -A && git commit -qm "lint rouge" --no-verify
if ! just canaries >"$work/out" 2>&1 && grep -q 'non concluant' "$work/out"; then ok "canaries : baseline rouge = non concluant"; else ko "baseline rouge"; fi
git reset -q --hard HEAD~1

# pre-commit : corrige et réindexe ; refuse l'indexation partielle ; bloque ce qui reste.
printf 'export const b = 2;   \n' > src/b.js && git add src/b.js
if git commit -qm "feat: b" >"$work/out" 2>&1 && ! grep -q ' $' src/b.js && [ -z "$(git status --porcelain)" ]; then ok "pre-commit : corrigé et réindexé à la place de l'agent"; else ko "pre-commit fix"; fi
printf 'export const c = 3;\n' > src/c.js && git add src/c.js && printf '// encore\n' >> src/c.js
if ! git commit -qm "feat: c" >"$work/out" 2>&1 && grep -q 'partiellement indexés' "$work/out"; then ok "pre-commit : indexation partielle refusée"; else ko "indexation partielle"; fi
git add src/c.js && printf '// FIXME\n' >> src/c.js && git add src/c.js
if ! git commit -qm "feat: c" >"$work/out" 2>&1 && grep -q 'reste à corriger (just lint)' "$work/out"; then ok "pre-commit : n'affiche que ce qui reste (lint)"; else ko "pre-commit reste"; fi

[ "$failures" -eq 0 ] && echo "template: tous les cas passent" || { echo "template: $failures cas en échec" >&2; exit 1; }
