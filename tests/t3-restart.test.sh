#!/usr/bin/env bash
# Preuve de `just t3-restart` du Home (#237) : faux systemctl et faux journal (succès, dernier
# enregistrement fait foi, serveur muet jusqu'à l'échéance, enregistrement non conforme refusé).
# PATH minimal d'un timer systemd : `node`, `t3` et `systemctl` sont des faux dans ~/.local/bin,
# jamais le vrai service qui exécute le run.
set -euo pipefail
# Les variables du guard et de l'hôte ne doivent pas influencer ce dépôt jetable.
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES CHANGED_FILES T3CODE_HOME T3CODE_WORKFLOWS T3CODE_SERVICE \
  T3_RESTART_ATTEMPTS T3_RESTART_INTERVAL_MS FAKE_SYSTEMCTL_MODE FAKE_SYSTEMCTL_CALLS FAKE_T3_LOG \
  FAKE_T3_REGISTERED FAKE_T3_STALE_REGISTERED FAKE_T3_RUNS FAKE_T3_QUESTIONS || true

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   %s\n' "$1"; }
ko() { printf 'FAIL %s\n' "$1"; sed 's/^/     /' "$work/out" 2>/dev/null || true; failures=$((failures + 1)); }
expect() { # expect <code> <libellé> <commande…> : code de sortie exact (0, 1…)
  want=$1 label=$2; shift 2
  if "$@" >"$work/out" 2>&1; then got=0; else got=$?; fi
  if [ "$got" = "$want" ]; then ok "$label"; else ko "$label (attendu $want, obtenu $got)"; fi
}
contains() { grep -qF -- "$1" "$work/out" && ok "$2" || ko "$2"; }
not_contains() { grep -qF -- "$1" "$work/out" && ko "$2" || ok "$2"; }

# ── Home jetable : justfile du template, faux HOME et kit réel ──────────────────────────────────
home="$work/home"
cp -a "$root/templates/home/." "$home"
mkdir -p "$home/.local/bin" "$work/state" "$work/tmp"
t3_home="$work/t3"
mkdir -p "$t3_home/userdata/logs" "$t3_home/workflows"
log="$t3_home/userdata/logs/boot-service.log"
calls="$work/state/systemctl-calls.log"
registered="$work/state/registered.txt"
stale="$work/state/stale.txt"
runs="$work/state/runs"
questions="$work/state/questions.json"
mkdir -p "$runs"
node -e 'const v = require(process.argv[1]); for (const [name, entry] of Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) console.log(`${name}@${entry.version}`);' \
  "$root/.t3/workflows/versions.json" > "$registered"
printf 'ping@1\n' > "$stale"
printf '[]\n' > "$questions"
printf '[{"runId":"run-live","workflow":"ticket-to-pr","version":18,"title":"Ticket en vol","status":"running"}]\n' \
  > "$runs/list-running.json"
printf '[{"runId":"run-paused","workflow":"ticket-to-pr","version":18,"status":"paused"}]\n' \
  > "$runs/list-paused.json"
printf '[{"runId":"run-ask","workflow":"ticket-to-pr","version":18,"status":"waiting"}]\n' \
  > "$runs/list-waiting.json"
printf '[{"runId":"run-ask","name":"gate","request":{"title":"Ouvrir la PR ?"}}]\n' > "$questions"

# Faux systemctl : journalise l'appel, puis écrit l'enregistrement du serveur comme au démarrage.
cat > "$home/.local/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[ "${1:-}" = "--user" ] && shift
[ "${1:-}" = "restart" ] && [ "${2:-}" = "t3code.service" ] || { echo "faux systemctl : $*" >&2; exit 1; }
printf 'restart %s\n' "$2" >> "${FAKE_SYSTEMCTL_CALLS:?}"
write_registration() { # write_registration <fichier de name@version>
  [ -f "$1" ] || return 0
  mkdir -p "$(dirname "$FAKE_T3_LOG")"
  {
    printf '[00:00:00.000] INFO (#1): Workflows registered\n'
    printf "  {\n    directory: '%s',\n    workflows: [ " "${T3CODE_WORKFLOWS:-}"
    sep=
    while IFS= read -r workflow; do
      [ -n "$workflow" ] || continue
      printf "%s'%s'" "$sep" "$workflow"
      sep=', '
    done < "$1"
    printf " ]\n  }\n"
  } >> "$FAKE_T3_LOG"
}
case "${FAKE_SYSTEMCTL_MODE:-ok}" in
  ok) write_registration "${FAKE_T3_REGISTERED:?}" ;;
  stale) write_registration "${FAKE_T3_STALE_REGISTERED:?}" ;;
  late)
    write_registration "${FAKE_T3_STALE_REGISTERED:?}"
    ( sleep "${FAKE_T3_LATE_DELAY:-0.2}"; write_registration "${FAKE_T3_REGISTERED:?}" ) >/dev/null 2>&1 &
    ;;
  mute) ;;
  *) echo "faux systemctl : mode inconnu" >&2; exit 1 ;;
esac
EOF

# Faux t3 : runs et questions pour le listing après redémarrage.
cat > "$home/.local/bin/t3" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
case "${1:-} ${2:-}" in
  "workflow questions") cat "${FAKE_T3_QUESTIONS:?}" ;;
  "workflow list")
    status= prev=
    for arg in "$@"; do
      [ "$prev" = "--status" ] && status=$arg
      prev=$arg
    done
    file="${FAKE_T3_RUNS:?}/list-$status.json"
    if [ -f "$file" ]; then cat "$file"; else printf '[]\n'; fi
    ;;
  *) echo "faux t3 : commande inattendue : $*" >&2; exit 1 ;;
esac
EOF

ln -sf "$(command -v node)" "$home/.local/bin/node"
chmod +x "$home/.local/bin/systemctl" "$home/.local/bin/t3"

just_bin=$(command -v just)
run_restart() { # run_restart <mode> [VAR=valeur…] : PATH minimal, binaires faux hors du PATH initial
  local mode=$1; shift
  ( env -i HOME="$home" AGENT_KIT_DIR="$root" TMPDIR="$work/tmp" PATH="/usr/bin:/bin" \
      T3CODE_HOME="$t3_home" T3CODE_WORKFLOWS="$t3_home/workflows" XDG_STATE_HOME="$work/xdg" \
      T3_RESTART_ATTEMPTS="${T3_RESTART_ATTEMPTS:-20}" T3_RESTART_INTERVAL_MS="${T3_RESTART_INTERVAL_MS:-20}" \
      FAKE_SYSTEMCTL_MODE="$mode" FAKE_SYSTEMCTL_CALLS="$calls" FAKE_T3_LOG="$log" \
      FAKE_T3_REGISTERED="$registered" FAKE_T3_STALE_REGISTERED="$stale" \
      FAKE_T3_RUNS="$runs" FAKE_T3_QUESTIONS="$questions" \
      "$@" "$just_bin" --justfile "$home/justfile" --working-directory "$home" t3-restart )
}

# ── AC-1 + AC-2 : restart, attente de l'enregistrement, listing ; PATH minimal d'un timer ──────
: > "$calls"
expect 0 "AC-1/AC-2 : t3-restart vert avec un faux systemctl, hors PATH initial" run_restart ok
grep -qx "restart t3code.service" "$calls" \
  && ok "AC-1 : t3code.service a été redémarré via le faux systemctl" \
  || ko "AC-1 : t3code.service a été redémarré via le faux systemctl"
contains "T3 a enregistré : $(head -1 "$registered")" "AC-1 : l'attente réutilise l'enregistrement T3"
contains "run-live" "AC-1 : le run actif est listé"
contains "ticket-to-pr@18" "AC-1 : la workflow@version du run est listée"
contains "reprendre : t3 workflow resume run-paused" "AC-1 : le run en pause nomme l'action de reprise"
contains "run-ask" "AC-1 : le run sur une question est listé"
contains "répondre : t3 workflow signal --run run-ask --wait gate" "AC-1 : la question ouverte nomme la réponse"

# ── #246 AC-1 : l'ancien serveur journalise avant le nouveau ; le dernier enregistrement fait foi ──
: > "$calls"
expect 0 "AC-3 : ancien puis nouvel enregistrement : le dernier fait foi" \
  run_restart late FAKE_T3_LATE_DELAY=0.2 T3_RESTART_ATTEMPTS=50 T3_RESTART_INTERVAL_MS=20
contains "T3 a enregistré : $(head -1 "$registered")" "AC-3 : le nouvel enregistrement est retenu"
[ -f "$log" ] && [ "$(grep -cF 'Workflows registered' "$log")" -ge 2 ] \
  && ok "AC-3 : le journal porte l'ancien puis le nouvel enregistrement" \
  || ko "AC-3 : le journal porte l'ancien puis le nouvel enregistrement"

# ── AC-4 : serveur muet jusqu'à l'échéance : t3-restart échoue, sans lister de run ─────────────
: > "$calls"
expect 1 "AC-4 : serveur muet jusqu'à l'échéance : t3-restart refusé" \
  run_restart mute T3_RESTART_ATTEMPTS=3 T3_RESTART_INTERVAL_MS=10
contains "Workflows registered" "AC-4 : le refus nomme l'enregistrement attendu"
grep -qx "restart t3code.service" "$calls" \
  && ok "AC-4 : le redémarrage a eu lieu avant l'attente" \
  || ko "AC-4 : le redémarrage a eu lieu avant l'attente"
not_contains "run-live" "AC-4 : aucun run n'est listé quand l'attente échoue"

# ── #246 AC-2 : un enregistrement non conforme jusqu'à l'échéance reste refusé ─────────────────
: > "$calls"
expect 1 "AC-3 : enregistrement non conforme jusqu'à l'échéance : refusé" \
  run_restart stale T3_RESTART_ATTEMPTS=3 T3_RESTART_INTERVAL_MS=10
contains "manquant :" "AC-3 : le manquant est affiché"
contains "en trop   :" "AC-3 : l'enregistrement en trop est affiché"
contains "refus : T3 n'est pas prêt après redémarrage" "AC-3 : le refus conclut que le serveur n'est pas prêt"

[ "$failures" -eq 0 ] && echo "t3-restart: tous les cas passent" || { echo "t3-restart: $failures cas en échec" >&2; exit 1; }
