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
#   CHECK_JOBS=<n> nombre de travaux simultanés borné (défaut 1 pour les Projets dérivés ; le Kit pose
#                4) ; chaque travail a son répertoire temporaire et son journal, restitués dans l'ordre
#                des arguments. CHECK_JOBS=1 garde le déroulé séquentiel de secours.
# Tout est écrit sur stderr (les workflows ne relaient que stderr à l'agent).
# Une recette verte n'affiche qu'une ligne concise ; une recette rouge affiche toute sa sortie.
# Un seul contrôle complet à la fois par machine et par utilisateur : les autres attendent leur tour, au
# plus CHECK_QUEUE_WAIT_S (défaut 600 s), puis passent quand même avec un avertissement. Hors file : la CI,
# --changed, les contrôles imbriqués (CHECK_QUEUE=0 est transmis aux recettes), une machine sans flock.
# Budget par recette : CHECK_BUDGET_S (défaut 120 s) ; un dépassement avertit, ne bloque pas.
set -uo pipefail

budget=${CHECK_BUDGET_S:-120}
verbose=${VERBOSE:-}
tee_log=${CHECK_TEE:-}
jobs=${CHECK_JOBS:-1}
case "$jobs" in
  '' | *[!0-9]* | 0)
    echo "check: CHECK_JOBS invalide ($jobs), mode séquentiel" >&2
    jobs=1
    ;;
esac
log=$(mktemp) || { echo "check: impossible de créer le fichier temporaire" >&2; exit 1; }
workroot=''
cleanup() {
  rm -f "$log"
  [ -z "$workroot" ] || rm -rf "$workroot"
}
trap cleanup EXIT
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

queue=${CHECK_QUEUE:-1}
[ -z "${CI:-}" ] || queue=${CHECK_QUEUE:-0}
[ -z "${CHANGED_BASE:-}" ] || queue=0
if [ "$queue" != 0 ] && command -v flock >/dev/null 2>&1; then
  # Chemin fixe, hors TMPDIR : chaque agent a le sien, le verrou doit être commun.
  lock=${CHECK_QUEUE_LOCK:-/tmp/agent-kit-check-$(id -u).lock}
  if { exec 9>>"$lock"; } 2>/dev/null; then
    if ! flock -n 9; then
      wait_s=${CHECK_QUEUE_WAIT_S:-600}
      echo "check: un autre contrôle tourne sur cette machine, attente (max ${wait_s} s)…" >&2
      flock -w "$wait_s" 9 || echo "check: toujours occupé après ${wait_s} s, lancement sans attendre" >&2
    fi
  else
    echo "check: verrou $lock inaccessible, lancement sans file d'attente" >&2
  fi
fi
export CHECK_QUEUE=0

recipes=" $(just --summary 2>/dev/null) "
if [ "$jobs" -gt 1 ]; then
  specs=()
  for spec in "$@"; do
    recipe=${spec#\?}
    if [ "$recipe" != "$spec" ] && [ "${recipes#* "$recipe" }" = "$recipes" ]; then continue; fi
    specs+=("$recipe")
  done
  n=${#specs[@]}
  if [ "$n" -gt 0 ]; then
    base_tmp=${TMPDIR:-/tmp}
    base_tmp=${base_tmp%/}
    # Préfixe court : un TMPDIR imbriqué trop long casserait les chemins de sockets Unix des tests.
    workroot=$(mktemp -d "$base_tmp/ck.XXXXXX") || { echo "check: impossible de créer le répertoire temporaire" >&2; exit 1; }
  fi
  run_job() {
    local idx=$1 recipe=$2 start end rc=0
    local jobtmp="$workroot/$idx" joblog="$workroot/$idx.log"
    mkdir -p "$jobtmp" || { echo "check: impossible de créer $jobtmp" >"$joblog" 2>&1; rc=1; }
    start=$(date +%s)
    if [ "$rc" = 0 ]; then
      # CHECK_TEE ne descend pas dans les recettes : un check imbriqué écrirait dans le même fichier.
      # Le verrou (fd 9) non plus : un démon laissé par une recette le garderait après la fin.
      env -u CHECK_TEE TMPDIR="$jobtmp" TMP="$jobtmp" TEMP="$jobtmp" \
        just "$recipe" >"$joblog" 2>&1 9>&- || rc=$?
    fi
    end=$(date +%s)
    printf '%s\n' "$rc" >"$workroot/$idx.rc"
    printf '%s\n' "$((end - start))" >"$workroot/$idx.took"
    : >"$workroot/$idx.done"
  }
  pids=()
  idxs=()
  rcs=()
  tooks=()
  next=0
  while [ "$next" -lt "$n" ] || [ "${#pids[@]}" -gt 0 ]; do
    while [ "$next" -lt "$n" ] && [ "${#pids[@]}" -lt "$jobs" ]; do
      run_job "$next" "${specs[$next]}" 9>&- &
      pids+=("$!")
      idxs+=("$next")
      next=$((next + 1))
    done
    completed=0
    npids=()
    nidxs=()
    for j in "${!pids[@]}"; do
      pid=${pids[$j]}
      idx=${idxs[$j]}
      if [ -e "$workroot/$idx.done" ]; then
        wait "$pid" 2>/dev/null || true
        rcs[$idx]=$(cat "$workroot/$idx.rc")
        tooks[$idx]=$(cat "$workroot/$idx.took")
        completed=1
      else
        npids+=("$pid")
        nidxs+=("$idx")
      fi
    done
    pids=()
    [ "${#npids[@]}" -eq 0 ] || pids=("${npids[@]}")
    idxs=()
    [ "${#nidxs[@]}" -eq 0 ] || idxs=("${nidxs[@]}")
    if [ "$completed" = 0 ] && [ "${#pids[@]}" -gt 0 ]; then sleep 0.05; fi
  done
  for ((i = 0; i < n; i++)); do
    recipe=${specs[$i]}
    rc=${rcs[$i]:-1}
    took=${tooks[$i]:-0}
    joblog="$workroot/$i.log"
    if [ "$rc" != 0 ]; then
      cat "$joblog" >&2
      if [ "$verbose" != 1 ] && [ -n "$tee_log" ]; then cat "$joblog" >>"$tee_log"; fi
      echo "RESULT: FAIL ($recipe)" >&2
      exit 1
    fi
    if [ "$verbose" = 1 ]; then
      [ ! -s "$joblog" ] || cat "$joblog" >&2
    else
      [ -z "$tee_log" ] || cat "$joblog" >>"$tee_log"
    fi
    echo "✓ $recipe (${took}s)" >&2
    if [ "$took" -gt "$budget" ]; then echo "check: « $recipe » a pris ${took} s (budget ${budget} s)" >&2; fi
  done
else
  for spec in "$@"; do
    recipe=${spec#\?}
    if [ "$recipe" != "$spec" ] && [ "${recipes#* "$recipe" }" = "$recipes" ]; then continue; fi
    start=$(date +%s)
    # CHECK_TEE ne descend pas dans les recettes : un check imbriqué écrirait dans le même fichier.
    # Le verrou (fd 9) non plus : un démon laissé par une recette le garderait après la fin.
    if [ "$verbose" = 1 ]; then
      if ! env -u CHECK_TEE just "$recipe" 1>&2 9>&-; then
        echo "RESULT: FAIL ($recipe)" >&2
        exit 1
      fi
    else
      if ! env -u CHECK_TEE just "$recipe" >"$log" 2>&1 9>&-; then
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
fi
echo "RESULT: PASS" >&2
