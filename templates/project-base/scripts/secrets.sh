#!/usr/bin/env bash
# Scan de secrets (STD-040 mécanisé, #111) : gitleaks, sortie toujours redactée (jamais de secret
# en clair dans un log), en deux passes complémentaires.
#   1. Arbre versionnable présent (suivis + non suivis non ignorés par git, copiés dans un
#      temporaire) : attrape un secret avant commit ; un `.env` gitignoré ne fait pas échouer
#      le local alors que la CI, sur clone propre, ne le voit pas.
#   2. Commits de la branche depuis la base (merge-base, jamais l'historique antérieur) :
#      attrape un secret committé puis retiré de l'arbre, qui passerait au vert sinon.
# Les contournements inline du scanner sont désactivés (--ignore-gitleaks-allow, ignore-path
# /dev/null) et `.gitleaks.toml` est protégé par le guard : allonger l'allowlist exige la levée
# humaine comme tout fichier protégé. Les fichiers de plus de 5 Mo sont ignorés par le scanner.
# Binaire : $GITLEAKS_BIN (prioritaire, explicite), sinon un gitleaks du PATH à la version
# épinglée exacte, sinon téléchargement épinglé vérifié par SHA-256 dans le cache XDG (miroir
# interne via $GITLEAKS_DOWNLOAD_URL). Scanner introuvable ou inadapté = panne d'environnement :
# code 69 (ADR 0023), jamais confondu avec un secret détecté (code 1). Hors Linux/macOS
# (Windows inclus), seul le PATH ou $GITLEAKS_BIN convient — pas de téléchargement automatique.
# Config : .gitleaks.toml à la racine du dépôt s'il existe, sinon celui du socle (à côté de ce
# script) — le kit n'a pas de copie propre et ne peut pas diverger du socle.
set -euo pipefail

version=8.30.1
tmp_dl=
tmp_scan=
tmp_list=

fail() { printf 'secrets: %s\n' "$*" >&2; exit 1; }
env_fail() {
  printf 'secrets: %s\n' "$*" >&2
  printf "secrets: panne d'environnement (code 69, ADR 0023) — installe gitleaks %s ou pose GITLEAKS_BIN, puis relance « just secrets ».\n" "$version" >&2
  exit 69
}
cleanup() { [ -z "$tmp_dl" ] || rm -rf "$tmp_dl"; [ -z "$tmp_scan" ] || rm -rf "$tmp_scan"; [ -z "$tmp_list" ] || rm -f "$tmp_list"; }
trap cleanup EXIT
version_of() { "$1" version 2>/dev/null | head -n 1 | tr -d '[:space:]' | sed 's/^v//'; }
pinned_sha() {
  case "$1" in
    gitleaks_${version}_linux_x64.tar.gz) echo 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
    gitleaks_${version}_linux_arm64.tar.gz) echo e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
    gitleaks_${version}_darwin_x64.tar.gz) echo dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
    gitleaks_${version}_darwin_arm64.tar.gz) echo b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
    *) echo ;;
  esac
}

root_git=$(git rev-parse --show-toplevel 2>/dev/null || true)
if [ -n "$root_git" ]; then root=$root_git; else root=$PWD; fi
cd "$root"

bin=
source=
path_bin=
command -v gitleaks >/dev/null 2>&1 && path_bin=$(command -v gitleaks)

if [ -n "${GITLEAKS_BIN:-}" ]; then
  [ -x "$GITLEAKS_BIN" ] || env_fail "GITLEAKS_BIN=$GITLEAKS_BIN est introuvable ou non exécutable."
  bin=$GITLEAKS_BIN
  source="GITLEAKS_BIN"
elif [ -n "$path_bin" ] && [ "$(version_of "$path_bin")" = "$version" ]; then
  bin=$path_bin
  source="PATH (version épinglée)"
else
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    *) env_fail "système non pris en charge pour le téléchargement épinglé ($(uname -s))${path_bin:+ ; gitleaks du PATH en version $(version_of "$path_bin") au lieu de $version épinglée}." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) env_fail "architecture non prise en charge pour le téléchargement épinglé ($(uname -m))." ;;
  esac
  asset="gitleaks_${version}_${os}_${arch}.tar.gz"
  sha=$(pinned_sha "$asset")
  [ -n "$sha" ] || fail "aucun SHA-256 épinglé pour $asset : refus de télécharger un scanner non vérifié."
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/agent-kit/gitleaks/v${version}-${os}-${arch}"
  if [ -x "$cache/gitleaks" ]; then
    bin="$cache/gitleaks"
    source="cache épinglé"
  else
    base=${GITLEAKS_DOWNLOAD_URL:-https://github.com/gitleaks/gitleaks/releases/download}
    mkdir -p "$cache"
    tmp_dl=$(mktemp -d)
    if ! curl --proto '=https' --tlsv1.2 -fsSL --connect-timeout 15 --max-time 60 --retry 2 --retry-delay 2 \
        -o "$tmp_dl/$asset" "$base/v${version}/$asset"; then
      if [ -n "$path_bin" ]; then
        env_fail "gitleaks du PATH en version $(version_of "$path_bin") (épinglée : $version) et téléchargement épinglé impossible (réseau, egress ou miroir GITLEAKS_DOWNLOAD_URL ?)."
      else
        env_fail "téléchargement de gitleaks $version impossible (réseau, egress ou miroir GITLEAKS_DOWNLOAD_URL ?)."
      fi
    fi
    if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$tmp_dl/$asset" | awk '{print $1}');
    elif command -v shasum >/dev/null 2>&1; then actual=$(shasum -a 256 "$tmp_dl/$asset" | awk '{print $1}');
    else env_fail "ni sha256sum ni shasum disponible : impossible de vérifier le SHA-256 épinglé de $asset, téléchargement refusé."; fi
    [ "$actual" = "$sha" ] || fail "SHA-256 inattendu pour $asset ($actual != $sha épinglé) : téléchargement refusé."
    tar -xzf "$tmp_dl/$asset" -C "$tmp_dl" gitleaks
    cp "$tmp_dl/gitleaks" "$cache/gitleaks.tmp.$$" && chmod 0755 "$cache/gitleaks.tmp.$$" && mv "$cache/gitleaks.tmp.$$" "$cache/gitleaks"
    bin="$cache/gitleaks"
    source="téléchargé épinglé"
  fi
fi

printf 'secrets: gitleaks %s (%s), scan de %s\n' "$(version_of "$bin")" "$source" "$root" >&2

config=
if [ -f .gitleaks.toml ]; then config="$root/.gitleaks.toml"
else
  script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
  [ -f "$script_dir/../.gitleaks.toml" ] && config="$script_dir/../.gitleaks.toml"
fi

# Drapeaux communs aux deux passes : contournement inline désactivé, jamais de sortie en clair.
common=(--verbose --redact --ignore-gitleaks-allow --gitleaks-ignore-path /dev/null --no-banner --no-color --max-target-megabytes 5)
[ -z "$config" ] || common+=(--config "$config")

scan_red() {
  printf '%s\n' "secrets: scan rouge — retire le secret du fichier (ne le committe pas) ; s'il est réel, révoque-le puis fais-le tourner (rotation), jamais de copier-coller en retour ; relance ensuite « just secrets »." \
    "secrets: fixture anonymisée seulement : allonge .gitleaks.toml d'une allowlist étroite et commentée sur ce chemin exact — jamais d'exclusion globale ni de dossier entier." >&2
}

# Passe 1 : arbre versionnable présent, copié dans un temporaire (hors dépôt git : dossier courant).
scan_target=.
if [ -n "$root_git" ]; then
  tmp_scan=$(mktemp -d)
  tmp_list=$(mktemp)
  git ls-files -z -co --exclude-standard | while IFS= read -r -d '' f; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    printf '%s\0' "$f"
  done >"$tmp_list" || fail "copie des fichiers versionnables impossible : relance « just secrets » depuis la racine du dépôt."
  if [ -s "$tmp_list" ]; then
    tar --null -T "$tmp_list" -cf - | tar -xf - -C "$tmp_scan" \
      || fail "copie des fichiers versionnables impossible : relance « just secrets » depuis la racine du dépôt."
  fi
  scan_target=$tmp_scan
fi
# Scan lancé depuis la cible : chemins relatifs dans les findings et les allowlists ancrées.
if ! (cd "$scan_target" && "$bin" dir "${common[@]}" .); then scan_red; exit 1; fi

# Passe 2 : commits de la branche depuis la base (même convention que le guard), jamais avant.
base=${AGENT_GUARD_BASE:-main}
ref=
for candidate in "origin/$base" "$base"; do
  if git rev-parse -q --verify "$candidate^{commit}" >/dev/null 2>&1; then ref=$candidate; break; fi
done
if [ -z "$root_git" ] || [ -z "$ref" ] || ! git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  printf 'secrets: passe historique ignorée (base %s ou HEAD introuvable)\n' "$base" >&2
else
  mb=$(git merge-base "$ref" HEAD)
  head_sha=$(git rev-parse HEAD)
  if [ "$mb" != "$head_sha" ]; then
    printf 'secrets: passe historique %s..HEAD (%s commits depuis %s)\n' "${mb:0:8}" "$(git rev-list --count "$mb..HEAD")" "$ref" >&2
    if ! "$bin" git --log-opts="$mb..HEAD" "${common[@]}" .; then
      printf '%s\n' "secrets: passe historique rouge — le secret est dans un commit de la branche, absent de l'arbre présent." \
        "secrets: réécris l'historique local avant push (amend ou rebase), ou révoque-le et fais-le tourner s'il est déjà poussé ; ne laisse jamais ce commit partir." >&2
      exit 1
    fi
  fi
fi
