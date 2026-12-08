#!/usr/bin/env bash
# `just check` du kit passe par le runner silencieux du template. `just verify` est la preuve de la
# Cage (check + guard, sans Docker) ; `just verify-host` ajoute les contrôles d'hôte Docker :
# /verify observe une sortie bornée qui finit par RESULT: PASS au lieu d'un flux de 500 lignes.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   check-runner : %s\n' "$1"; else printf 'FAIL check-runner : %s\n' "$1"; failures=$((failures + 1)); fi; }

# 1. Câblage : check délègue au runner ; `verify` est la preuve de la Cage, `verify-host` porte les
#    contrôles Docker d'hôte. Aucun contrôle n'est sauté par variable d'environnement.
body=$(cd "$repo" && just --show check)
check "just check délègue au runner silencieux" 'grep -q "scripts/check.sh" <<<"$body"'
summary=$(cd "$repo" && just --summary)
check "just verify existe" 'grep -qw verify <<<"$summary"'
check "just verify-host existe" 'grep -qw verify-host <<<"$summary"'
verify=$(cd "$repo" && just --show verify)
host=$(cd "$repo" && just --show verify-host)
check "just verify (Cage) enchaîne check et le guard du template" 'grep -q "just check" <<<"$verify" && grep -q "agent-guard.sh" <<<"$verify"'
check "just verify (Cage) ne lance aucun contrôle Docker" '! grep -qE "check-cage|check-executor" <<<"$verify"'
check "just verify garde le journal complet de check" 'grep -q "CHECK_TEE" <<<"$verify"'
check "just verify-host enchaîne verify, check-cage et check-executor" 'grep -q "just verify" <<<"$host" && grep -q "just check-cage" <<<"$host" && grep -q "just check-executor" <<<"$host"'
check "aucun contrôle n'est sauté par AGENT_KIT_CAGE" '! grep -q "AGENT_KIT_CAGE" "$repo/justfile"'

# 1b. Prérequis absent : `just verify-host` propage le code réservé 69 (EX_UNAVAILABLE), jamais 1 ;
#     un échec réel reste 1. Le corps testé est celui de la vraie recette (`just --show verify-host`).
propagation() {
  local name=$1 cage=$2 executor=$3 expected=$4
  local dir="$work/$name"
  mkdir -p "$dir/templates/project-base/scripts"
  {
    printf '%s\n\n' "$host"
    printf 'verify:\n    @echo "RESULT: PASS"\n\n'
    printf 'check-cage:\n    @echo "prérequis : Docker absent" >&2\n    @exit %s\n\n' "$cage"
    printf 'check-executor:\n    @echo "prérequis : Sandcastle absent" >&2\n    @exit %s\n' "$executor"
  } > "$dir/justfile"
  local status
  if (cd "$dir" && VERIFY_ARTIFACTS_DIR="$dir/artifacts" just verify-host >"$dir/verify.log" 2>&1); then status=0; else status=$?; fi
  check "just verify-host propage $expected ($name)" '[ "$status" = '"$expected"' ] && grep -q "RESULT: FAIL (check-" "$dir/verify.log"'
}
propagation env-cage 69 0 69
propagation env-executor 0 69 69
propagation fail-real 1 1 1

# 2. Comportement du runner sur des recettes factices : silence si vert, complet si rouge, VERBOSE.
cp "$repo/templates/project-base/scripts/check.sh" "$work/check.sh"
chmod +x "$work/check.sh"
printf 'green:\n    @echo bruit-vert\nred:\n    @echo bruit-rouge 1; echo bruit-rouge 2 >&2; exit 1\nenvecho:\n    @echo "tee=${CHECK_TEE:-absent}"\n' > "$work/justfile"
mkdir -p "$work/tmp"
if (cd "$work" && TMPDIR="$work/tmp" ./check.sh green > "$work/green" 2>&1); then green=0; else green=$?; fi
check "runner : recette verte silencieuse et RESULT: PASS" '[ "$green" = 0 ] && ! grep -q bruit-vert "$work/green" && grep -qx "RESULT: PASS" "$work/green"'
check "runner : ligne concise ✓ green" 'grep -q "^✓ green (" "$work/green"'
if (cd "$work" && TMPDIR="$work/tmp" ./check.sh red > "$work/red" 2>&1); then red=0; else red=$?; fi
check "runner : recette rouge affiche tout et RESULT: FAIL" '[ "$red" = 1 ] && grep -q "bruit-rouge 1" "$work/red" && grep -q "bruit-rouge 2" "$work/red" && grep -qx "RESULT: FAIL (red)" "$work/red"'
if (cd "$work" && VERBOSE=1 TMPDIR="$work/tmp" ./check.sh green > "$work/verbose" 2>&1); then verbose=0; else verbose=$?; fi
check "runner : VERBOSE=1 montre la sortie verte" '[ "$verbose" = 0 ] && grep -q bruit-vert "$work/verbose"'
if (cd "$work" && TMPDIR="$work/tmp" CHECK_TEE="$work/tests.log" ./check.sh green > "$work/tee" 2>&1); then tee=0; else tee=$?; fi
check "runner : CHECK_TEE conserve le détail sans le montrer" '[ "$tee" = 0 ] && ! grep -q bruit-vert "$work/tee" && grep -q bruit-vert "$work/tests.log" && grep -qx "RESULT: PASS" "$work/tee"'
if (cd "$work" && TMPDIR="$work/tmp" CHECK_TEE="$work/envecho.log" ./check.sh envecho > /dev/null 2>&1); then :; fi
check "runner : CHECK_TEE ne descend pas dans les recettes" 'grep -q "tee=absent" "$work/envecho.log"'

[ "$failures" -eq 0 ] && echo "check-runner : tous les cas passent" || { echo "check-runner : $failures cas en échec" >&2; exit 1; }
