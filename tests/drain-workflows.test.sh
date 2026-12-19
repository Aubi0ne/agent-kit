#!/usr/bin/env bash
# Preuve comportementale de `just dispatch-pause` / `dispatch-resume` et `just drain-workflows` (#164) :
# la pause du dispatch est posée avant l'attente, les runs sortants actifs finissent, la bascule est
# faite, la pause levée ; un run arrêté sur une question humaine garde la pause, sort en code 2 et
# n'émet aucun `t3 workflow cancel`. Faux T3 et faux systemctl : aucun service réel n'est touché.
set -euo pipefail
# Les variables du guard et de l'hôte ne doivent pas influencer ce dépôt jetable.
unset AGENT_GUARD_BASE AGENT_HOME ALLOW_GUARD_CHANGES CHANGED_FILES T3CODE_HOME T3CODE_WORKFLOWS SYNC_WORKFLOWS_ALLOW_UNMERGED DEPLOY_WORKFLOWS_ATTEMPTS DRAIN_WORKFLOWS_ATTEMPTS DRAIN_WORKFLOWS_INTERVAL FAKE_T3_STATE FAKE_T3_CALLS FAKE_T3_REGISTERED FAKE_SYSTEMCTL_CALLS FAKE_PAUSE_FILE FAKE_PAUSE_SEEN FAKE_REQUIRE_PAUSE || true

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   %s\n' "$1"; }
ko() { printf 'FAIL %s\n' "$1"; sed 's/^/     /' "$work/out" 2>/dev/null || true; failures=$((failures + 1)); }
expect() { # expect <code> <libellé> <commande…> : code de sortie exact (0, 1, 2…)
  want=$1 label=$2; shift 2
  if "$@" >"$work/out" 2>&1; then got=0; else got=$?; fi
  if [ "$got" = "$want" ]; then ok "$label"; else ko "$label (attendu $want, obtenu $got)"; fi
}
contains() { grep -qF -- "$1" "$work/out" && ok "$2" || ko "$2"; }
not_contains() { # not_contains <texte> <fichier> <libellé>
  if grep -qF -- "$1" "$2"; then ko "$3"; else ok "$3"; fi
}
git() { command git -c user.email=t@t -c user.name=t "$@"; }

# ── Faux T3 (runs + questions, journal d'appels) et faux systemctl (journal de démarrage) ─────
bin="$work/bin"
state="$work/fake-t3"
calls="$state/t3-calls.log"
systemctl_calls="$state/systemctl-calls.log"
registered="$state/registered.txt"
pause_seen="$state/pause-seen.json"
mkdir -p "$bin" "$state"
cat > "$bin/t3" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state=${FAKE_T3_STATE:?}
printf '%s\n' "$*" >> "${FAKE_T3_CALLS:?}"
case "${1:-} ${2:-}" in
  "workflow list")
    if [ "${FAKE_REQUIRE_PAUSE:-}" = 1 ] && [ ! -f "${FAKE_PAUSE_FILE:?}" ]; then
      echo "faux t3 : liste des runs demandée sans pause du dispatch" >&2
      exit 1
    fi
    if [ -n "${FAKE_PAUSE_FILE:-}" ] && [ -f "$FAKE_PAUSE_FILE" ]; then
      cp "$FAKE_PAUSE_FILE" "${FAKE_PAUSE_SEEN:?}"
    fi
    status= prev=
    for arg in "$@"; do
      [ "$prev" = "--status" ] && status=$arg
      prev=$arg
    done
    once="$state/once-$status.json"
    if [ -f "$once" ]; then cat "$once"; rm -f "$once"
    elif [ -f "$state/list-$status.json" ]; then cat "$state/list-$status.json"
    else printf '[]\n'
    fi
    ;;
  "workflow questions")
    file="$state/questions.json"
    [ -f "$file" ] && cat "$file" || printf '[]\n'
    ;;
  *) echo "faux t3 : commande inattendue : $*" >&2; exit 1 ;;
esac
EOF
cat > "$bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[ "${1:-}" = "--user" ] && shift
[ "${1:-}" = "restart" ] && [ "${2:-}" = "t3code" ] || { echo "faux systemctl : $*" >&2; exit 1; }
printf 'restart t3code\n' >> "${FAKE_SYSTEMCTL_CALLS:?}"
log="${T3CODE_HOME:?}/userdata/logs/boot-service.log"
mkdir -p "$(dirname "$log")"
{
  printf '[00:00:00.000] INFO (#1): Workflows registered\n'
  printf "  {\n    directory: '%s',\n    workflows: [ " "${T3CODE_WORKFLOWS:-}"
  sep=
  while IFS= read -r workflow; do
    [ -n "$workflow" ] || continue
    printf "%s'%s'" "$sep" "$workflow"
    sep=', '
  done < "${FAKE_T3_REGISTERED:?}"
  printf " ]\n  }\n"
} >> "$log"
EOF
chmod +x "$bin/t3" "$bin/systemctl"
printf '[]\n' > "$state/questions.json"

# ── Dépôt jetable : origin nu sur main + checkout principal qui porte la recette et le harnais ──
remote="$work/remote.git"
git init -q --bare -b main "$remote"
main="$work/checkout"
git init -q -b main "$main"
cp "$root/justfile" "$main/justfile"
mkdir -p "$main/scripts"
cp "$root/scripts/check-models-snapshot.mjs" "$main/scripts/check-models-snapshot.mjs"
mkdir -p "$main/.t3/workflows"
cp -a "$root/.t3/workflows/lib" "$main/.t3/workflows/lib"
cp -a "$root/harness" "$main/harness"
mkdir -p "$main/standards"
printf '# Standards\n' > "$main/standards/CODING_STANDARDS.md"
printf 'export const ping = "pong";\n' > "$main/.t3/workflows/ping.ts"
printf '{\n  "ping": { "version": 1, "sha256": "x" }\n}\n' > "$main/.t3/workflows/versions.json"
git -C "$main" add -A
git -C "$main" commit -qm "chore: socle"
git -C "$main" remote add origin "$remote"
git -C "$main" push -q -u origin main
git -C "$main" remote set-head origin -a >/dev/null
git -C "$main" fetch -q origin

# ── Environnement isolé : état local (sentinelle de pause) et home T3 dans le dossier jetable ──
xdg="$work/state"
pause="$xdg/home-repo/dispatch-pause.json"
t3_home="$work/t3-home"
just_at() { # just_at <require_pause 0|1> <recette> [args…]
  local require=$1; shift
  ( cd "$main" && env PATH="$bin:$PATH" T3CODE_HOME="$t3_home" T3CODE_WORKFLOWS="$t3_home/workflows" \
      XDG_STATE_HOME="$xdg" FAKE_T3_STATE="$state" FAKE_T3_CALLS="$calls" \
      FAKE_T3_REGISTERED="$registered" FAKE_SYSTEMCTL_CALLS="$systemctl_calls" \
      FAKE_PAUSE_FILE="$pause" FAKE_PAUSE_SEEN="$pause_seen" FAKE_REQUIRE_PAUSE="$require" \
      DRAIN_WORKFLOWS_ATTEMPTS=5 DRAIN_WORKFLOWS_INTERVAL=0 DEPLOY_WORKFLOWS_ATTEMPTS=3 \
      just "$@" )
}
clear_runs() {
  rm -f "$state"/list-*.json "$state"/once-*.json "$pause_seen"
  printf '[]\n' > "$state/questions.json"
  : > "$calls"
}
pause_reason() { sed -n 's/.*"reason":"\([^"]*\)".*/\1/p' "$1" 2>/dev/null || true; }

# ── AC-2 : les recettes posent et lèvent la pause sur un stateDir temporaire, sans T3 ──
clear_runs
expect 0 "AC-2 : dispatch-pause accepté" just_at 0 dispatch-pause "maintenance planifiée"
[ -f "$pause" ] && ok "AC-2 : la sentinelle est écrite dans stateDir()" || ko "AC-2 : la sentinelle est écrite dans stateDir()"
[ "$(pause_reason "$pause")" = "maintenance planifiée" ] \
  && ok "AC-2 : la raison est conservée" \
  || ko "AC-2 : la raison est conservée ($(pause_reason "$pause"))"
not_contains "workflow" "$calls" "AC-2 : dispatch-pause ne parle pas à T3"
expect 0 "AC-2 : dispatch-resume accepté" just_at 0 dispatch-resume
[ ! -e "$pause" ] && ok "AC-2 : dispatch-resume lève la pause" || ko "AC-2 : dispatch-resume lève la pause"
expect 0 "AC-2 : dispatch-resume sans pause ne casse rien" just_at 0 dispatch-resume

# ── AC-3 : un run sortant finit, la bascule est faite, la pause est levée ──
clear_runs
printf 'ping@1\n' > "$registered"
: > "$systemctl_calls"
printf '[{"runId":"run-drain","workflow":"ping","version":0,"title":"Ping sortant","status":"running"}]\n' > "$state/once-running.json"
expect 0 "AC-3 : drain-workflows vert après la fin du run sortant" just_at 1 drain-workflows
contains "runs sortants terminés" "AC-3 : la sortie confirme la bascule"
grep -qx "restart t3code" "$systemctl_calls" && ok "AC-3 : deploy-workflows a redémarré T3" || ko "AC-3 : deploy-workflows a redémarré T3"
[ ! -e "$pause" ] && ok "AC-3 : la pause est levée après la bascule" || ko "AC-3 : la pause est levée après la bascule"
[ -f "$pause_seen" ] && [ "$(pause_reason "$pause_seen")" = "drain-workflows : bascule des workflows en cours" ] \
  && ok "AC-3 : la pause était posée avant la première lecture des runs" \
  || ko "AC-3 : la pause était posée avant la première lecture des runs"
grep -q "workflow list --json --status running" "$calls" && ok "AC-3 : les runs sortants ont été relus" || ko "AC-3 : les runs sortants ont été relus"
not_contains "workflow cancel" "$calls" "AC-3 : aucun t3 workflow cancel émis"

# ── AC-4 : un run sortant arrêté sur une question garde la pause, code 2, aucune annulation ──
clear_runs
: > "$systemctl_calls"
printf '[{"runId":"run-ask","workflow":"ping","version":0,"title":"Ping en attente","status":"waiting"}]\n' > "$state/list-waiting.json"
printf '[{"runId":"run-ask","name":"approve","request":{"title":"Créer la PR ?"}}]\n' > "$state/questions.json"
expect 2 "AC-4 : run sur une question : drain-workflows sort en code 2" just_at 1 drain-workflows
contains "run-ask" "AC-4 : le run en question est listé"
contains "ping@0" "AC-4 : la workflow@version sortante est listée"
contains "approve" "AC-4 : la question est listée"
contains "Créer la PR ?" "AC-4 : l'intitulé de la question est listé"
contains "t3 workflow signal --run run-ask --wait approve" "AC-4 : la commande pour répondre est proposée"
contains "t3 workflow cancel run-ask" "AC-4 : la commande pour annuler est proposée"
contains "pause du dispatch conservée" "AC-4 : la pause est annoncée conservée"
[ -f "$pause" ] && ok "AC-4 : la pause reste posée" || ko "AC-4 : la pause reste posée"
[ ! -s "$systemctl_calls" ] && ok "AC-4 : aucun redémarrage pendant une question" || ko "AC-4 : aucun redémarrage pendant une question"
grep -q "workflow questions --json" "$calls" && ok "AC-4 : les questions viennent de t3 workflow questions --json" || ko "AC-4 : les questions viennent de t3 workflow questions --json"
not_contains "workflow cancel" "$calls" "AC-4 : aucun t3 workflow cancel émis"
just_at 0 dispatch-resume >/dev/null 2>&1 || true

if [ "$failures" -gt 0 ]; then
  printf 'drain-workflows : %s échec(s)\n' "$failures" >&2
  exit 1
fi
printf 'drain-workflows : tous les cas passent\n'
