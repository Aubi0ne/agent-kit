#!/usr/bin/env bash
# Pose le socle dans un dépôt cible sans jamais écraser un fichier existant : le profil de stack
# d'abord (templates/stacks/<stack>/, qui prime sur la base), puis templates/project-base/ pour le
# reste. Affiche « CONFLIT <fichier> » pour chaque fichier qui existait déjà dans la cible : il est
# laissé tel quel, à fusionner à la main. Utilisé par /init-project et par les tests des profils.
# Usage : scripts/compose.sh <stack|none> <cible>
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
stack=${1:?stack ou none} target=${2:?cible}
layers=()
if [ "$stack" != none ]; then
  if [ ! -d "$repo/templates/stacks/$stack" ]; then
    echo "profil inconnu : $stack (disponibles : $(ls "$repo/templates/stacks" | tr '\n' ' '))" >&2
    exit 2
  fi
  layers+=("$repo/templates/stacks/$stack")
fi
layers+=("$repo/templates/project-base")

files() { (cd "$1" && find . \( -type f -o -type l \) ! -path './.git/*' | sed 's|^\./||' | sort); }
mkdir -p "$target"
before=$(files "$target")
for layer in "${layers[@]}"; do cp -a --update=none "$layer/." "$target/"; done
offered=$(for layer in "${layers[@]}"; do files "$layer"; done | sort -u)
comm -12 <(printf '%s\n' "$before") <(printf '%s\n' "$offered") | sed '/^$/d; s/^/CONFLIT /'
