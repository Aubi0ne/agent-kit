#!/usr/bin/env bash
# Promeut vers <to> l'artefact déjà vérifié en <from> : par défaut celui qui tourne en <from>
# (tag deployed/<from>). Un commit jamais déployé avec succès en <from> est refusé : on ne promeut
# que ce qui a été vérifié. L'approbation humaine est portée par la CI (environnements protégés).
# Usage : promote.sh <from> <to> [sha]
set -euo pipefail

from=${1:?environnement source} to=${2:?environnement cible}
if git remote get-url origin >/dev/null 2>&1; then git fetch -q --force --tags origin || true; fi
if [ -n "${3:-}" ]; then
  sha=$(git rev-parse --verify "$3^{commit}")
else
  sha=$(git rev-parse -q --verify "refs/tags/deployed/$from^{commit}") || { echo "promote: rien ne tourne en $from" >&2; exit 1; }
fi
if ! git rev-parse -q --verify "refs/tags/deploy/$from/${sha:0:8}" >/dev/null; then
  echo "promote: ${sha:0:8} n'a jamais été déployé avec succès en $from : refusé" >&2
  exit 1
fi
echo "promote: $from → $to : ${sha:0:8}" >&2
exec ./scripts/deploy.sh "$to" "$sha"
