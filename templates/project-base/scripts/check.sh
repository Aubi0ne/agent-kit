#!/usr/bin/env bash
# Point d'entrée unique des vérifications (`just check`, `just check-changed`, `just test`) : même chose
# en local, dans les workflows et en CI. Lance chaque recette just passée en argument, dans l'ordre, et
# finit par une ligne lisible par un agent : « RESULT: PASS » ou « RESULT: FAIL (<recette>) ».
#   ?recette     étape optionnelle : ignorée si le projet ne définit pas la recette (ex. ?contract)
#   --changed    retour rapide : exporte CHANGED_FILES (fichiers modifiés vs la base, un par ligne) et
#                CHANGED_BASE ; les recettes qui le savent se limitent à ces fichiers.
# Tout est écrit sur stderr (les workflows ne relaient que stderr à l'agent).
# Budget par recette : CHECK_BUDGET_S (défaut 120 s) ; un dépassement avertit, ne bloque pas.
set -uo pipefail

budget=${CHECK_BUDGET_S:-120}
if [ "${1:-}" = --changed ]; then
  shift
  base=${AGENT_GUARD_BASE:-main} ref=''
  for c in "origin/$base" "$base"; do
    if git rev-parse -q --verify "$c^{commit}" >/dev/null 2>&1; then ref=$c; break; fi
  done
  [ -n "$ref" ] || { echo "check: base '$base' introuvable" >&2; echo "RESULT: FAIL (base)" >&2; exit 1; }
  CHANGED_BASE=$(git merge-base "$ref" HEAD)
  CHANGED_FILES=$({ git diff --name-only --diff-filter=ACMR "$CHANGED_BASE"; git ls-files --others --exclude-standard; } | sort -u)
  export CHANGED_BASE CHANGED_FILES
  echo "check: $(printf '%s' "$CHANGED_FILES" | grep -c . || true) fichier(s) modifié(s) depuis ${CHANGED_BASE:0:8}" >&2
fi

recipes=" $(just --summary 2>/dev/null) "
for spec in "$@"; do
  recipe=${spec#\?}
  if [ "$recipe" != "$spec" ] && [ "${recipes#* "$recipe" }" = "$recipes" ]; then continue; fi
  start=$(date +%s)
  if ! just "$recipe" 1>&2; then
    echo "RESULT: FAIL ($recipe)" >&2
    exit 1
  fi
  took=$(($(date +%s) - start))
  if [ "$took" -gt "$budget" ]; then echo "check: « $recipe » a pris ${took} s (budget ${budget} s)" >&2; fi
done
echo "RESULT: PASS" >&2
