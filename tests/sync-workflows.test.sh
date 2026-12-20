#!/usr/bin/env bash
# Preuve comportementale de `just sync-workflows` / `just deploy-workflows` sur un dépôt jetable.
# Conserve les refus de l'issue #107 (worktree lié, HEAD non mergé) et prouve l'incident du
# 2026-12-06 (#163) : snapshot immuable par commit, bascule refusée tant qu'un run non terminé dépend
# d'une `workflow@version` sortante, rétention courant + précédent, et redémarrage vérifié.
# Prouve aussi #230 : l'Exécuteur et ses dépendances épinglées voyagent dans le snapshot, et un
# `npm ci` en échec ne bascule aucun lien. Et #246 : un enregistrement de l'ancien serveur, puis
# celui du nouveau avant l'échéance, sont acceptés ; seul le dernier observé fait foi.
set -euo pipefail
# Les variables du guard et de l'hôte ne doivent pas influencer ce dépôt jetable.
unset AGENT_GUARD_BASE AGENT_HOME ALLOW_GUARD_CHANGES CHANGED_FILES T3CODE_HOME T3CODE_WORKFLOWS SYNC_WORKFLOWS_ALLOW_UNMERGED DEPLOY_WORKFLOWS_ATTEMPTS FAKE_NPM_FAIL FAKE_NPM_CALLS FAKE_T3_PREVIOUS_REGISTERED FAKE_T3_LATE_DELAY || true

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   %s\n' "$1"; }
ko() { printf 'FAIL %s\n' "$1"; sed 's/^/     /' "$work/out" 2>/dev/null || true; failures=$((failures + 1)); }
expect() { # expect <0|1> <libellé> <commande…> : code de sortie attendu (0 = succès, 1 = échec)
  want=$1 label=$2; shift 2
  if "$@" >"$work/out" 2>&1; then got=0; else got=1; fi
  if [ "$got" = "$want" ]; then ok "$label"; else ko "$label (attendu $want, obtenu $got)"; fi
}
contains() { grep -qF -- "$1" "$work/out" && ok "$2" || ko "$2"; }
git() { command git -c user.email=t@t -c user.name=t "$@"; }

# ── Faux T3 : `t3` (runs + questions) et `systemctl` (journal de démarrage) ────────────────────
bin="$work/bin"
state="$work/fake-t3"
registered="$state/registered.txt"
calls="$state/systemctl-calls.log"
npm_calls="$state/npm-calls.log"
mkdir -p "$bin" "$state"
: > "$npm_calls"
cat > "$bin/t3" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state=${FAKE_T3_STATE:?}
case "${1:-} ${2:-}" in
  "workflow list")
    status= prev=
    for arg in "$@"; do
      [ "$prev" = "--status" ] && status=$arg
      prev=$arg
    done
    file="$state/list-${status}.json"
    [ -f "$file" ] && cat "$file" || printf '[]\n'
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
write_registration() { # write_registration <fichier de name@version>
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
  } >> "$log"
}
# #246 : l'ancien serveur journalise son enregistrement en s'arrêtant ; le nouveau n'écrit le sien
# qu'après quelques secondes. FAKE_T3_LATE_DELAY rejoue cette course pour la preuve.
if [ -n "${FAKE_T3_PREVIOUS_REGISTERED:-}" ]; then
  write_registration "$FAKE_T3_PREVIOUS_REGISTERED"
fi
if [ -n "${FAKE_T3_LATE_DELAY:-}" ]; then
  ( sleep "$FAKE_T3_LATE_DELAY"; write_registration "${FAKE_T3_REGISTERED:?}" ) &
else
  write_registration "${FAKE_T3_REGISTERED:?}"
fi
EOF
chmod +x "$bin/t3" "$bin/systemctl"
# Faux npm : `npm ci --ignore-scripts --prefer-offline` de la recette, sans réseau. Il n'installe
# qu'un marqueur à côté du lock, comme le vrai `npm ci` installerait Sandcastle.
cat > "$bin/npm" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[ "${1:-} ${2:-} ${3:-}" = "ci --ignore-scripts --prefer-offline" ] || { echo "faux npm : commande inattendue : $*" >&2; exit 1; }
[ -f package-lock.json ] || { echo "faux npm : package-lock.json absent de $PWD" >&2; exit 1; }
if [ "${FAKE_NPM_FAIL:-}" = 1 ]; then
  echo "faux npm : échec simulé de npm ci --ignore-scripts --prefer-offline" >&2
  exit 1
fi
mkdir -p node_modules/@ai-hero/sandcastle
printf '{ "name": "@ai-hero/sandcastle", "version": "0.0.0-fixture" }\n' > node_modules/@ai-hero/sandcastle/package.json
printf '%s\n' "$PWD" >> "${FAKE_NPM_CALLS:?}"
EOF
chmod +x "$bin/npm"
printf '[]\n' > "$state/questions.json"

sync_at() { # sync_at <checkout> <home T3> [VAR=valeur…]
  local dir=$1 home=$2; shift 2
  ( cd "$dir" && env PATH="$bin:$PATH" T3CODE_HOME="$home" T3CODE_WORKFLOWS="$home/workflows" \
      FAKE_T3_STATE="$state" FAKE_T3_REGISTERED="$registered" FAKE_SYSTEMCTL_CALLS="$calls" \
      FAKE_NPM_CALLS="$npm_calls" \
      DEPLOY_WORKFLOWS_ATTEMPTS=3 "$@" just sync-workflows )
}
deploy_at() { # deploy_at <checkout> <home T3> [VAR=valeur…]
  local dir=$1 home=$2; shift 2
  ( cd "$dir" && env PATH="$bin:$PATH" T3CODE_HOME="$home" T3CODE_WORKFLOWS="$home/workflows" \
      FAKE_T3_STATE="$state" FAKE_T3_REGISTERED="$registered" FAKE_SYSTEMCTL_CALLS="$calls" \
      FAKE_NPM_CALLS="$npm_calls" \
      DEPLOY_WORKFLOWS_ATTEMPTS=3 "$@" just deploy-workflows )
}
clear_runs() { rm -f "$state"/list-*.json; printf '[]\n' > "$state/questions.json"; }
releases_of() { for d in "$1"/workflow-releases/*/; do [ -d "$d" ] && basename "$d"; done | sort; }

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
# Exécuteur factice : la recette doit l'archiver avec un lock, puis laisser `npm ci` (faux) poser
# le marqueur de dépendances dans le snapshot.
mkdir -p "$main/executors/sandcastle"
printf '{ "name": "sandcastle-fixture", "lockfileVersion": 3 }\n' > "$main/executors/sandcastle/package-lock.json"
printf '// faux runner : le snapshot doit le servir\n' > "$main/executors/sandcastle/runner.mjs"
printf 'export const ping = "pong";\n' > "$main/.t3/workflows/ping.ts"
printf '{\n  "ping": { "version": 1, "sha256": "x" }\n}\n' > "$main/.t3/workflows/versions.json"
git -C "$main" add -A
git -C "$main" commit -qm "chore: socle"
git -C "$main" remote add origin "$remote"
git -C "$main" push -q -u origin main
git -C "$main" remote set-head origin -a >/dev/null
git -C "$main" fetch -q origin

# ── AC-1 : le commit mergé est extrait et servi depuis un snapshot, plus depuis le checkout ──
home_ok="$work/t3-ok"
expect 0 "AC-1 : checkout aligné : sync accepté" sync_at "$main" "$home_ok"
sha_a=$(git -C "$main" rev-parse HEAD)
snap_a="$home_ok/workflow-releases/$sha_a"
served=$(readlink -f "$home_ok/workflows/ping.ts" 2>/dev/null || true)
[ "$served" = "$snap_a/.t3/workflows/ping.ts" ] \
  && ok "AC-1 : le workflow est lié au snapshot du commit" \
  || ko "AC-1 : le workflow est lié au snapshot du commit (cible : ${served:-aucune})"
[ -f "$snap_a/harness/core.ts" ] && ok "AC-1 : harness/ importé est extrait dans le snapshot" || ko "AC-1 : harness/ importé est extrait dans le snapshot"
[ "$(cat "$snap_a/standards/CODING_STANDARDS.md" 2>/dev/null || true)" = "# Standards" ] \
  && ok "AC-1 : standards/ lu via KIT_ROOT est extrait dans le snapshot" \
  || ko "AC-1 : standards/ lu via KIT_ROOT est extrait dans le snapshot"
case "$served" in "$main"/*) ko "AC-1 : le lien ne pointe plus vers le checkout" ;; *) ok "AC-1 : le lien ne pointe plus vers le checkout" ;; esac

# ── #230 : l'Exécuteur et ses dépendances épinglées voyagent dans le snapshot ──────────────────
[ -f "$snap_a/executors/sandcastle/runner.mjs" ] \
  && ok "#230 : executors/sandcastle/runner.mjs est extrait dans le snapshot" \
  || ko "#230 : executors/sandcastle/runner.mjs est extrait dans le snapshot"
[ -f "$snap_a/executors/sandcastle/node_modules/@ai-hero/sandcastle/package.json" ] \
  && ok "#230 : npm ci installe Sandcastle dans le snapshot" \
  || ko "#230 : npm ci installe Sandcastle dans le snapshot"
npm_cwd=$(sed -n 1p "$npm_calls" 2>/dev/null || true)
case "$npm_cwd" in
  "$home_ok/workflow-releases/".tmp.*/executors/sandcastle) ok "#230 : npm ci tourne dans le temporaire, avant le mv atomique" ;;
  *) ko "#230 : npm ci tourne dans le temporaire, avant le mv atomique (cwd : ${npm_cwd:-aucun})" ;;
esac
default_runner=$(env -u AGENT_KIT_EXECUTOR node --input-type=module \
  -e "import('$snap_a/.t3/workflows/lib/executor.ts').then((m) => process.stdout.write(m.executorScript({})))" 2>/dev/null || true)
[ "$default_runner" = "$snap_a/executors/sandcastle/runner.mjs" ] \
  && ok "#230 : sans AGENT_KIT_EXECUTOR, le runner par défaut vient du snapshot servi" \
  || ko "#230 : sans AGENT_KIT_EXECUTOR, le runner par défaut vient du snapshot servi (${default_runner:-aucun})"

# Un commit sur main après la synchro ne déplace pas la cible servie (pas de git pull lu par T3).
printf 'export const ping = "pong";\n// v2\n' > "$main/.t3/workflows/ping.ts"
printf '{\n  "ping": { "version": 2, "sha256": "x" }\n}\n' > "$main/.t3/workflows/versions.json"
git -C "$main" add -A
git -C "$main" commit -qm "feat: ping v2"
git -C "$main" push -q origin main
git -C "$main" pull -q --ff-only
sha_b=$(git -C "$main" rev-parse HEAD)
snap_b="$home_ok/workflow-releases/$sha_b"
served=$(readlink -f "$home_ok/workflows/ping.ts" 2>/dev/null || true)
[ "$served" = "$snap_a/.t3/workflows/ping.ts" ] \
  && ok "AC-1 : un commit/pull sur main ne change pas la cible servie" \
  || ko "AC-1 : un commit/pull sur main ne change pas la cible servie (cible : ${served:-aucune})"

# T3 ne lit jamais le checkout, même si on le lui demande par configuration.
expect 1 "AC-1 : dossier surveillé = checkout : sync refusé" \
  bash -c 'cd "$1" && T3CODE_HOME="$2" T3CODE_WORKFLOWS="$1/.t3/workflows" just sync-workflows' _ "$main" "$work/t3-self"
contains "T3 lit le checkout" "AC-1 : le refus nomme le checkout"

# ── AC-2 : un run non terminé d'une version sortante bloque la bascule, liens intacts ──
printf '[{"runId":"run-ping-1","workflow":"ping","version":1,"title":"Ping en vol","status":"running"}]\n' > "$state/list-running.json"
expect 1 "AC-2 : version bumpée + run actif : sync refusé" sync_at "$main" "$home_ok"
contains "run-ping-1" "AC-2 : message avec le runId"
contains "ping@1" "AC-2 : message avec la workflow@version sortante"
contains "actif" "AC-2 : statut actif (aucune question)"
contains "just drain-workflows" "AC-2 : sortie drain-workflows listée"
contains "t3 workflow cancel run-ping-1" "AC-2 : sortie d'annulation listée"
[ "$(readlink -f "$home_ok/workflows/ping.ts" 2>/dev/null || true)" = "$snap_a/.t3/workflows/ping.ts" ] \
  && ok "AC-2 : les liens restent inchangés" \
  || ko "AC-2 : les liens restent inchangés"
[ ! -e "$snap_b" ] && ok "AC-2 : aucun nouveau snapshot extrait" || ko "AC-2 : aucun nouveau snapshot extrait"

# Run arrêté sur une question : statut ask, commande de réponse nommée.
rm -f "$state/list-running.json"
printf '[{"runId":"run-ping-ask","workflow":"ping","version":1,"title":"Ping en attente","status":"waiting"}]\n' > "$state/list-waiting.json"
printf '[{"runId":"run-ping-ask","name":"approve","request":{"title":"Créer la PR ?"}}]\n' > "$state/questions.json"
expect 1 "AC-2 : run en question : sync refusé" sync_at "$main" "$home_ok"
contains "run-ping-ask" "AC-2 : message avec le runId en question"
contains "ask" "AC-2 : statut ask (question ouverte)"
contains "t3 workflow signal --run run-ping-ask --wait approve" "AC-2 : réponse à la question listée"
contains "t3 workflow cancel run-ping-ask" "AC-2 : annulation du run en question listée"

# Workflow supprimé de versions.json : le run orphelin bloque aussi.
rm -f "$state/list-waiting.json"
printf '[{"runId":"run-gone","workflow":"gone","version":1,"status":"paused"}]\n' > "$state/list-paused.json"
expect 1 "AC-2 : workflow supprimé + run non terminé : sync refusé" sync_at "$main" "$home_ok"
contains "run-gone" "AC-2 : message avec le run d'un workflow supprimé"
contains "gone@1" "AC-2 : message avec la version supprimée"

# ── #230 : un `npm ci` en échec supprime le temporaire, sans toucher aux liens ni au snapshot ──
clear_runs
: > "$npm_calls"
expect 1 "#230 : npm ci en échec : sync refusé" sync_at "$main" "$home_ok" FAKE_NPM_FAIL=1
contains "npm ci --ignore-scripts --prefer-offline" "#230 : le refus nomme la commande npm"
[ ! -e "$snap_b" ] && ok "#230 : aucun snapshot partiel après l'échec npm" || ko "#230 : aucun snapshot partiel après l'échec npm"
[ "$(readlink -f "$home_ok/workflows/ping.ts" 2>/dev/null || true)" = "$snap_a/.t3/workflows/ping.ts" ] \
  && ok "#230 : les liens restent inchangés après l'échec npm" \
  || ko "#230 : les liens restent inchangés après l'échec npm"
tmp_left=$(find "$home_ok/workflow-releases" -maxdepth 1 -name '.tmp.*' -print -quit)
[ -z "$tmp_left" ] \
  && ok "#230 : le temporaire est supprimé après l'échec npm" \
  || ko "#230 : le temporaire est supprimé après l'échec npm ($tmp_left)"

# ── AC-3 : sans run sortant, bascule sur le nouveau snapshot, courant + précédent gardés ──
clear_runs
expect 0 "AC-3 : aucun run sortant : sync accepté" sync_at "$main" "$home_ok"
[ "$(readlink -f "$home_ok/workflows/ping.ts")" = "$snap_b/.t3/workflows/ping.ts" ] \
  && ok "AC-3 : les liens basculent sur le nouveau snapshot" \
  || ko "AC-3 : les liens basculent sur le nouveau snapshot"
[ "$(releases_of "$home_ok" | tr '\n' ' ')" = "$(printf '%s\n%s\n' "$sha_a" "$sha_b" | sort | tr '\n' ' ')" ] \
  && ok "AC-3 : snapshots courant et précédent gardés" \
  || ko "AC-3 : snapshots courant et précédent gardés ($(releases_of "$home_ok" | tr '\n' ' '))"

printf 'export const ping = "pong";\n// v3\n' > "$main/.t3/workflows/ping.ts"
printf '{\n  "ping": { "version": 3, "sha256": "x" }\n}\n' > "$main/.t3/workflows/versions.json"
git -C "$main" add -A
git -C "$main" commit -qm "feat: ping v3"
git -C "$main" push -q origin main
git -C "$main" pull -q --ff-only
sha_c=$(git -C "$main" rev-parse HEAD)
expect 0 "AC-3 : troisième snapshot : sync accepté" sync_at "$main" "$home_ok"
[ "$(releases_of "$home_ok" | tr '\n' ' ')" = "$(printf '%s\n%s\n' "$sha_b" "$sha_c" | sort | tr '\n' ' ')" ] \
  && ok "AC-3 : le snapshot hors courant/précédent est purgé" \
  || ko "AC-3 : le snapshot hors courant/précédent est purgé ($(releases_of "$home_ok" | tr '\n' ' '))"
[ ! -e "$snap_a" ] && ok "AC-3 : l'ancien snapshot a disparu du disque" || ko "AC-3 : l'ancien snapshot a disparu du disque"

# ── AC-4 : deploy-workflows enchaîne synchro gardée, restart et preuve d'enregistrement ──
printf 'ping@3\n' > "$registered"
: > "$calls"
expect 0 "AC-4 : deploy-workflows vert quand T3 enregistre versions.json" deploy_at "$main" "$home_ok"
contains "T3 a enregistré : ping@3" "AC-4 : la vérification post-démarrage cite les name@version"
grep -qx "restart t3code" "$calls" && ok "AC-4 : le serveur a été redémarré" || ko "AC-4 : le serveur a été redémarré"

# ── #246 AC-1 : l'ancien serveur journalise un enregistrement non conforme, le nouveau le bon
#    quelques secondes plus tard ; le dernier enregistrement observé à l'échéance fait foi. ──
old_registered="$state/registered-old"
printf 'ping@2\n' > "$old_registered"
home_late="$work/t3-late"
: > "$calls"
expect 0 "#246 AC-1 : ancien enregistrement puis le bon avant l'échéance : deploy accepté" \
  deploy_at "$main" "$home_late" FAKE_T3_PREVIOUS_REGISTERED="$old_registered" FAKE_T3_LATE_DELAY=2 DEPLOY_WORKFLOWS_ATTEMPTS=10
contains "T3 a enregistré : ping@3" "#246 AC-1 : seul le dernier enregistrement fait foi"
[ "$(grep -cF 'Workflows registered' "$home_late/userdata/logs/boot-service.log")" = 2 ] \
  && ok "#246 AC-1 : le journal porte l'ancien puis le nouvel enregistrement" \
  || ko "#246 AC-1 : le journal porte l'ancien puis le nouvel enregistrement"

# #246 AC-2 : T3 n'enregistre que l'ancien bloc jusqu'à l'échéance : le déploiement échoue, journal
# à l'appui.
printf 'ping@2\n' > "$registered"
: > "$calls"
expect 1 "#246 AC-2 : enregistrement non conforme jusqu'à l'échéance : deploy refusé" deploy_at "$main" "$home_ok"
contains "manquant : ping@3" "#246 AC-2 : l'écart d'enregistrement est affiché"
contains "en trop   : ping@2" "#246 AC-2 : l'enregistrement en trop est affiché"
contains "la bascule est incomplète" "#246 AC-2 : le refus conclut à une bascule incomplète"
[ -s "$calls" ] && ok "#246 AC-2 : le redémarrage a eu lieu avant la vérification" || ko "#246 AC-2 : le redémarrage a eu lieu avant la vérification"

# Un run sortant refuse la synchro : deploy-workflows ne redémarre pas (la garde passe d'abord).
printf '[{"runId":"run-out","workflow":"ping","version":2,"status":"running"}]\n' > "$state/list-running.json"
printf 'ping@3\n' > "$registered"
: > "$calls"
expect 1 "AC-4 : run sortant : deploy refusé par la synchro gardée" deploy_at "$main" "$home_ok"
contains "run-out" "AC-4 : le refus nomme le run qui bloque"
[ -s "$calls" ] && ko "AC-4 : aucun redémarrage quand la synchro refuse" || ok "AC-4 : aucun redémarrage quand la synchro refuse"
clear_runs

# ── Issue #107 : refus d'un worktree lié, d'un chemin sous .worktrees/, d'un HEAD en retard ──
ticket="$work/ticket"
git -C "$main" worktree add -q -b ticket "$ticket"
home_wt="$work/t3-worktree"
expect 1 "worktree lié : sync refusé" sync_at "$ticket" "$home_wt"
contains "worktree lié" "worktree lié : message explicite"
contains "$main" "worktree lié : message nomme le checkout principal"
contains "just sync-workflows" "worktree lié : message nomme la commande à lancer"
[ ! -e "$home_wt/workflows" ] && ok "worktree lié : aucun dossier de liens créé" || ko "worktree lié : aucun dossier de liens créé"
expect 1 "worktree lié : SYNC_WORKFLOWS_ALLOW_UNMERGED ne le lève pas" sync_at "$ticket" "$work/t3-worktree-allow" SYNC_WORKFLOWS_ALLOW_UNMERGED=1

under="$work/.worktrees/principal"
git clone -q "$remote" "$under"
expect 1 "sous .worktrees/ : sync refusé" sync_at "$under" "$work/t3-under"
contains ".worktrees" "sous .worktrees/ : message explicite"

# Un commit poussé ailleurs laisse le checkout principal en retard : refus, écart affiché.
clone="$work/clone"
git clone -q "$remote" "$clone"
printf 'export const ping = "pong";\n// v4\n' > "$clone/.t3/workflows/ping.ts"
git -C "$clone" add -A
git -C "$clone" commit -qm "feat: ping v4"
git -C "$clone" push -q origin main
home_behind="$work/t3-behind"
expect 1 "checkout principal en retard : sync refusé" sync_at "$main" "$home_behind"
contains "en retard" "checkout principal en retard : écart affiché"
contains "origin/main" "checkout principal en retard : branche d'origine nommée"
[ ! -e "$home_behind/workflows" ] && ok "checkout principal en retard : aucun dossier de liens créé" || ko "checkout principal en retard : aucun dossier de liens créé"

# Override humain explicite : le refus du HEAD non mergé est levé, le snapshot reste immuable.
home_override="$work/t3-override"
expect 0 "SYNC_WORKFLOWS_ALLOW_UNMERGED=1 : sync accepté" sync_at "$main" "$home_override" SYNC_WORKFLOWS_ALLOW_UNMERGED=1
override_target=$(readlink -f "$home_override/workflows/ping.ts" 2>/dev/null || true)
case "$override_target" in
  "$home_override/workflow-releases/"*/".t3/workflows/ping.ts") ok "override : lien vers un snapshot, pas le checkout" ;;
  *) ko "override : lien vers un snapshot, pas le checkout (cible : ${override_target:-aucune})" ;;
esac

# ── #316 AC-2 : `models.json` du Home validé contre le snapshot candidat avant la bascule ──
git -C "$main" pull -q --ff-only
agent_home_316="$work/agent-home-316"
mkdir -p "$agent_home_316"
printf '{"version":2,"roles":{"design-review":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}\n' > "$agent_home_316/models.json"
served_before_316=$(readlink -f "$home_override/workflows/ping.ts" 2>/dev/null || true)
sed -i 's/"design-review", //' "$main/harness/models.ts"
git -C "$main" add harness/models.ts
git -C "$main" commit -qm "feat(harness): retire design-review (fixture #316)"
git -C "$main" push -q origin main
sha_no_role=$(git -C "$main" rev-parse HEAD)
expect 1 "#316 AC-2 : candidat sans le rôle design-review du Home : sync refusé" sync_at "$main" "$home_override" AGENT_HOME="$agent_home_316"
contains "snapshot candidat" "#316 AC-2 : le refus nomme le snapshot candidat"
contains "design-review" "#316 AC-2 : le refus nomme le rôle refusé"
[ "$(readlink -f "$home_override/workflows/ping.ts" 2>/dev/null || true)" = "$served_before_316" ] \
  && ok "#316 AC-2 : les liens restent inchangés après le refus" \
  || ko "#316 AC-2 : les liens restent inchangés après le refus"
[ ! -e "$home_override/workflow-releases/$sha_no_role" ] \
  && ok "#316 AC-2 : aucun snapshot candidat laissé après le refus" \
  || ko "#316 AC-2 : aucun snapshot candidat laissé après le refus"

sed -i 's/"review", "analyse"/"review", "design-review", "analyse"/' "$main/harness/models.ts"
git -C "$main" add harness/models.ts
git -C "$main" commit -qm "feat(harness): restaure design-review (fixture #316)"
git -C "$main" push -q origin main
sha_with_role=$(git -C "$main" rev-parse HEAD)
expect 0 "#316 AC-2 : candidat aligné sur models.json du Home : sync accepté" sync_at "$main" "$home_override" AGENT_HOME="$agent_home_316"
[ "$(readlink -f "$home_override/workflows/ping.ts" 2>/dev/null || true)" = "$home_override/workflow-releases/$sha_with_role/.t3/workflows/ping.ts" ] \
  && ok "#316 AC-2 : les liens basculent sur le candidat aligné" \
  || ko "#316 AC-2 : les liens basculent sur le candidat aligné"

# Snapshot déjà extrait : la validation court encore avant la bascule.
printf '{"version":2,"roles":{"nouveau-role":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}\n' > "$agent_home_316/models.json"
expect 1 "#316 AC-2 : snapshot déjà extrait sans le rôle du Home : sync refusé" sync_at "$main" "$home_override" AGENT_HOME="$agent_home_316"
contains "nouveau-role" "#316 AC-2 : le refus (snapshot déjà extrait) nomme le rôle refusé"
[ "$(readlink -f "$home_override/workflows/ping.ts" 2>/dev/null || true)" = "$home_override/workflow-releases/$sha_with_role/.t3/workflows/ping.ts" ] \
  && ok "#316 AC-2 : les liens restent inchangés (snapshot déjà extrait)" \
  || ko "#316 AC-2 : les liens restent inchangés (snapshot déjà extrait)"

# Checkout sans le script de validation : refus explicite, pas de bascule.
printf '{"version":2,"roles":{"design-review":{"provider":"opencode","model":"opencode-go/mimo-v2.6-flash"}}}\n' > "$agent_home_316/models.json"
rm -f "$main/scripts/check-models-snapshot.mjs"
expect 1 "#316 AC-2 : script de validation absent du checkout : sync refusé" sync_at "$main" "$home_override" AGENT_HOME="$agent_home_316"
contains "check-models-snapshot.mjs absent du checkout" "#316 AC-2 : le refus nomme le script absent"
[ "$(readlink -f "$home_override/workflows/ping.ts" 2>/dev/null || true)" = "$home_override/workflow-releases/$sha_with_role/.t3/workflows/ping.ts" ] \
  && ok "#316 AC-2 : les liens restent inchangés sans script de validation" \
  || ko "#316 AC-2 : les liens restent inchangés sans script de validation"
git -C "$main" checkout -q -- scripts/check-models-snapshot.mjs

if [ "$failures" -gt 0 ]; then
  printf 'sync-workflows : %s échec(s)\n' "$failures" >&2
  exit 1
fi
printf 'sync-workflows : tous les cas passent\n'
