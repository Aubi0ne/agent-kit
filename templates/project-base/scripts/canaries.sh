#!/usr/bin/env bash
# Canaries : la preuve que chaque garde-fou mord. Chaque canary pose du code volontairement fautif
# dans un worktree jetable ; la recette attendue doit PASSER sans lui (baseline) et ÉCHOUER avec lui.
# Un garde-fou qui ne rejette plus son canary est un garde-fou cassé.
#   canaries/<nom>/expect   recette just qui doit échouer (guard, lint, typecheck…)
#   canaries/<nom>/base/    optionnel : arborescence commitée avant le canary, pour simuler une
#                           modification (le guard ne compare qu'à ce commit de départ)
#   canaries/<nom>/files/   arborescence copiée à la racine du worktree, puis commitée
#   canaries/<nom>/match    optionnel : motif (ERE) attendu dans la sortie, preuve que l'échec a la
#                           bonne cause (et pas un module introuvable)
#   canaries/_setup.sh      optionnel, lancé dans le worktree (ROOT=<dépôt>) : ex. lier les dépendances
# Le guard d'un canary ne compare qu'au commit de départ : seul le défaut posé compte.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
wt="$tmp/wt"
cleanup() { git -C "$root" worktree remove --force "$wt" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
git -C "$root" worktree add --quiet --detach "$wt" HEAD
base0=$(git -C "$wt" rev-parse HEAD)
if [ -x "$root/canaries/_setup.sh" ]; then (cd "$wt" && ROOT="$root" "$root/canaries/_setup.sh"); fi

run() { (cd "$wt" && AGENT_GUARD_BASE="$start" ALLOW_GUARD_CHANGES='' just "$1" >"$tmp/out" 2>&1); }
reset() { git -C "$wt" reset --quiet --hard "$base0" && git -C "$wt" clean -fdq; }

failed=0 count=0 green=' '
for dir in "$root"/canaries/*/; do
  [ -f "$dir/expect" ] || continue
  name=$(basename "$dir") recipe=$(tr -d '[:space:]' <"$dir/expect") count=$((count + 1))
  reset
  if [ -d "$dir/base" ]; then
    cp -R "$dir/base/." "$wt/"
    git -C "$wt" add -A
    git -C "$wt" -c user.name=canary -c user.email=canary@localhost -c core.hooksPath=/dev/null \
      commit --quiet -m "canary base: $name"
  fi
  start=$(git -C "$wt" rev-parse HEAD)
  case $green in *" $recipe "*) ;; *)
    if ! run "$recipe"; then
      echo "canary « $name » non concluant : « just $recipe » échoue déjà sans lui :" >&2
      tail -n 20 "$tmp/out" >&2
      failed=$((failed + 1))
      continue
    fi
    green="$green$recipe " ;;
  esac
  cp -R "$dir/files/." "$wt/"
  git -C "$wt" add -A
  git -C "$wt" -c user.name=canary -c user.email=canary@localhost -c core.hooksPath=/dev/null commit --quiet -m "canary: $name"
  if run "$recipe"; then
    echo "canary « $name » : « just $recipe » ne le rejette plus — garde-fou cassé" >&2
    failed=$((failed + 1))
  elif [ -f "$dir/match" ] && ! grep -Eq -f "$dir/match" "$tmp/out"; then
    echo "canary « $name » : « just $recipe » échoue, mais pas pour la raison attendue ($(head -n 1 "$dir/match")) :" >&2
    tail -n 20 "$tmp/out" >&2
    failed=$((failed + 1))
  else
    echo "ok   canary « $name » rejeté par « just $recipe »" >&2
  fi
done
[ "$count" -gt 0 ] || { echo "canaries : aucun canary dans canaries/" >&2; exit 1; }
[ "$failed" -eq 0 ]
