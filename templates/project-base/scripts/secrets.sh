#!/usr/bin/env bash
# Scan de secrets de l'arbre présent (STD-040 mécanisé, #111) : gitleaks en mode « dir » sur la
# racine du dépôt, sortie toujours redactée (jamais de secret en clair dans un log).
# Le périmètre est l'arbre présent, pas l'historique git : un secret déjà committé puis retiré
# relève de la rotation et de la purge d'historique, hors périmètre de ce garde-fou.
# Binaire : $GITLEAKS_BIN, sinon le PATH, sinon téléchargement de la version épinglée ci-dessous,
# vérifiée par son SHA-256, dans le cache XDG. Aucun téléchargement silencieux ni chemin de
# contournement : sans scanner obtenable, la recette échoue en disant quoi installer.
# Config : .gitleaks.toml à la racine s'il existe (étend les règles par défaut de gitleaks,
# allowlist étroite et commentée pour les fixtures anonymisées), sinon les règles par défaut.
set -euo pipefail

version=8.30.1

fail() { printf 'secrets: %s\n' "$*" >&2; exit 1; }

root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$root"

bin=${GITLEAKS_BIN:-}
if [ -n "$bin" ]; then
  [ -x "$bin" ] || fail "GITLEAKS_BIN=$bin est introuvable ou non exécutable : installe gitleaks $version ou corrige la variable, puis relance « just secrets »."
  source="GITLEAKS_BIN"
elif command -v gitleaks >/dev/null 2>&1; then
  bin=$(command -v gitleaks)
  source="PATH"
else
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    *) fail "système non pris en charge pour le téléchargement épinglé ($(uname -s)) : installe gitleaks $version (https://github.com/gitleaks/gitleaks/releases/tag/v$version) ou pose GITLEAKS_BIN, puis relance « just secrets »." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) fail "architecture non prise en charge pour le téléchargement épinglé ($(uname -m)) : installe gitleaks $version ou pose GITLEAKS_BIN, puis relance « just secrets »." ;;
  esac
  asset="gitleaks_${version}_${os}_${arch}.tar.gz"
  case "$asset" in
    gitleaks_${version}_linux_x64.tar.gz) sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
    gitleaks_${version}_linux_arm64.tar.gz) sha=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
    gitleaks_${version}_darwin_x64.tar.gz) sha=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
    gitleaks_${version}_darwin_arm64.tar.gz) sha=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
    *) fail "aucun SHA-256 épinglé pour $asset : refus de télécharger un scanner non vérifié." ;;
  esac
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/agent-kit/gitleaks/v${version}-${os}-${arch}"
  bin="$cache/gitleaks"
  if [ ! -x "$bin" ]; then
    mkdir -p "$cache"
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    curl --proto '=https' --tlsv1.2 -fsSL -o "$tmp/$asset" \
      "https://github.com/gitleaks/gitleaks/releases/download/v${version}/$asset" \
      || fail "téléchargement de gitleaks $version impossible (réseau ?) : installe gitleaks ou pose GITLEAKS_BIN, puis relance « just secrets »."
    if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$tmp/$asset" | awk '{print $1}');
    elif command -v shasum >/dev/null 2>&1; then actual=$(shasum -a 256 "$tmp/$asset" | awk '{print $1}');
    else fail "ni sha256sum ni shasum disponible : impossible de vérifier le SHA-256 épinglé de $asset, téléchargement refusé. Installe gitleaks ou pose GITLEAKS_BIN."; fi
    [ "$actual" = "$sha" ] || fail "SHA-256 inattendu pour $asset ($actual != $sha épinglé) : téléchargement refusé."
    tar -xzf "$tmp/$asset" -C "$tmp" gitleaks
    cp "$tmp/gitleaks" "$bin.tmp.$$" && chmod 0755 "$bin.tmp.$$" && mv "$bin.tmp.$$" "$bin"
  fi
  source="téléchargé épinglé v$version"
fi

printf 'secrets: gitleaks %s (%s), scan de %s\n' "$("$bin" version 2>/dev/null || echo 'version inconnue')" "$source" "$root" >&2

args=(dir --verbose --redact --no-banner --no-color --max-target-megabytes 5)
[ -f .gitleaks.toml ] && args+=(--config .gitleaks.toml)

if ! "$bin" "${args[@]}" .; then
  printf '%s\n' "secrets: scan rouge — retire le secret du fichier (ne le committe pas) ; s'il est réel, révoque-le puis fais-le tourner (rotation), jamais de copier-coller en retour ; relance ensuite « just secrets »." \
    "secrets: fixture anonymisée seulement : allonge .gitleaks.toml d'une allowlist étroite et commentée sur ce chemin exact — jamais d'exclusion globale ni de dossier entier." >&2
  exit 1
fi
