#!/usr/bin/env bash
# Rend les skills du Home Repo disponibles dans toutes les sessions, quel que soit le projet : un lien
# par skill dans les dossiers utilisateur des harnesses (Claude Code : ~/.claude/skills ; Codex,
# OpenCode et autres Agent Skills : ~/.agents/skills). Ensuite, un `git pull` suffit à les mettre à jour.
# Ne remplace jamais un dossier ni un lien qui ne vient pas de ce dépôt : il est signalé et laissé.
# Retire les liens morts qui pointaient ici. Non liés : les skills propres au Home Repo (verify).
# Env : SKILL_DIRS (dossiers cibles, séparés par des espaces).
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
src="$repo/.agents/skills"
local_only=' verify '
dests=${SKILL_DIRS:-"$HOME/.claude/skills $HOME/.agents/skills"}

for dest in $dests; do
  if [ -L "$dest" ]; then
    case "$(readlink -f "$dest")" in "$repo" | "$repo"/*) echo "refus : $dest pointe dans le Home Repo" >&2; exit 1 ;; esac
  fi
  mkdir -p "$dest"
  for dir in "$src"/*/; do
    name=$(basename "$dir")
    case $local_only in *" $name "*) continue ;; esac
    [ -f "$dir/SKILL.md" ] || continue
    target="$dest/$name"
    if [ -L "$target" ]; then
      case "$(readlink "$target")" in "$src"/*) ;; *) echo "ignoré  $target (lien vers ailleurs)" >&2; continue ;; esac
    elif [ -e "$target" ]; then
      echo "ignoré  $target (dossier existant : le retirer à la main pour lier celui du Home Repo)" >&2
      continue
    fi
    ln -sfn "${dir%/}" "$target"
    echo "lié     $target"
  done
  for link in "$dest"/*; do
    if [ -L "$link" ] && [ ! -e "$link" ]; then
      case "$(readlink "$link")" in "$src"/*) rm "$link" && echo "retiré  $link (lien mort)" ;; esac
    fi
  done
done
