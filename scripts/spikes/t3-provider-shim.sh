#!/usr/bin/env bash
# Spike #63 — shim expérimental de provider T3, sans dépendance ni réseau.
#
# Usage de test : t3-provider-shim.sh <chemin absolu du provider> [args...]
#
# T3 0.1.13 résout le binaire du provider (config.binaryPath ou PATH au moment de la sonde) puis
# lance ce chemin absolu. Le test injecte donc le vrai provider en premier argument, ce qui permet
# de vérifier que le shim ne consulte jamais PATH ; un shim installé à la place du binaire
# résoudrait le vrai provider en interne (chemin fixe ou T3_PROVIDER_REAL). Il n'enveloppe que si le
# processus tourne dans un worktree de run :
#   - <HOME>/.t3/worktrees/...        (worktrees gérés par T3)
#   - .../.worktrees/...              (core.createWorktree : <parent>/.worktrees/<projet>/<slug>)
# Une session interactive dans le dépôt principal garde le même binaire mais n'est pas enveloppée.
# Si T3 fournit un jour une variable de run explicite, T3CODE_WORKTREE la porte ; 0.1.13 n'en pose
# aucune (mesuré sur /proc/<pid>/environ des providers).
#
# Le wrapper est un exécutable (ex. bwrap) appelé comme : <wrapper> <provider> [args...]. Il doit
# préserver stdin/stdout/stderr et propager le code de sortie. T3_SHIM_LOG archive les lignes de
# commande ; aucun log ne part sur stdout.
set -euo pipefail

if [ "$#" -lt 1 ]; then
  printf 'usage: %s <provider-absolu> [args...]\n' "$0" >&2
  exit 64
fi
provider=$1
shift

case "$provider" in
  /*) ;;
  *)
    printf 't3-provider-shim: chemin absolu requis (T3 lance le binaire résolu) : %s\n' "$provider" >&2
    exit 64
    ;;
esac
if [ ! -x "$provider" ]; then
  printf 't3-provider-shim: provider absent ou non exécutable : %s\n' "$provider" >&2
  exit 127
fi

cwd=$(pwd -P)
home=${HOME:-}
if [ -n "$home" ] && [ -d "$home" ]; then home=$(cd "$home" && pwd -P); fi

run=0
case "$cwd" in
  "$home"/.t3/worktrees/*) run=1 ;;
  */.worktrees/*) run=1 ;;
esac
if [ -n "${T3CODE_WORKTREE:-}" ]; then run=1; fi

wrapper=${T3_SANDBOX_WRAPPER:-}
log=${T3_SHIM_LOG:-}
record() { # record <mode> [args...]
  [ -n "$log" ] || return 0
  mode=$1
  shift
  {
    printf '%s pid=%s mode=%s cwd=%s wrapper=%s argv=' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$$" "$mode" "$cwd" "${wrapper:--}"
    printf '%q ' "$provider" "$@"
    printf '\n'
  } >>"$log"
}

if [ "$run" -eq 1 ] && [ -n "$wrapper" ]; then
  record active "$@"
  exec "$wrapper" "$provider" "$@"
fi
if [ "$run" -eq 1 ]; then
  record active-no-wrapper "$@"
else
  record inactive "$@"
fi
exec "$provider" "$@"
