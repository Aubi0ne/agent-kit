#!/usr/bin/env bash
# Conventional Commits 1.0 : « type(portée)!: sujet », 100 caractères max sur la 1re ligne.
# Source du CHANGELOG et du numéro de version (git-cliff, cliff.toml). Vérifie un message de commit
# (hook commit-msg) ou un titre de PR (CI, squash merge). Lit le fichier donné, sinon stdin.
set -euo pipefail

types='feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert'
if [ "$#" -gt 0 ]; then line=$(head -n 1 "$1"); else line=$(head -n 1); fi
case $line in "Merge "* | "Revert \""* | "fixup! "* | "squash! "* | "amend! "*) exit 0 ;; esac
if ! printf '%s\n' "$line" | grep -Eq "^($types)(\([A-Za-z0-9._/-]+\))?!?: [^ ]" || [ "${#line}" -gt 100 ]; then
  echo "conventional: « $line » n'est pas un Conventional Commit." >&2
  echo "  attendu : type(portée)!: sujet — types : ${types//|/, } — 100 caractères max" >&2
  exit 1
fi
