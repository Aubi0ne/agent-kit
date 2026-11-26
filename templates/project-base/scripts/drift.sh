#!/usr/bin/env bash
# Dérive des artefacts générés commités (client d'API depuis OpenAPI, schéma, rapport de surface
# publique…) : lance le générateur, puis échoue si un fichier suivi a changé ou si un fichier non
# suivi est apparu. Correction : régénérer et commiter le résultat, jamais éditer l'artefact à la main.
# Usage (recette `contract` du projet) : ./scripts/drift.sh <commande du générateur…>
set -euo pipefail

[ "$#" -gt 0 ] || { echo "usage : drift.sh <commande du générateur…>" >&2; exit 2; }
before=$(git status --porcelain)
"$@"
after=$(git status --porcelain)
if [ "$before" != "$after" ]; then
  echo "drift: artefacts générés désynchronisés du code (régénérer puis commiter) :" >&2
  comm -13 <(printf '%s\n' "$before" | sort) <(printf '%s\n' "$after" | sort) >&2
  git --no-pager diff --stat >&2
  exit 1
fi
echo "drift: artefacts générés à jour" >&2
