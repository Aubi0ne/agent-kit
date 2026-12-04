#!/usr/bin/env bash
# Preuve comportementale de `just sync-workflows` (issue #107) sur un dépôt jetable avec un worktree
# lié : le harnais de prod ne lie que des workflows issus du checkout principal aligné sur
# origin/<branche par défaut>. Trois cas : worktree lié ⇒ refus ; checkout principal aligné ⇒ liens ;
# checkout principal en retard ⇒ refus (sauf override humain explicite).
set -euo pipefail
# Les variables du guard et de l'hôte ne doivent pas influencer ce dépôt jetable.
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES CHANGED_FILES T3CODE_HOME T3CODE_WORKFLOWS SYNC_WORKFLOWS_ALLOW_UNMERGED || true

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
run_sync() { # run_sync <checkout> <dest> [allow-unmerged]
  local dir=$1 dest=$2 allow=${3:-}
  if [ "$allow" = 1 ]; then
    ( cd "$dir" && T3CODE_WORKFLOWS="$dest" SYNC_WORKFLOWS_ALLOW_UNMERGED=1 just sync-workflows )
  else
    ( cd "$dir" && T3CODE_WORKFLOWS="$dest" just sync-workflows )
  fi
}

# Dépôt jetable : origin nu sur main + checkout principal qui porte la recette réelle du kit.
remote="$work/remote.git"
git init -q --bare -b main "$remote"
main="$work/checkout"
git init -q -b main "$main"
cp "$root/justfile" "$main/justfile"
mkdir -p "$main/.t3/workflows"
printf 'export const ping = "pong";\n' > "$main/.t3/workflows/ping.ts"
git -C "$main" add -A
git -C "$main" commit -qm "chore: socle"
git -C "$main" remote add origin "$remote"
git -C "$main" push -q -u origin main
git -C "$main" remote set-head origin -a >/dev/null
git -C "$main" fetch -q origin

# ── checkout principal aligné sur origin/main : lie les workflows ──
dest_ok="$work/t3-ok"
expect 0 "checkout principal aligné : sync accepté" run_sync "$main" "$dest_ok"
[ "$(readlink "$dest_ok/ping.ts" 2>/dev/null)" = "$main/.t3/workflows/ping.ts" ] \
  && ok "checkout principal aligné : lien créé vers le workflow du kit" \
  || ko "checkout principal aligné : lien créé vers le workflow du kit"

# ── worktree lié : refus, même avec l'override d'AC-2 (AC-1 est dur) ──
ticket="$work/ticket"
git -C "$main" worktree add -q -b ticket "$ticket"
dest_wt="$work/t3-worktree"
expect 1 "worktree lié : sync refusé" run_sync "$ticket" "$dest_wt"
contains "worktree lié" "worktree lié : message explicite"
contains "$main" "worktree lié : message nomme le checkout principal"
contains "just sync-workflows" "worktree lié : message nomme la commande à lancer"
[ ! -e "$dest_wt" ] && ok "worktree lié : aucun dossier de liens créé" || ko "worktree lié : aucun dossier de liens créé"
expect 1 "worktree lié : SYNC_WORKFLOWS_ALLOW_UNMERGED ne le lève pas" run_sync "$ticket" "$work/t3-worktree-allow" 1

# ── dossier .worktrees/ sans worktree lié : le chemin seul suffit à refuser ──
under="$work/.worktrees/principal"
git clone -q "$remote" "$under"
expect 1 "sous .worktrees/ : sync refusé" run_sync "$under" "$work/t3-under"
contains ".worktrees" "sous .worktrees/ : message explicite"

# ── checkout principal en retard sur origin/main : refus, écart affiché ──
printf 'export const later = 1;\n' > "$main/.t3/workflows/later.ts"
git -C "$main" add -A
git -C "$main" commit -qm "feat: plus tard"
git -C "$main" push -q origin main
git -C "$main" reset -q --hard HEAD~1
dest_behind="$work/t3-behind"
expect 1 "checkout principal en retard : sync refusé" run_sync "$main" "$dest_behind"
contains "en retard" "checkout principal en retard : écart affiché"
contains "origin/main" "checkout principal en retard : branche d'origine nommée"
[ ! -e "$dest_behind" ] && ok "checkout principal en retard : aucun dossier de liens créé" || ko "checkout principal en retard : aucun dossier de liens créé"

# ── override humain explicite : le refus d'AC-2 est levé ──
dest_override="$work/t3-override"
expect 0 "SYNC_WORKFLOWS_ALLOW_UNMERGED=1 : sync accepté" run_sync "$main" "$dest_override" 1
[ -L "$dest_override/ping.ts" ] && ok "override : lien créé" || ko "override : lien créé"

if [ "$failures" -gt 0 ]; then
  printf 'sync-workflows : %s échec(s)\n' "$failures" >&2
  exit 1
fi
printf 'sync-workflows : tous les cas passent\n'
