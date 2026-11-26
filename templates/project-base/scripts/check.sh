#!/usr/bin/env bash
# Point d'entrée unique des vérifications (`just check`, `just test`) : même chose en local, dans les
# workflows et en CI. Lance chaque recette just passée en argument, dans l'ordre, et finit par une
# ligne lisible par un agent : « RESULT: PASS » ou « RESULT: FAIL (<recette>) » (just peut ajouter la sienne).
# Tout est écrit sur stderr (les workflows ne relaient que stderr à l'agent).
# Budget par recette : CHECK_BUDGET_S (défaut 120 s) ; un dépassement avertit, ne bloque pas.
set -uo pipefail

budget=${CHECK_BUDGET_S:-120}
for recipe in "$@"; do
  start=$(date +%s)
  if ! just "$recipe" 1>&2; then
    echo "RESULT: FAIL ($recipe)" >&2
    exit 1
  fi
  took=$(($(date +%s) - start))
  if [ "$took" -gt "$budget" ]; then echo "check: « $recipe » a pris ${took} s (budget ${budget} s)" >&2; fi
done
echo "RESULT: PASS" >&2
