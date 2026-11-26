#!/usr/bin/env bash
# Fichiers modifiés depuis la base (commits + index + arbre de travail + non suivis), un par ligne,
# fichiers supprimés exclus. Base : AGENT_GUARD_BASE (défaut main ; origin/<base> préféré).
#   changed-files.sh          la liste
#   changed-files.sh --base   le commit de base (merge-base)
set -euo pipefail

base=${AGENT_GUARD_BASE:-main} ref=''
for c in "origin/$base" "$base"; do
  if git rev-parse -q --verify "$c^{commit}" >/dev/null 2>&1; then ref=$c; break; fi
done
[ -n "$ref" ] || { echo "changed-files: base '$base' introuvable" >&2; exit 2; }
mb=$(git merge-base "$ref" HEAD)
if [ "${1:-}" = --base ]; then echo "$mb"; exit 0; fi
{ git diff --name-only --diff-filter=ACMR "$mb"; git ls-files --others --exclude-standard; } | sort -u
