#!/usr/bin/env bash
# Spike #63 — faux provider minimal, sans dépendance ni réseau.
# Lit une requête JSON sur stdin, écrit une réponse JSON sur stdout, diagnostics sur stderr,
# et sort avec FAKE_PROVIDER_EXIT (défaut 0). Sert à prouver que le shim ne touche ni stdio,
# ni l'environnement, ni le code de sortie.
set -euo pipefail

request=$(cat)
sentinel=${T3_SPIKE_SENTINEL:-missing}
sandbox=${T3_SANDBOX_ACTIVE:-0}

printf 'fake-provider request=%s\n' "$request" >&2
printf 'fake-provider env=%s\n' "$sentinel" >&2
printf 'fake-provider argv=%s\n' "$*" >&2
printf '{"ok":true,"provider":"fake","echo":%s,"sentinel":"%s","sandbox":"%s"}\n' \
  "$request" "$sentinel" "$sandbox"

if [ -n "${T3_PROVIDER_LOG:-}" ]; then
  {
    printf 'fake-provider pid=%s ppid=%s cwd=%s argv=%s\n' "$$" "$PPID" "$(pwd -P)" "$*"
    if [ -n "${T3_PROVIDER_PS_LOG:-}" ]; then
      /bin/ps -o pid=,ppid=,args= -p "$$"
    fi
  } >>"$T3_PROVIDER_LOG"
fi

exit "${FAKE_PROVIDER_EXIT:-0}"
