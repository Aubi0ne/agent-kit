#!/usr/bin/env bash
# `just check` du kit passe par le runner silencieux du template. `just verify` est la preuve de la
# Cage (check + guard, sans Docker) ; `just verify-host` ajoute les contrôles d'hôte Docker :
# /verify observe une sortie bornée qui finit par RESULT: PASS au lieu d'un flux de 500 lignes.
set -euo pipefail
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE
export CHECK_QUEUE=0 # recettes factices hors de la file d'attente ; la section 3 la réactive sur son propre verrou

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

# 1c. `just verify` dans une Cage : AGENT_GUARD_BASE est le SHA figé du clone (absent du dépôt
#     jetable du guard) et VERIFY_ARTIFACTS_DIR est récolté par l'Exécuteur, qui refuse liens
#     symboliques et quota. Le guard du template doit passer et le scratch rester hors preuves.
verify_repo="$work/verify-repo"
mkdir -p "$verify_repo"
cp -a "$repo/templates" "$verify_repo/templates"
(cd "$repo" && just --show verify) > "$verify_repo/justfile"
verify_shim="$work/verify-shim"
mkdir -p "$verify_shim"
real_just=$(command -v just)
printf '#!/usr/bin/env bash\nif [ "${1:-}" = check ]; then echo "✓ check"; echo "RESULT: PASS" >&2; exit 0; fi\nexec %s "$@"\n' "$(printf '%q' "$real_just")" > "$verify_shim/just"
chmod +x "$verify_shim/just"
artifacts="$work/verify-artifacts"
if (cd "$verify_repo" && env -u ALLOW_GUARD_CHANGES PATH="$verify_shim:$PATH" AGENT_GUARD_BASE=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef VERIFY_ARTIFACTS_DIR="$artifacts" "$real_just" verify >"$work/verify-cage.out" 2>&1); then verify_cage=0; else verify_cage=$?; fi
check "just verify passe dans l'environnement d'une Cage (AGENT_GUARD_BASE figé)" '[ "$verify_cage" = 0 ] && grep -qx "RESULT: PASS" "$work/verify-cage.out"'
check "just verify ne laisse ni scratch ni lien symbolique dans les preuves" '[ ! -e "$artifacts/scratch" ] && [ -z "$(find "$artifacts" -type l -print -quit)" ] && [ -s "$artifacts/scratch-guard-1.log" ] && [ -s "$artifacts/scratch-guard-2.log" ]'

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

# 3. File d'attente : un seul contrôle à la fois, sans bloquer l'imbriqué, la CI ni --changed.
if command -v flock >/dev/null; then
  lock="$work/queue.lock"
  cat >>"$work/justfile" <<'JUST'
hold:
    @echo start >>order; touch held; while [ ! -e release ]; do sleep 0.05; done; echo end >>order
second:
    @echo second >>order
nested:
    @./check.sh green
daemon:
    @sleep 30 >/dev/null 2>&1 & echo $! >daemon.pid
JUST
  queued() { (cd "$work" && env -u CI -u CHANGED_BASE TMPDIR="$work/tmp" CHECK_QUEUE_LOCK="$lock" CHECK_QUEUE=1 "$@"); }
  queued ./check.sh hold >"$work/hold" 2>&1 & holder=$!
  for _ in $(seq 200); do [ -e "$work/held" ] && break; sleep 0.05; done
  queued ./check.sh second >"$work/second" 2>&1 & waiter=$!
  for _ in $(seq 200); do grep -q attente "$work/second" 2>/dev/null && break; sleep 0.05; done
  check "file : un second contrôle annonce qu'il attend" 'grep -q "attente (max 600 s)" "$work/second" && ! grep -q second "$work/order"'
  if queued env CHECK_QUEUE_WAIT_S=0 ./check.sh green >"$work/late" 2>&1; then late=0; else late=$?; fi
  check "file : délai dépassé, le contrôle passe avec un avertissement" '[ "$late" = 0 ] && grep -q "lancement sans attendre" "$work/late" && grep -qx "RESULT: PASS" "$work/late"'
  if queued env -u CHECK_QUEUE CI=true ./check.sh green >"$work/ci" 2>&1; then ci=0; else ci=$?; fi
  check "file : la CI n'attend pas" '[ "$ci" = 0 ] && ! grep -q attente "$work/ci"'
  touch "$work/release"
  wait "$holder" "$waiter" || true
  check "file : les contrôles passent l'un après l'autre" '[ "$(tr "\n" " " <"$work/order")" = "start end second " ] && grep -qx "RESULT: PASS" "$work/second"'
  if queued env CHECK_QUEUE_WAIT_S=5 ./check.sh nested >"$work/nested" 2>&1; then nested=0; else nested=$?; fi
  check "file : un contrôle imbriqué ne s'attend pas lui-même" '[ "$nested" = 0 ] && ! grep -q attente "$work/nested"'
  queued ./check.sh daemon >/dev/null 2>&1 || true
  check "file : un démon laissé par une recette ne garde pas le verrou" 'flock -n "$lock" true'
  kill "$(cat "$work/daemon.pid")" 2>/dev/null || true
fi

[ "$failures" -eq 0 ] && echo "check-runner : tous les cas passent" || { echo "check-runner : $failures cas en échec" >&2; exit 1; }
