#!/usr/bin/env bash
# Brownfield : un gestionnaire de hooks déjà en place (husky, lefthook, pre-commit) continue de
# tourner. `just setup` pointe git sur .githooks/, et nos hooks appellent ce script en dernier :
# les hooks existants sont enchaînés, jamais remplacés. Usage : legacy-hooks.sh <hook> [args…]
set -euo pipefail

hook=${1:?nom du hook}
shift
warn() { echo "legacy-hooks: $*" >&2; }

if [ -f ".husky/$hook" ]; then
  sh -e ".husky/$hook" "$@"
fi
if [ -f lefthook.yml ] || [ -f .lefthook.yml ] || [ -f lefthook.yaml ]; then
  if command -v lefthook >/dev/null; then lefthook run "$hook" "$@"; else warn "lefthook.yml présent mais lefthook absent : ses hooks $hook ne tournent pas"; fi
fi
if [ -f .pre-commit-config.yaml ]; then
  if ! command -v pre-commit >/dev/null; then
    warn ".pre-commit-config.yaml présent mais pre-commit absent : ses hooks $hook ne tournent pas"
  elif [ "$hook" = commit-msg ]; then
    pre-commit run --hook-stage commit-msg --commit-msg-filename "$1"
  else
    pre-commit run --hook-stage "$hook"
  fi
fi
