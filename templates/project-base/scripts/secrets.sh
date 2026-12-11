#!/usr/bin/env bash
# Scan de secrets (STD-040 mécanisé, #111) : gitleaks en mode « dir », sortie toujours redactée
# (jamais de secret en clair dans un log). Le périmètre est ce qui peut être committé — fichiers
# suivis et non suivis non ignorés par git, copiés dans un temporaire — donc un `.env` local
# gitignoré ne fait pas échouer « just check » en local alors que la CI, sur clone propre, ne le
# voit pas. L'historique git n'est pas scanné : un secret committé puis retiré relève de la
# rotation et de la purge d'historique, hors périmètre de ce garde-fou. Les fichiers de plus de
# 5 Mo sont ignorés par le scanner (--max-target-megabytes 5).
# Binaire : $GITLEAKS_BIN, sinon le PATH, sinon téléchargement de la version épinglée ci-dessous,
# vérifiée par son SHA-256, dans le cache XDG ; $GITLEAKS_DOWNLOAD_URL préfixe un miroir interne
# (défaut : les releases GitHub). Aucun contournement silencieux : sans scanner obtenable, la
# recette échoue en disant quoi installer.
# Config : .gitleaks.toml à la racine du dépôt scanné s'il existe, sinon celui du socle (à côté
# de ce script) — le kit n'a pas de copie propre et ne peut pas diverger du socle. La config
# étend les règles par défaut de gitleaks avec une allowlist étroite et commentée pour les
# fixtures anonymisées.
set -euo pipefail

version=8.30.1
tmp_dl=
tmp_scan=

fail() { printf 'secrets: %s\n' "$*" >&2; exit 1; }
cleanup() { [ -z "$tmp_dl" ] || rm -rf "$tmp_dl"; [ -z "$tmp_scan" ] || rm -rf "$tmp_scan"; }
trap cleanup EXIT

root_git=$(git rev-parse --show-toplevel 2>/dev/null || true)
if [ -n "$root_git" ]; then root=$root_git; else root=$PWD; fi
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
  base=${GITLEAKS_DOWNLOAD_URL:-https://github.com/gitleaks/gitleaks/releases/download}
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/agent-kit/gitleaks/v${version}-${os}-${arch}"
  bin="$cache/gitleaks"
  if [ ! -x "$bin" ]; then
    mkdir -p "$cache"
    tmp_dl=$(mktemp -d)
    curl --proto '=https' --tlsv1.2 -fsSL -o "$tmp_dl/$asset" \
      "$base/v${version}/$asset" \
      || fail "téléchargement de gitleaks $version impossible (réseau, egress ou miroir GITLEAKS_DOWNLOAD_URL ?) : préinstalle gitleaks dans l'image ou pose GITLEAKS_BIN, puis relance « just secrets »."
    if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$tmp_dl/$asset" | awk '{print $1}');
    elif command -v shasum >/dev/null 2>&1; then actual=$(shasum -a 256 "$tmp_dl/$asset" | awk '{print $1}');
    else fail "ni sha256sum ni shasum disponible : impossible de vérifier le SHA-256 épinglé de $asset, téléchargement refusé. Installe gitleaks ou pose GITLEAKS_BIN."; fi
    [ "$actual" = "$sha" ] || fail "SHA-256 inattendu pour $asset ($actual != $sha épinglé) : téléchargement refusé."
    tar -xzf "$tmp_dl/$asset" -C "$tmp_dl" gitleaks
    cp "$tmp_dl/gitleaks" "$bin.tmp.$$" && chmod 0755 "$bin.tmp.$$" && mv "$bin.tmp.$$" "$bin"
  fi
  source="téléchargé épinglé v$version"
fi

printf 'secrets: gitleaks %s (%s), scan de %s\n' "$("$bin" version 2>/dev/null || echo 'version inconnue')" "$source" "$root" >&2

config=
if [ -f .gitleaks.toml ]; then config="$root/.gitleaks.toml"
else
  script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
  [ -f "$script_dir/../.gitleaks.toml" ] && config="$script_dir/../.gitleaks.toml"
fi

# Dans un dépôt git : ne scanner que les fichiers versionnables (suivis + non suivis non
# ignorés), copiés avec leurs chemins relatifs dans un temporaire. Hors dépôt : le dossier courant.
scan_target=.
if [ -n "$root_git" ]; then
  tmp_scan=$(mktemp -d)
  git ls-files -z -co --exclude-standard | while IFS= read -r -d '' f; do
    [ -f "$f" ] || continue
    mkdir -p "$tmp_scan/$(dirname -- "$f")" || exit 1
    cp -- "$f" "$tmp_scan/$f" || exit 1
  done || fail "copie des fichiers versionnables impossible : relance « just secrets » depuis la racine du dépôt."
  scan_target=$tmp_scan
fi

args=(dir --verbose --redact --no-banner --no-color --max-target-megabytes 5)
[ -z "$config" ] || args+=(--config "$config")

# Scan lancé depuis la cible (chemins relatifs dans les findings et les allowlists ancrées).
if ! (cd "$scan_target" && "$bin" "${args[@]}" .); then
  printf '%s\n' "secrets: scan rouge — retire le secret du fichier (ne le committe pas) ; s'il est réel, révoque-le puis fais-le tourner (rotation), jamais de copier-coller en retour ; relance ensuite « just secrets »." \
    "secrets: fixture anonymisée seulement : allonge .gitleaks.toml d'une allowlist étroite et commentée sur ce chemin exact — jamais d'exclusion globale ni de dossier entier." >&2
  exit 1
fi
