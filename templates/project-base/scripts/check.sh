#!/usr/bin/env bash
# Point d'entrée unique des vérifications (`just check`, `just check-changed`, `just test`) : même chose
# en local, dans les workflows et en CI. Lance chaque recette just passée en argument, dans l'ordre, et
# finit par une ligne lisible par un agent : « RESULT: PASS » ou « RESULT: FAIL (<recette>) ».
#   ?recette     étape optionnelle : ignorée si le projet ne définit pas la recette (ex. ?contract)
#   --changed    retour rapide : exporte CHANGED_FILES (fichiers modifiés vs la base, un par ligne) et
#                CHANGED_BASE ; les recettes qui le savent se limitent à ces fichiers.
#   VERBOSE=1    affiche la sortie complète des recettes en temps réel (défaut : silence si vert).
#   CHECK_TEE=<fichier> conserve la sortie complète de chaque recette dans ce fichier, sans l'afficher :
#                un vérificateur garde le détail (tests, erreurs) sans noyer son terminal.
# Tout est écrit sur stderr (les workflows ne relaient que stderr à l'agent).
# Une recette verte n'affiche qu'une ligne concise ; une recette rouge affiche toute sa sortie.
# Budget par recette : CHECK_BUDGET_S (défaut 120 s) ; un dépassement avertit, ne bloque pas.
set -uo pipefail

budget=${CHECK_BUDGET_S:-120}
verbose=${VERBOSE:-}
tee_log=${CHECK_TEE:-}
log=$(mktemp) || { echo "check: impossible de créer le fichier temporaire" >&2; exit 1; }
trap 'rm -f "$log"' EXIT
if [ -n "$tee_log" ]; then : >"$tee_log" || { echo "check: impossible d'écrire $tee_log" >&2; exit 1; }; fi
if [ "${1:-}" = --changed ]; then
  shift
  CHANGED_BASE=$(./scripts/changed-files.sh --base) || { echo "RESULT: FAIL (base)" >&2; exit 1; }
  CHANGED_FILES=$(./scripts/changed-files.sh)
  # Limite de taille d'une variable d'environnement : au-delà, contrôle complet.
  if [ "${#CHANGED_FILES}" -ge 100000 ]; then echo "check: trop de fichiers modifiés, contrôle complet" >&2; CHANGED_FILES=''; fi
  export CHANGED_BASE CHANGED_FILES
  echo "check: $(printf '%s' "$CHANGED_FILES" | grep -c . || true) fichier(s) modifié(s) depuis ${CHANGED_BASE:0:8}" >&2
fi

recipes=" $(just --summary 2>/dev/null) "
for spec in "$@"; do
  recipe=${spec#\?}
  if [ "$recipe" != "$spec" ] && [ "${recipes#* "$recipe" }" = "$recipes" ]; then continue; fi
  start=$(date +%s)
  # CHECK_TEE ne descend pas dans les recettes : un check imbriqué écrirait dans le même fichier.
  if [ "$verbose" = 1 ]; then
    if ! env -u CHECK_TEE just "$recipe" 1>&2; then
      echo "RESULT: FAIL ($recipe)" >&2
      exit 1
    fi
  else
    if ! env -u CHECK_TEE just "$recipe" >"$log" 2>&1; then
      cat "$log" >&2
      [ -z "$tee_log" ] || cat "$log" >>"$tee_log"
      echo "RESULT: FAIL ($recipe)" >&2
      exit 1
    fi
    [ -z "$tee_log" ] || cat "$log" >>"$tee_log"
  fi
  took=$(($(date +%s) - start))
  echo "✓ $recipe (${took}s)" >&2
  if [ "$took" -gt "$budget" ]; then echo "check: « $recipe » a pris ${took} s (budget ${budget} s)" >&2; fi
done
echo "RESULT: PASS" >&2
