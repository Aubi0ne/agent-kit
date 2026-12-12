#!/usr/bin/env bash
# Contexte entreprise (registres internes, proxy, CA) : aucun registre public codé en dur dans ce que
# le kit pose (chaque profil × forge, modèle de home) ni dans sa propre CI GitLab, hors valeur par
# défaut d'une variable surchargeable. Le contrôle prouve aussi qu'il mord. Sans réseau.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0

# Hôtes de registres et d'installeurs publics ; une image CI sans variable (`image: node:24`).
hosts='ghcr\.io|docker\.io|registry-1\.docker|registry\.npmjs\.org|registry\.yarnpkg\.com|pypi\.org|files\.pythonhosted\.org|just\.systems|astral\.sh|playwright\.azureedge\.net|cdn\.playwright\.dev|nodejs\.org/dist|github\.com/[^/]+/[^/]+/releases/download'
# Admis : commentaires, prose, $schema JSON, définition de variable YAML (`NOM: valeur`), défaut shell `${NOM:-…}`.
allowed='^[^:]+:[0-9]+:[[:space:]]*(#|//)|^[^:]+:[0-9]+:[[:space:]]*"\$schema"|^[^:]+:[0-9]+:[[:space:]]*[A-Z][A-Z0-9_]*:[[:space:]]|\$\{[A-Z][A-Z0-9_]*:-'

scan() { # scan <dossier|fichier>… : affiche les lignes fautives
  grep -rnIE "$hosts|^[[:space:]]*image:[[:space:]]*[^\$[:space:]]" --exclude='*.md' --exclude-dir=.git "$@" | grep -vE "$allowed" || true
}

targets=("$repo/.gitlab-ci.yml" "$repo/templates/home")
for stack in "$repo"/templates/stacks/*/; do
  name=$(basename "$stack")
  for forge in github gitlab; do
    "$repo/scripts/compose.sh" --forge "$forge" "$name" "$work/$name-$forge" >/dev/null
    targets+=("$work/$name-$forge")
  done
done
hits=$(scan "${targets[@]}")
if [ -z "$hits" ]; then echo "ok   corporate : aucun registre public en dur (${#targets[@]} cibles)"
else echo "FAIL corporate : registre public en dur hors défaut de variable :"; printf '%s\n' "$hits" | sed "s|$work/||; s|^|     |"; failures=$((failures + 1)); fi

# Le contrôle mord : URL en dur et image sans variable détectées, défauts de variable admis.
mkdir -p "$work/canary"
printf 'ci-setup:\n    pnpm config set registry https://registry.npmjs.org/\n' > "$work/canary/stack.just"
printf 'default:\n  image: node:24-bookworm\n' > "$work/canary/ci.yml"
printf 'variables:\n  CI_IMAGE: "node:24-bookworm"\n  UV_INSTALL_URL: "https://astral.sh/uv/install.sh"\n' > "$work/canary/ok.yml"
printf 'curl -sSf "${JUST_INSTALL_URL:-https://just.systems/install.sh}"\n' > "$work/canary/ok.sh"
found=$(scan "$work/canary" | sed "s|$work/canary/||; s|:.*||" | sort -u | paste -sd ' ' -)
if [ "$found" = "ci.yml stack.just" ]; then echo "ok   corporate : le contrôle mord (URL et image en dur), défauts de variable admis"
else echo "FAIL corporate : contrôle mal calibré (détectés : ${found:-rien} ; attendus : ci.yml stack.just)"; failures=$((failures + 1)); fi

[ "$failures" -eq 0 ] && echo "corporate: tous les cas passent" || { echo "corporate: $failures cas en échec" >&2; exit 1; }
