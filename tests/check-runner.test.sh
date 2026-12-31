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

# 4. Scheduler borné : parité séquentiel/parallèle, isolation, concurrence bornée par fixture.
sched="$work/sched"
mkdir -p "$sched/tmp" "$sched/scripts" "$sched/state/started" "$sched/state/release"
cp "$repo/templates/project-base/scripts/check.sh" "$sched/check.sh"
chmod +x "$sched/check.sh"
cat > "$sched/scripts/changed-files.sh" <<'SH'
#!/usr/bin/env bash
case "${1:-}" in
  --base) printf '%s\n' base1234567890 ;;
  *) printf 'src/a.js\nsrc/b.js\n' ;;
esac
SH
chmod +x "$sched/scripts/changed-files.sh"
cat > "$sched/state/job.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
name=$1
cd "$(dirname "$0")"
touch "started/$name"
{
  flock 9
  n=$(cat active 2>/dev/null || echo 0)
  n=$((n + 1))
  printf '%s\n' "$n" > active
  m=$(cat max 2>/dev/null || echo 0)
  if [ "$n" -gt "$m" ]; then printf '%s\n' "$n" > max; fi
} 9>lock
while [ ! -e "release/$name" ]; do sleep 0.02; done
{
  flock 9
  n=$(cat active)
  n=$((n - 1))
  printf '%s\n' "$n" > active
} 9>lock
echo "job:$name"
SH
chmod +x "$sched/state/job.sh"
cat > "$sched/justfile" <<'JUST'
foo:
    @echo "out:foo"; echo "err:foo" >&2; printf 'env=%s queue=%s tee=%s\n' "${PARITY_VAR:-absent}" "${CHECK_QUEUE:-unset}" "${CHECK_TEE:-absent}"
bar:
    @echo "out:bar"; echo "err:bar" >&2
slowfirst:
    @sleep 0.3; echo "out:slowfirst"; echo "err:slowfirst" >&2
fastsecond:
    @echo "out:fastsecond"; echo "err:fastsecond" >&2
changed:
    @echo "base=${CHANGED_BASE:-unset}"; printf 'files=%s\n' "$(printf '%s' "${CHANGED_FILES:-}" | tr '\n' ',')"
tmpa:
    @echo "tmpdir=${TMPDIR:-unset}"
tmpb:
    @echo "tmpdir=${TMPDIR:-unset}"
fail1:
    @echo "out:fail1"; echo "err:fail1" >&2; touch fail1-seen; i=0; while [ ! -e fail2-seen ] && [ "$i" -lt 50 ]; do i=$((i + 1)); sleep 0.02; done; exit 1
fail2:
    @echo "out:fail2"; echo "err:fail2" >&2; touch fail2-seen; exit 2
afterfail:
    @i=0; while [ ! -e fail1-seen ] && [ "$i" -lt 100 ]; do i=$((i + 1)); sleep 0.02; done; touch afterfail-done; echo "out:afterfail-done"
r1:
    @bash state/job.sh r1
r2:
    @bash state/job.sh r2
r3:
    @bash state/job.sh r3
r4:
    @bash state/job.sh r4
r5:
    @bash state/job.sh r5
r6:
    @bash state/job.sh r6
JUST
norm_timing() { sed -E 's/\([0-9]+s\)/(Ns)/' "$1"; }
run_mode() { # <dir> <jobs> <out> <tee> [args…]
  local dir=$1 jobs=$2 out=$3 tee=$4 rc=0
  shift 4
  (cd "$dir" && env CHECK_QUEUE=0 CHECK_JOBS="$jobs" TMPDIR="$dir/tmp" CHECK_TEE="$tee" PARITY_VAR=hello ./check.sh "$@") >"$out" 2>&1 || rc=$?
  printf '%s\n' "$rc" > "$out.rc"
}
reset_sched() {
  rm -rf "$sched/tmp"
  mkdir -p "$sched/tmp"
  rm -f "$sched/fail1-seen" "$sched/fail2-seen" "$sched/afterfail-done"
}

# 4a. Parité succès : ordre des arguments, ?absente, CHECK_TEE, variables.
reset_sched
run_mode "$sched" 1 "$sched/seq-ok.out" "$sched/seq-ok.tee" foo ?absente bar
run_mode "$sched" 4 "$sched/par-ok.out" "$sched/par-ok.tee" foo ?absente bar
check "scheduler : parité succès, ?absente, CHECK_TEE et variables" \
  '[ "$(cat "$sched/seq-ok.out.rc")" = 0 ] && [ "$(cat "$sched/par-ok.out.rc")" = 0 ] && diff -u <(norm_timing "$sched/seq-ok.out") <(norm_timing "$sched/par-ok.out") >/dev/null && cmp -s "$sched/seq-ok.tee" "$sched/par-ok.tee" && grep -q "env=hello queue=0 tee=absent" "$sched/par-ok.tee"'
# 4b. Logs restitués dans l'ordre des arguments même si le second finit avant le premier.
reset_sched
run_mode "$sched" 1 "$sched/seq-order.out" "$sched/seq-order.tee" slowfirst fastsecond
run_mode "$sched" 4 "$sched/par-order.out" "$sched/par-order.tee" slowfirst fastsecond
check "scheduler : journaux et ✓ restitués dans l'ordre des arguments" \
  'diff -u <(norm_timing "$sched/seq-order.out") <(norm_timing "$sched/par-order.out") >/dev/null && cmp -s "$sched/seq-order.tee" "$sched/par-order.tee" && [ "$(grep -n "out:slowfirst" "$sched/par-order.tee" | cut -d: -f1)" -lt "$(grep -n "out:fastsecond" "$sched/par-order.tee" | cut -d: -f1)" ]'
# 4c. --changed : CHANGED_BASE et CHANGED_FILES identiques en séquentiel et parallèle.
reset_sched
run_mode "$sched" 1 "$sched/seq-changed.out" "$sched/seq-changed.tee" --changed changed foo
run_mode "$sched" 4 "$sched/par-changed.out" "$sched/par-changed.tee" --changed changed foo
check "scheduler : parité --changed (CHANGED_BASE, CHANGED_FILES)" \
  '[ "$(cat "$sched/seq-changed.out.rc")" = 0 ] && [ "$(cat "$sched/par-changed.out.rc")" = 0 ] && diff -u <(norm_timing "$sched/seq-changed.out") <(norm_timing "$sched/par-changed.out") >/dev/null && cmp -s "$sched/seq-changed.tee" "$sched/par-changed.tee" && grep -q "base=base1234567890" "$sched/par-changed.tee" && grep -q "files=src/a.js,src/b.js$" "$sched/par-changed.tee"'
# 4d. Échec : premier échec dans l'ordre demandé, sortie/code/CHECK_TEE identiques.
reset_sched
run_mode "$sched" 1 "$sched/seq-fail.out" "$sched/seq-fail.tee" foo fail1 fail2
reset_sched
run_mode "$sched" 4 "$sched/par-fail.out" "$sched/par-fail.tee" foo fail1 fail2
check "scheduler : parité échec (premier dans l'ordre, code 1, CHECK_TEE)" \
  '[ "$(cat "$sched/seq-fail.out.rc")" = 1 ] && [ "$(cat "$sched/par-fail.out.rc")" = 1 ] && diff -u <(norm_timing "$sched/seq-fail.out") <(norm_timing "$sched/par-fail.out") >/dev/null && cmp -s "$sched/seq-fail.tee" "$sched/par-fail.tee" && grep -qx "RESULT: FAIL (fail1)" "$sched/par-fail.out"'
# 4e. Un échec laisse les autres travaux finir avant de restituer le verdict.
reset_sched
run_mode "$sched" 4 "$sched/par-after.out" "$sched/par-after.tee" fail1 afterfail fail2
check "scheduler : un échec laisse les autres travaux finir" \
  '[ "$(cat "$sched/par-after.out.rc")" = 1 ] && grep -qx "RESULT: FAIL (fail1)" "$sched/par-after.out" && [ -e "$sched/afterfail-done" ]'
# 4f. Chaque travail a un répertoire temporaire isolé, nettoyé en fin de contrôle.
reset_sched
run_mode "$sched" 4 "$sched/par-iso.out" "$sched/par-iso.tee" tmpa tmpb
ta=$(sed -n 's/^tmpdir=//p' "$sched/par-iso.tee" | sed -n 1p)
tb=$(sed -n 's/^tmpdir=//p' "$sched/par-iso.tee" | sed -n 2p)
check "scheduler : répertoire temporaire isolé par travail et nettoyé" \
  '[ -n "$ta" ] && [ -n "$tb" ] && [ "$ta" != "$tb" ] && [ -z "$(ls -A "$sched/tmp")" ]'

reset_bound() {
  rm -rf "$sched/tmp" "$sched/state/started" "$sched/state/release"
  mkdir -p "$sched/tmp" "$sched/state/started" "$sched/state/release"
  rm -f "$sched/state/active" "$sched/state/max" "$sched/state/lock"
}
started_count() { find "$sched/state/started" -mindepth 1 -maxdepth 1 -type f | wc -l; }
wait_started() { # <n> : attend que n travaux aient démarré (timeout large, sans hypothèse de durée)
  local i=0 n
  while [ "$i" -lt 200 ]; do
    n=$(started_count)
    [ "$n" -ge "$1" ] && return 0
    i=$((i + 1)); sleep 0.05
  done
  return 1
}
wait_marker() { # <fichier>
  local i=0
  while [ "$i" -lt 200 ]; do
    [ -e "$1" ] && return 0
    i=$((i + 1)); sleep 0.05
  done
  return 1
}
# 4g. CHECK_JOBS=4 : quatre travaux simultanés au plus, les suivants attendent un créneau.
reset_bound
(cd "$sched" && env CHECK_QUEUE=0 CHECK_JOBS=4 TMPDIR="$sched/tmp" ./check.sh r1 r2 r3 r4 r5 r6 >"$sched/bound.out" 2>&1) &
bound_pid=$!
parallel_ok=0; bound_rc=0
if wait_started 4; then
  initial=$(started_count)
  if [ "$initial" = 4 ] && [ ! -e "$sched/state/started/r5" ] && [ ! -e "$sched/state/started/r6" ]; then
    parallel_ok=1
    : > "$sched/state/release/r1"
    wait_marker "$sched/state/started/r5" || parallel_ok=0
    [ ! -e "$sched/state/started/r6" ] || parallel_ok=0
    : > "$sched/state/release/r2"
    wait_marker "$sched/state/started/r6" || parallel_ok=0
  fi
fi
for n in r1 r2 r3 r4 r5 r6; do : > "$sched/state/release/$n"; done
wait "$bound_pid" || bound_rc=$?
check "scheduler : CHECK_JOBS=4 borne la concurrence et parallélise (fixture sans temps)" \
  '[ "$parallel_ok" = 1 ] && [ "$bound_rc" = 0 ] && [ "$(cat "$sched/state/max")" = 4 ] && grep -qx "RESULT: PASS" "$sched/bound.out"'
# 4h. CHECK_JOBS=1 : mode séquentiel de secours, un seul travail à la fois.
reset_bound
(cd "$sched" && env CHECK_QUEUE=0 CHECK_JOBS=1 TMPDIR="$sched/tmp" ./check.sh r1 r2 >"$sched/seq-bound.out" 2>&1) &
seq_pid=$!
seq_ok=0; seq_rc=0
if wait_marker "$sched/state/started/r1"; then
  if [ ! -e "$sched/state/started/r2" ]; then
    seq_ok=1
    : > "$sched/state/release/r1"
    wait_marker "$sched/state/started/r2" || seq_ok=0
  fi
fi
for n in r1 r2; do : > "$sched/state/release/$n"; done
wait "$seq_pid" || seq_rc=$?
check "scheduler : CHECK_JOBS=1 reste séquentiel (un travail à la fois)" \
  '[ "$seq_ok" = 1 ] && [ "$seq_rc" = 0 ] && [ "$(cat "$sched/state/max")" = 1 ] && grep -qx "RESULT: PASS" "$sched/seq-bound.out"'

# 5. `just check-templates` : cinq suites en parallèle borné, isolées, sortie agrégée inchangée.
tpl="$work/tpl"
mkdir -p "$tpl/templates/project-base/scripts" "$tpl/templates/project-base/.githooks" \
  "$tpl/templates/stacks/ts/canaries" "$tpl/scripts" "$tpl/.agents/skills/prune-context" "$tpl/tests"
for f in templates/project-base/scripts/agent-guard.sh templates/project-base/scripts/other.sh \
  templates/project-base/.githooks/pre-commit templates/stacks/ts/canaries/_setup.sh \
  scripts/compose.sh scripts/link-skills.sh scripts/link-global-rules.sh .agents/skills/prune-context/usage.sh; do
  printf '#!/usr/bin/env bash\nexit 0\n' > "$tpl/$f"
  chmod +x "$tpl/$f"
done
for f in scripts/check-home.mjs scripts/check-models-snapshot.mjs scripts/check-skills.mjs \
  scripts/check-contract.mjs scripts/project-status.mjs scripts/render-models.mjs scripts/pr-link.mjs \
  scripts/whats-new.mjs scripts/prune-worktrees.mjs \
  templates/project-base/scripts/other.mjs; do
  printf 'export {};\n' > "$tpl/$f"
  chmod +x "$tpl/$f"
done
for name in agent-guard template delivery profiles corporate; do
  cat > "$tpl/tests/$name.test.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
name=$(basename "$0" .test.sh)
state=${TPL_STATE:?}
if [ "${TPL_WAIT:-0}" = 1 ]; then
  : > "$state/started/$name"
  while [ ! -e "$state/release/$name" ]; do sleep 0.02; done
  printf 'tmpdir=%s cwd=%s\n' "${TMPDIR:-unset}" "$PWD"
fi
echo "out:$name"
SH
done
tpl_body=$(cd "$repo" && just --show check-templates | sed -n '/^check-templates:/,$p' | sed '1d; s/^    //')
reset_tpl() {
  rm -rf "$tpl/outbase" "$tpl/state"
  mkdir -p "$tpl/outbase" "$tpl/state/started" "$tpl/state/release"
}
tpl_count() { find "$tpl/state/started" -mindepth 1 -maxdepth 1 -type f | wc -l; }
tpl_wait_count() {
  local i=0 n
  while [ "$i" -lt 200 ]; do
    n=$(tpl_count)
    [ "$n" -ge "$1" ] && return 0
    i=$((i + 1)); sleep 0.05
  done
  return 1
}
reset_tpl
(cd "$tpl" && env TPL_STATE="$tpl/state" TPL_WAIT=1 TMPDIR="$tpl/outbase" CHECK_JOBS=4 bash -c "$tpl_body") >"$tpl/par.out" 2>&1 &
tpl_pid=$!
tpl_parallel=0; tpl_rc=0
if tpl_wait_count 4; then
  if [ "$(tpl_count)" = 4 ] && [ ! -e "$tpl/state/started/corporate" ]; then
    tpl_parallel=1
    : > "$tpl/state/release/agent-guard"
    tpl_wait_count 5 || tpl_parallel=0
  fi
fi
for name in agent-guard template delivery profiles corporate; do : > "$tpl/state/release/$name"; done
wait "$tpl_pid" || tpl_rc=$?
tpl_order=$(grep '^out:' "$tpl/par.out" | paste -sd ' ' -)
tpl_tmpdirs=$(grep -o 'tmpdir=[^ ]*' "$tpl/par.out" | sort -u | wc -l)
tpl_cwds=$(grep -o 'cwd=.*' "$tpl/par.out" | sort -u | wc -l)
check "check-templates : cinq suites en parallèle borné, isolées, ordre agrégé inchangé" \
  '[ "$tpl_parallel" = 1 ] && [ "$tpl_rc" = 0 ] && [ "$tpl_order" = "out:agent-guard out:template out:delivery out:profiles out:corporate" ] && [ "$tpl_tmpdirs" = 5 ] && [ "$tpl_cwds" = 5 ] && [ -z "$(ls -A "$tpl/outbase")" ]'
reset_tpl
tpl_seq_rc=0
(cd "$tpl" && env CHECK_JOBS=1 TPL_STATE="$tpl/state" TPL_WAIT=0 TMPDIR="$tpl/outbase" bash -c "$tpl_body") >"$tpl/seq.out" 2>&1 || tpl_seq_rc=$?
reset_tpl
tpl_def_rc=0
(cd "$tpl" && env -u CHECK_JOBS TPL_STATE="$tpl/state" TPL_WAIT=0 TMPDIR="$tpl/outbase" bash -c "$tpl_body") >"$tpl/def.out" 2>&1 || tpl_def_rc=$?
check "check-templates : sortie agrégée inchangée entre CHECK_JOBS=1 et défaut 4" \
  '[ "$tpl_seq_rc" = 0 ] && [ "$tpl_def_rc" = 0 ] && cmp -s "$tpl/seq.out" "$tpl/def.out" && [ "$(grep -c "^out:" "$tpl/def.out")" = 5 ]'

[ "$failures" -eq 0 ] && echo "check-runner : tous les cas passent" || { echo "check-runner : $failures cas en échec" >&2; exit 1; }
