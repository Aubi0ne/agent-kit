#!/usr/bin/env bash
# Spike #63 — preuve hors réseau du shim de provider T3.
#
# Trois exécutions minimum (shim inactif, shim actif, code de sortie non nul) ; les lignes de
# commande et les codes sont archivés dans $VERIFY_ARTIFACTS_DIR/t3-sandbox-hook.log.
# Le journal de travail est privé au processus et l'artefact est publié par rename atomique :
# deux /verify concurrents sur le même répertoire d'artefacts ne s'entrelacent pas.
# `PATH` est contrôlé (un leurre porte le nom du provider) et `HOME` est un répertoire temporaire :
# le shim ne doit résoudre le provider que par son chemin absolu, comme T3 le fait.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
shim="$root/scripts/spikes/t3-provider-shim.sh"
fake="$root/scripts/spikes/fake-provider.sh"
work=$(cd "$(mktemp -d)" && pwd -P)

export HOME="$work/home"
export PATH="$work/bin:/usr/bin:/bin"
mkdir -p "$HOME" "$work/bin" "$work/workspace/agent-kit" \
  "$HOME/.t3/worktrees/proj/run-1" "$work/workspace/.worktrees/proj/run-2"

artifacts=${VERIFY_ARTIFACTS_DIR:-$work/artifacts}
mkdir -p "$artifacts"
runlog="$work/t3-sandbox-hook.log"   # privé : deux /verify concurrents ne s'entrelacent pas
log="$artifacts/t3-sandbox-hook.log" # artefact publié atomiquement en fin de test
: > "$runlog"

published=0
publish() {
  [ "$published" = 1 ] && return 0
  tmp="$artifacts/.t3-sandbox-hook.$$.log"
  cp "$runlog" "$tmp" || return 1
  mv "$tmp" "$log" || return 1
  published=1
}
trap 'publish || true; rm -rf "$work"' EXIT

failures=0
say() { printf '%s\n' "$*" >>"$runlog"; printf '%s\n' "$*"; }
pass() { say "ok   $*"; }
fail() { say "FAIL $*"; failures=$((failures + 1)); }

contains() { # contains <fichier> <texte> <libellé>
  if grep -Fq -- "$2" "$1"; then pass "$3"; else fail "$3 (motif absent : $2)"; fi
}
not_contains() {
  if grep -Fq -- "$2" "$1"; then fail "$3 (motif interdit présent : $2)"; else pass "$3"; fi
}
equals() { # equals <attendu> <obtenu> <libellé>
  if [ "$1" = "$2" ]; then pass "$3 ($2)"; else fail "$3 (attendu $1, obtenu $2)"; fi
}

# Leurre : si le shim cherche le provider dans PATH, il tombe sur ce script et échoue.
printf '#!/usr/bin/env bash\necho DECOY\nexit 99\n' >"$work/bin/fake-provider.sh"
chmod +x "$work/bin/fake-provider.sh"

# Wrapper de preuve : journalise sa ligne ps, active un marqueur, puis lance le provider en enfant
# pour que stdout/stdin/stderr et le code de sortie traversent sans altération.
wrapper="$work/wrapper.sh"
cat >"$wrapper" <<'WRAPPER'
#!/usr/bin/env bash
set -uo pipefail
{
  printf 'wrapper pid=%s ppid=%s cwd=%s argv=%s\n' "$$" "$PPID" "$(pwd -P)" "$*"
  /bin/ps -o pid=,ppid=,args= -p "$$"
} >>"$T3_SHIM_LOG"
export T3_SANDBOX_ACTIVE=1
"$@" <&0 &
child=$!
wait "$child"
status=$?
exit "$status"
WRAPPER
chmod +x "$wrapper"

request='{"jsonrpc":"2.0","id":7,"method":"probe","params":{"note":"stdin intact"}}'
runs=0

# run_case <libellé> <cwd> <exit attendu> <sandbox attendu> <wrapper attendu: 0|1> [env...]
run_case() {
  label=$1 cwd=$2 want_exit=$3 want_sandbox=$4 want_wrapper=$5
  shift 5
  out="$work/out-$runs" err="$work/err-$runs"
  runs=$((runs + 1))
  say "== cas $runs : $label"
  before=$(wc -l <"$runlog")
  set +e
  (
    cd "$cwd"
    printf '%s\n' "$request" |
      env T3_SPIKE_SENTINEL="sentinel-$runs" \
        T3_SHIM_LOG="$runlog" T3_PROVIDER_LOG="$runlog" T3_PROVIDER_PS_LOG="$runlog" \
        T3_SANDBOX_WRAPPER="$wrapper" "$@" "$shim" "$fake" --flag "arg with space"
  ) >"$out" 2>"$err"
  code=$?
  set -e
  say "cwd=$(cd "$cwd" && pwd -P) exit=$code"
  say "stdout: $(tr '\n' ' ' <"$out")"
  say "stderr: $(tr '\n' ' ' <"$err")"

  equals "$want_exit" "$code" "$label : code de sortie"
  contains "$out" "$request" "$label : stdin préservé"
  contains "$out" "\"sentinel\":\"sentinel-$runs\"" "$label : variable d'environnement préservée"
  contains "$out" "\"sandbox\":\"$want_sandbox\"" "$label : marqueur sandbox=$want_sandbox"
  contains "$err" "fake-provider request=$request" "$label : stderr préservé"
  contains "$err" "fake-provider env=sentinel-$runs" "$label : stderr voit l'environnement"
  contains "$err" "argv=--flag arg with space" "$label : arguments préservés"
  not_contains "$out" "DECOY" "$label : provider résolu par chemin absolu, pas par PATH"

  wrapper_lines=$(tail -n +"$((before + 1))" "$runlog" | grep -c '^wrapper pid=' || true)
  if [ "$want_wrapper" = 1 ]; then
    equals 1 "$wrapper_lines" "$label : wrapper exécuté une fois"
  else
    equals 0 "$wrapper_lines" "$label : wrapper non exécuté (session interactive)"
  fi
}

# 1. Session interactive : même binaire, même wrapper configuré, mais cwd hors worktree de run.
run_case "interactive non enveloppée" "$work/workspace/agent-kit" 0 0 0

# 2. Run T3 : worktree sous $HOME/.t3/worktrees.
run_case "run .t3/worktrees" "$HOME/.t3/worktrees/proj/run-1" 0 1 1

# 3. Run harness : worktree sous workspace/.worktrees (chemin de core.createWorktree, AC-R5).
run_case "run workspace/.worktrees" "$work/workspace/.worktrees/proj/run-2" 0 1 1

# 4. Mauvais code de sortie : le shim ne doit pas le masquer.
run_case "code de sortie 42" "$HOME/.t3/worktrees/proj/run-1" 42 1 1 FAKE_PROVIDER_EXIT=42

# Les deux modes laissent une ligne de commande archivée.
modes=$(grep -o 'mode=[a-z-]*' "$runlog" | sort | uniq -c | tr '\n' ' ')
say "modes observés : $modes"
contains "$runlog" "mode=inactive" "archive : exécution interactive"
contains "$runlog" "mode=active" "archive : exécution de run"
equal_modes=$(printf '%s\n' "$modes" | grep -c 'mode=active' || true)
if [ "$equal_modes" -ge 1 ]; then pass "archive : les deux modes coexistent"; else fail "archive : mode actif absent"; fi

# Preuve ps : le provider est un enfant du wrapper (lui-même issu du shim par exec).
provider_line=$(grep '^fake-provider pid=' "$runlog" | tail -1 || true)
wrapper_ps=$(grep -E '^ *[0-9]+ +[0-9]+ +([^ ]*/)?bash .*wrapper\.sh' "$runlog" | tail -1 || true)
if [ -n "$provider_line" ] && [ -n "$wrapper_ps" ]; then
  provider_ppid=$(printf '%s\n' "$provider_line" | sed -nE 's/.*ppid=([0-9]+).*/\1/p')
  wrapper_pid=$(printf '%s\n' "$wrapper_ps" | awk '{print $1}')
  equals "$wrapper_pid" "$provider_ppid" "ps : provider enfant du wrapper"
else
  fail "ps : lignes wrapper/provider absentes"
fi

# Aucun accès réseau dans les deux scripts du spike.
if grep -Eq '(^|[^[:alnum:]_])(curl|wget|ssh|nc|socat)[[:space:]]' "$shim" "$fake"; then
  fail "scripts sans accès réseau"
else
  pass "scripts sans accès réseau"
fi

bash -n "$shim" && pass "syntaxe shim" || fail "syntaxe shim"
bash -n "$fake" && pass "syntaxe faux provider" || fail "syntaxe faux provider"
[ -x "$shim" ] && pass "shim exécutable" || fail "shim non exécutable"
[ -x "$fake" ] && pass "faux provider exécutable" || fail "faux provider non exécutable"

say "runs=$runs failures=$failures log=$log"
if [ "$failures" -ne 0 ]; then
  say "ÉCHEC : $failures assertion(s)"
  publish || true
  exit 1
fi
say "OK : shim transparent, activation conditionnelle prouvée"
if ! publish; then
  say "FAIL publication du log : $log"
  exit 1
fi
