#!/usr/bin/env bash
# Pose le socle dans un dépôt cible sans jamais écraser un fichier existant. Couches, dans l'ordre
# de priorité : profil de stack (templates/stacks/<stack>/), forge (templates/forges/<forge>/),
# puis templates/project-base/. Affiche « CONFLIT <fichier> » pour chaque fichier qui existait déjà
# dans la cible : il est laissé tel quel, à fusionner à la main ; un .gitignore existant reçoit les
# lignes manquantes (fusion additive). Utilisé par /init-project et les tests.
#
# Usage : scripts/compose.sh [--retrofit] [--forge github|gitlab] <stack|none> <cible>
#   --retrofit   dépôt existant : ni le code d'exemple ni les canaries de la stack (listés dans
#                templates/stacks/<stack>/.example-files) ; ils sont à réécrire sur le vrai code.
#   --forge      github (défaut, compatible Forgejo) ou gitlab : la CI GitHub n'est alors pas posée.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
retrofit=0 forge=github
while [ "$#" -gt 2 ]; do
  case $1 in
    --retrofit) retrofit=1; shift ;;
    --forge) forge=${2:?github|gitlab}; shift 2 ;;
    *) echo "option inconnue : $1" >&2; exit 2 ;;
  esac
done
stack=${1:?stack ou none} target=${2:?cible}

layers=() excludes=() forge_exclude='^$'
case $forge in
  github) ;;
  gitlab) forge_exclude='^\.github/(workflows|actions)/' ;;
  *) echo "forge inconnue : $forge (github, gitlab)" >&2; exit 2 ;;
esac
if [ "$stack" != none ]; then
  [ -d "$repo/templates/stacks/$stack" ] || { echo "profil inconnu : $stack (disponibles : $(ls "$repo/templates/stacks" | tr '\n' ' '))" >&2; exit 2; }
  layers+=("$repo/templates/stacks/$stack")
  stack_exclude='^$'
  if [ "$retrofit" = 1 ]; then
    stack_exclude="^($(grep -v '^#' "$repo/templates/stacks/$stack/.example-files" | sed '/^$/d' | paste -sd '|' -))"
  fi
  excludes+=("$stack_exclude|$forge_exclude")
fi
if [ "$forge" != github ]; then layers+=("$repo/templates/forges/$forge"); excludes+=("$forge_exclude"); fi
layers+=("$repo/templates/project-base")
excludes+=("$forge_exclude")

files() { (cd "$1" && find . \( -type f -o -type l \) ! -path './.git/*' | sed 's|^\./||' | sort); }
mkdir -p "$target"
before=$(files "$target")
offered=''
for i in "${!layers[@]}"; do
  layer=${layers[$i]} exclude=${excludes[$i]}
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    if printf '%s\n' "$f" | grep -Eq "$exclude"; then continue; fi
    offered="$offered$f
"
    if [ "$(basename "$f")" = .gitignore ] && [ -f "$target/$f" ]; then
      # Fusion additive : seules les lignes absentes sont ajoutées, rien n'est retiré.
      missing=$(grep -vxF -f "$target/$f" "$layer/$f" | grep -v '^#' | sed '/^$/d' || true)
      if [ -n "$missing" ]; then
        printf '\n# Ajouté par le socle agentique (%s)\n%s\n' "${layer#"$repo/"}" "$missing" >>"$target/$f"
      fi
      continue
    elif [ ! -e "$target/$f" ] && [ ! -L "$target/$f" ]; then
      mkdir -p "$(dirname "$target/$f")"
      cp -a "$layer/$f" "$target/$f"
    fi
  done <<EOF
$(files "$layer" | grep -v '^\.example-files$')
EOF
done
comm -12 <(printf '%s\n' "$before") <(printf '%s' "$offered" | sort -u) | { grep -v '\(^\|/\)\.gitignore$' || true; } | sed '/^$/d; s/^/CONFLIT /'
