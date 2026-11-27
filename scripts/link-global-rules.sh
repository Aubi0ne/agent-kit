#!/usr/bin/env bash
# Lie le fichier de règles globales d'un Home Repo (ex. global/AGENTS.md) vers les emplacements
# utilisateur des harnesses (Claude Code, Codex…). Ne remplace jamais un fichier réel existant ni un
# lien pointant vers ailleurs.
# Usage : scripts/link-global-rules.sh <fichier-global-AGENTS.md>
# Env : GLOBAL_RULE_TARGETS (chemins cibles séparés par des espaces).
set -euo pipefail

src_arg=${1:?usage : scripts/link-global-rules.sh <fichier>}
[ -f "$src_arg" ] || { echo "fichier introuvable : $src_arg" >&2; exit 1; }
src=$(realpath "$src_arg")
src_dir=$(dirname "$src")
targets=${GLOBAL_RULE_TARGETS:-"$HOME/.claude/CLAUDE.md $HOME/.codex/AGENTS.md"}

for target in $targets; do
  if [ -L "$target" ]; then
    cur=$(readlink "$target")
    case "$cur" in
      "$src" | "$src_dir"/*)
        ln -sfn "$src" "$target"
        echo "lié     $target"
        ;;
      *)
        echo "ignoré  $target (lien vers ailleurs)" >&2
        ;;
    esac
  elif [ -e "$target" ]; then
    echo "ignoré  $target (fichier existant : déplacer son contenu dans $src puis le retirer pour lier)" >&2
  else
    mkdir -p "$(dirname "$target")"
    ln -sfn "$src" "$target"
    echo "lié     $target"
  fi
done
