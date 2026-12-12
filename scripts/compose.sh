#!/usr/bin/env bash
# Pose le socle dans un dépôt cible sans jamais écraser un fichier existant. Couches, dans l'ordre
# de priorité : profil de stack (templates/stacks/<stack>/), puis le profil qu'il étend (son fichier
# .extends : nom d'un autre profil, ex. ts-web étend ts), forge (templates/forges/<forge>/),
# puis templates/project-base/. Affiche « CONFLIT <fichier> » pour chaque fichier qui existait déjà
# dans la cible : il est laissé tel quel, à fusionner à la main ; un .gitignore existant reçoit les
# lignes manquantes (fusion additive). Utilisé par /init-project et les tests.
#
# Usage : scripts/compose.sh [--retrofit] [--forge github|gitlab] [--delivery kit|external] <stack|none> <cible>
#   --retrofit   dépôt existant : ni le code d'exemple ni les canaries de la stack (listés dans
#                templates/stacks/<stack>/.example-files, et ceux des profils étendus) ; ils sont à
#                réécrire sur le vrai code.
#   --forge      github (défaut) ou gitlab : rien n'est alors posé sous .github/.
#   --delivery   kit (défaut, ADR 0002 du socle : artefact unique, deploy/promote/release) ou external :
#                livraison faite hors du dépôt (outil de CD, GitOps…) ; ni deploy.just, ni scripts
#                deploy/promote/release, ni workflows promote/release, et l'ADR 0002 « livraison externe ».
# Blocs conditionnels (lignes « >>> nom » et « <<< nom ») des fichiers posés : « livraison-kit » /
# « livraison-externe » (le bloc de l'autre mode est retiré), « ui-rules » (retiré si aucun profil
# de la chaîne ne pose docs/agents/ui-rules.md, ex. ts-web) et « design » (retiré si aucun profil
# ne pose docs/design/DESIGN.md). Les marqueurs partent avec. Un fichier déjà présent n'est
# jamais modifié.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
retrofit=0 forge=github delivery=kit
while [ "$#" -gt 2 ]; do
  case $1 in
    --retrofit) retrofit=1; shift ;;
    --forge) forge=${2:?github|gitlab}; shift 2 ;;
    --delivery) delivery=${2:?kit|external}; shift 2 ;;
    *) echo "option inconnue : $1" >&2; exit 2 ;;
  esac
done
stack=${1:?stack ou none} target=${2:?cible}

layers=() excludes=() forge_exclude='^$'
case $forge in
  github) ;;
  gitlab) forge_exclude='^\.github/' ;;
  *) echo "forge inconnue : $forge (github, gitlab)" >&2; exit 2 ;;
esac
case $delivery in
  kit) forge_exclude="$forge_exclude|^docs/adr/0002-livraison-externe\.md\$" drop=livraison-externe ;;
  external) forge_exclude="$forge_exclude|^(deploy\.just|scripts/(deploy|promote|release)\.sh|\.github/workflows/(promote|release)\.ya?ml|docs/adr/0002-livraison-continue\.md)\$" drop=livraison-kit ;;
  *) echo "livraison inconnue : $delivery (kit, external)" >&2; exit 2 ;;
esac
if [ "$stack" != none ]; then
  # Lignes utiles d'un fichier de profil : ni commentaire ni ligne vide ; fichier absent : rien.
  entries() { [ ! -f "$1" ] || sed 's/[[:space:]]*$//; /^[[:space:]]*#/d; /^$/d' "$1"; }
  chain=() profile=$stack
  while [ -n "$profile" ]; do
    if ! [[ $profile =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]] || [ ! -d "$repo/templates/stacks/$profile" ]; then
      echo "profil inconnu : $profile (disponibles : $(ls "$repo/templates/stacks" | tr '\n' ' '))" >&2; exit 2
    fi
    case " ${chain[*]} " in *" $profile "*) echo "profil : héritage circulaire ($profile)" >&2; exit 2 ;; esac
    chain+=("$profile")
    parent=$(entries "$repo/templates/stacks/$profile/.extends")
    [ "$(printf '%s' "$parent" | grep -c '')" -le 1 ] || { echo "profil $profile : .extends n'étend qu'un profil" >&2; exit 2; }
    profile=$parent
  done
  stack_exclude='^$'
  if [ "$retrofit" = 1 ]; then
    patterns=$(for p in "${chain[@]}"; do entries "$repo/templates/stacks/$p/.example-files"; done | sort -u | paste -sd '|' -)
    [ -z "$patterns" ] || stack_exclude="^($patterns)"
  fi
  for p in "${chain[@]}"; do
    layers+=("$repo/templates/stacks/$p")
    excludes+=("$stack_exclude|$forge_exclude")
  done
fi
if [ "$forge" != github ]; then layers+=("$repo/templates/forges/$forge"); excludes+=("$forge_exclude"); fi
layers+=("$repo/templates/project-base")
excludes+=("$forge_exclude")

# Blocs conditionnels « ui-rules » et « design » : gardés seulement si un profil de la chaîne
# pose le fichier visé (docs/agents/ui-rules.md, resp. docs/design/DESIGN.md).
ui_rules=0 design=0
for layer in "${layers[@]}"; do
  [ ! -f "$layer/docs/agents/ui-rules.md" ] || ui_rules=1
  [ ! -f "$layer/docs/design/DESIGN.md" ] || design=1
done
drop_blocks=$drop
[ "$ui_rules" = 1 ] || drop_blocks="$drop
ui-rules"
[ "$design" = 1 ] || drop_blocks="$drop_blocks
design"
drop_re=$(printf '%s\n' $drop_blocks | paste -sd '|' -)

files() { (cd "$1" && find . \( -type f -o -type l \) ! -path './.git/*' | sed 's|^\./||' | sort); }
mkdir -p "$target"
before=$(files "$target")
offered='' posed=''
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
      posed="$posed$f
"
    fi
  done <<EOF
$(files "$layer" | grep -Ev '^\.(example-files|extends)$' || true)
EOF
done
# Blocs conditionnels des seuls fichiers posés ici (texte, liens exclus) : livraison (ADR 0013),
# ui-rules (profil qui pose docs/agents/ui-rules.md, ex. ts-web) et design (profil qui pose
# docs/design/DESIGN.md).
while IFS= read -r f; do
  [ -n "$f" ] && [ -f "$target/$f" ] && [ ! -L "$target/$f" ] || continue
  grep -Eq '>>> (livraison-|ui-rules|design)' "$target/$f" || continue
  # sed portable (pas de -i) ; cat > préserve les droits du fichier.
  sed -E -e "/>>> ($drop_re)( |\$)/,/<<< ($drop_re)( |\$)/d" -e '/(>>>|<<<) (livraison-(kit|externe)|ui-rules|design)( |$)/d' "$target/$f" >"$target/$f.compose"
  cat "$target/$f.compose" >"$target/$f" && rm "$target/$f.compose"
done <<EOF
$posed
EOF
comm -12 <(printf '%s\n' "$before") <(printf '%s' "$offered" | sort -u) | { grep -v '\(^\|/\)\.gitignore$' || true; } | sed '/^$/d; s/^/CONFLIT /'
