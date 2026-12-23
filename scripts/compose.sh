#!/usr/bin/env bash
# Pose le socle dans un dépôt cible sans jamais écraser un fichier existant. Couches, dans l'ordre
# de priorité : profil de stack (templates/stacks/<stack>/), puis le profil qu'il étend (son fichier
# .extends : nom d'un autre profil, ex. ts-web étend ts), forge (templates/forges/<forge>/),
# puis templates/project-base/. Affiche « CONFLIT <fichier> » pour chaque fichier qui existait déjà
# dans la cible : il est laissé tel quel, à fusionner à la main ; un .gitignore existant reçoit les
# lignes manquantes (fusion additive). Utilisé par /init-project et les tests.
#
# Usage : scripts/compose.sh [--retrofit] [--forge github|gitlab] [--delivery kit|external] <stack|none> <cible>
#         scripts/compose.sh --diff <cible>
#   --retrofit   dépôt existant : ni le code d'exemple ni les canaries de la stack (listés dans
#                templates/stacks/<stack>/.example-files, et ceux des profils étendus) ; ils sont à
#                réécrire sur le vrai code.
#   --forge      github (défaut) ou gitlab : rien n'est alors posé sous .github/.
#   --delivery   kit (défaut, ADR 0002 du socle : artefact unique, deploy/promote/release) ou external :
#                livraison faite hors du dépôt (outil de CD, GitOps…) ; ni deploy.just, ni scripts
#                deploy/promote/release, ni workflows promote/release, et l'ADR 0002 « livraison externe ».
#   --diff       relit le manifeste .agent-kit.json de <cible>, recompose le socle d'origine dans un
#                dossier temporaire (sans les fichiers .example-files), liste « DIFF <fichier> » pour
#                chaque fichier du socle différent ou absent côté projet et ne modifie aucun fichier.
#                Le manifeste lui-même est exclu de la comparaison (il suit le HEAD du kit, pas les
#                templates). Codes de sortie : 0 aucune dérive, 1 dérive listée, 2 erreur (manifeste
#                absent ou invalide, options). Sans manifeste, --diff échoue sans rien écrire.
# Blocs conditionnels (lignes « >>> nom » et « <<< nom ») des fichiers posés : « livraison-kit » /
# « livraison-externe » (le bloc de l'autre mode est retiré), « ui-rules » (retiré si aucun profil
# de la chaîne ne pose docs/agents/ui-rules.md, ex. ts-web) et « design » (retiré si aucun profil
# ne pose docs/design/DESIGN.md). Les marqueurs partent avec. Un fichier déjà présent n'est
# jamais modifié.
# Manifeste de pose : <cible>/.agent-kit.json (jamais écrasé s'il existe), JSON stable avec kit_ref
# (tag exact de HEAD, sinon SHA), kit_sha, stack (chaîne résolue, vide pour none), forge et delivery.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
diff=0 retrofit=0 forge=github delivery=kit
if [ "${1:-}" = --diff ]; then
  diff=1
  shift
  [ "$#" -eq 1 ] || { echo "usage : scripts/compose.sh --diff <cible>" >&2; exit 2; }
  target=$1
  manifest="$target/.agent-kit.json"
  [ -f "$manifest" ] || {
    echo "manifeste absent : $manifest (projet non composé par scripts/compose.sh ; aucun fichier écrit)" >&2
    exit 2
  }
  if ! parsed=$(node - "$manifest" <<'NODE'
const fs = require("node:fs");
const file = process.argv[2];
const fail = (reason) => {
  console.error(`manifeste invalide : ${file} (${reason})`);
  process.exit(2);
};
let m;
try {
  m = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (error) {
  fail(`JSON illisible : ${error.message}`);
}
if (m === null || typeof m !== "object" || Array.isArray(m)) fail("objet JSON attendu");
let stack;
if (typeof m.stack === "string") stack = m.stack === "" || m.stack === "none" ? [] : [m.stack];
else if (Array.isArray(m.stack) && m.stack.every((name) => typeof name === "string" && name.trim() !== ""))
  stack = m.stack.filter((name) => name !== "none");
else fail("stack invalide (chaîne ou liste de profils attendue)");
if (!["github", "gitlab"].includes(m.forge)) fail("forge invalide");
if (!["kit", "external"].includes(m.delivery)) fail("delivery invalide");
console.log(stack.join(" "));
console.log(m.forge);
console.log(m.delivery);
NODE
  ); then
    exit 2
  fi
  stack_line=$(printf '%s\n' "$parsed" | sed -n '1p')
  forge=$(printf '%s\n' "$parsed" | sed -n '2p')
  delivery=$(printf '%s\n' "$parsed" | sed -n '3p')
  if [ -z "$stack_line" ] || [ "$stack_line" = none ]; then stack=none; else stack=${stack_line%% *}; fi
  retrofit=1
else
  while [ "$#" -gt 2 ]; do
    case $1 in
      --retrofit) retrofit=1; shift ;;
      --forge) forge=${2:?github|gitlab}; shift 2 ;;
      --delivery) delivery=${2:?kit|external}; shift 2 ;;
      *) echo "option inconnue : $1" >&2; exit 2 ;;
    esac
  done
  stack=${1:?stack ou none} target=${2:?cible}
fi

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
chain=()
if [ "$stack" != none ]; then
  # Lignes utiles d'un fichier de profil : ni commentaire ni ligne vide ; fichier absent : rien.
  entries() { [ ! -f "$1" ] || sed 's/[[:space:]]*$//; /^[[:space:]]*#/d; /^$/d' "$1"; }
  profile=$stack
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

example_files=''
if [ "$diff" = 1 ] && [ "${#chain[@]}" -gt 0 ]; then
  # Chemins réels des fichiers d'exemple des profils : seuls eux peuvent réapparaître via un
  # fichier de project-base de même nom ; ils restent hors du périmètre du diff.
  example_files=$(for p in "${chain[@]}"; do
    (cd "$repo/templates/stacks/$p" && find . \( -type f -o -type l \) | sed 's|^\./||' | while IFS= read -r f; do
      if printf '%s\n' "$f" | grep -Eq "$stack_exclude"; then printf '%s\n' "$f"; fi
    done)
  done | sort -u)
fi

write_manifest() {
  local dest=$1 kit_sha kit_ref tag
  kit_sha=$(git -C "$repo" rev-parse HEAD 2>/dev/null || true)
  if [ -n "$kit_sha" ]; then
    tag=$(git -C "$repo" describe --exact-match --tags HEAD 2>/dev/null || true)
    tag=${tag%%$'\n'*}
    kit_ref=${tag:-$kit_sha}
  else
    kit_ref=${AGENT_KIT_REF:-inconnu}
    kit_sha=$kit_ref
  fi
  MANIFEST_DEST="$dest" KIT_REF="$kit_ref" KIT_SHA="$kit_sha" FORGE="$forge" DELIVERY="$delivery" \
    STACK_CHAIN="${chain[*]:-}" node <<'NODE'
const fs = require("node:fs");
const env = process.env;
const manifest = {
  kit_ref: env.KIT_REF,
  kit_sha: env.KIT_SHA,
  stack: env.STACK_CHAIN === "" ? [] : env.STACK_CHAIN.split(" "),
  forge: env.FORGE,
  delivery: env.DELIVERY,
};
fs.writeFileSync(env.MANIFEST_DEST, `${JSON.stringify(manifest, null, 2)}\n`);
NODE
}

compose_into() {
  local dest=$1 offered='' posed='' i layer exclude f missing before mf=.agent-kit.json
  mkdir -p "$dest"
  before=$(files "$dest")
  for i in "${!layers[@]}"; do
    layer=${layers[$i]} exclude=${excludes[$i]}
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      if printf '%s\n' "$f" | grep -Eq "$exclude"; then continue; fi
      offered="$offered$f
"
      if [ "$(basename "$f")" = .gitignore ] && [ -f "$dest/$f" ]; then
        # Fusion additive : seules les lignes absentes sont ajoutées, rien n'est retiré.
        missing=$(grep -vxF -f "$dest/$f" "$layer/$f" | grep -v '^#' | sed '/^$/d' || true)
        if [ -n "$missing" ]; then
          printf '\n# Ajouté par le socle agentique (%s)\n%s\n' "${layer#"$repo/"}" "$missing" >>"$dest/$f"
        fi
        continue
      elif [ ! -e "$dest/$f" ] && [ ! -L "$dest/$f" ]; then
        mkdir -p "$(dirname "$dest/$f")"
        cp -a "$layer/$f" "$dest/$f"
        posed="$posed$f
"
      fi
    done <<EOF
$(files "$layer" | grep -Ev '^\.(example-files|extends)$' || true)
EOF
  done
  offered="$offered$mf
"
  if [ ! -e "$dest/$mf" ] && [ ! -L "$dest/$mf" ]; then
    write_manifest "$dest/$mf"
    posed="$posed$mf
"
  fi
  # Blocs conditionnels des seuls fichiers posés ici (texte, liens exclus) : livraison (ADR 0013),
  # ui-rules (profil qui pose docs/agents/ui-rules.md, ex. ts-web) et design (profil qui pose
  # docs/design/DESIGN.md).
  while IFS= read -r f; do
    [ -n "$f" ] && [ -f "$dest/$f" ] && [ ! -L "$dest/$f" ] || continue
    grep -Eq '>>> (livraison-|ui-rules|design)' "$dest/$f" || continue
    # sed portable (pas de -i) ; cat > préserve les droits du fichier.
    sed -E -e "/>>> ($drop_re)( |\$)/,/<<< ($drop_re)( |\$)/d" -e '/(>>>|<<<) (livraison-(kit|externe)|ui-rules|design)( |$)/d' "$dest/$f" >"$dest/$f.compose"
    cat "$dest/$f.compose" >"$dest/$f" && rm "$dest/$f.compose"
  done <<EOF
$posed
EOF
  comm -12 <(printf '%s\n' "$before") <(printf '%s' "$offered" | sort -u) | { grep -v '\(^\|/\)\.gitignore$' || true; } | sed '/^$/d; s/^/CONFLIT /'
}

if [ "$diff" = 1 ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  compose_into "$tmp" >/dev/null
  drift=0
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    if [ "$f" = .agent-kit.json ]; then continue; fi
    if [ -n "$example_files" ] && printf '%s\n' "$example_files" | grep -Fxq "$f"; then continue; fi
    if [ ! -e "$target/$f" ] && [ ! -L "$target/$f" ]; then
      echo "DIFF $f"; drift=1
    elif [ -L "$tmp/$f" ] || [ -L "$target/$f" ]; then
      if [ ! -L "$tmp/$f" ] || [ ! -L "$target/$f" ] || [ "$(readlink "$tmp/$f")" != "$(readlink "$target/$f")" ]; then
        echo "DIFF $f"; drift=1
      fi
    elif [ "$(basename "$f")" = .gitignore ] && [ -f "$target/$f" ]; then
      # Fusion additive à la pose : seule une ligne du socle absente du projet est une dérive.
      if grep -vxF -f "$target/$f" "$tmp/$f" | grep -v '^#' | grep -q .; then echo "DIFF $f"; drift=1; fi
    elif [ ! -f "$target/$f" ] || ! cmp -s "$tmp/$f" "$target/$f"; then
      echo "DIFF $f"; drift=1
    fi
  done <<EOF
$(files "$tmp")
EOF
  [ "$drift" = 0 ] || exit 1
  exit 0
fi

compose_into "$target"
