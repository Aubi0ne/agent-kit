#!/usr/bin/env bash
# Preuve comportementale de scripts/link-skills.sh sur des dossiers utilisateur jetables.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   %s\n' "$1"; else printf 'FAIL %s\n' "$1"; failures=$((failures + 1)); fi; }

a="$work/claude" b="$work/agents"
mkdir -p "$a/tdd" "$b" && echo "skill perso" > "$a/tdd/SKILL.md"
ln -s /ailleurs "$b/grill-me"
ln -s "$repo/.agents/skills/supprime" "$b/supprime"
SKILL_DIRS="$a $b" "$repo/scripts/link-skills.sh" >"$work/out" 2>&1

check "skill du Home Repo lié" '[ "$(readlink "$a/init-project")" = "$repo/.agents/skills/init-project" ]'
check "skill vendorisé lié dans chaque dossier" '[ -L "$a/grill-me" ] && [ -L "$b/tdd" ]'
check "skill propre au Home Repo (verify) non lié" '[ ! -e "$a/verify" ] && [ ! -e "$b/verify" ]'
check "dossier existant jamais écrasé" '[ ! -L "$a/tdd" ] && [ "$(cat "$a/tdd/SKILL.md")" = "skill perso" ]'
check "lien vers ailleurs jamais écrasé" '[ "$(readlink "$b/grill-me")" = /ailleurs ]'
check "lien mort vers le Home Repo retiré" '[ ! -L "$b/supprime" ]'
SKILL_DIRS="$a $b" "$repo/scripts/link-skills.sh" >"$work/out2" 2>&1
check "idempotent" '[ "$(grep -c "^lié" "$work/out")" = "$(grep -c "^lié" "$work/out2")" ]'
ln -s "$repo" "$work/piege"
check "refuse un dossier cible qui pointe dans le Home Repo" '! SKILL_DIRS="$work/piege" "$repo/scripts/link-skills.sh" >/dev/null 2>&1'

# Source externe (home) : ses skills sont liés en priorité et le kit ne les écrase pas.
mkdir -p "$work/home-ext/.agents/skills/perso-note" "$work/home-ext/.agents/skills/init-project" "$work/ext-a" "$work/ext-b" "$work/empty-home"
printf -- '---\nname: perso-note\ndescription: Note perso.\n---\n' > "$work/home-ext/.agents/skills/perso-note/SKILL.md"
printf -- '---\nname: init-project\ndescription: Surcharge locale.\n---\n' > "$work/home-ext/.agents/skills/init-project/SKILL.md"
SKILL_DIRS="$work/ext-a $work/ext-b" "$repo/scripts/link-skills.sh" "$work/home-ext" >"$work/ext-out" 2>&1
SKILL_DIRS="$work/ext-a $work/ext-b" "$repo/scripts/link-skills.sh" >"$work/kit-out" 2>&1
check "skill d'un home externe lié" '[ "$(readlink "$work/ext-a/perso-note")" = "$work/home-ext/.agents/skills/perso-note" ]'
check "skill du home non écrasé par le kit" '[ "$(readlink "$work/ext-a/init-project")" = "$work/home-ext/.agents/skills/init-project" ]'
check "skills du kit liés à côté de ceux du home" '[ "$(readlink "$work/ext-b/grill-me")" = "$repo/.agents/skills/grill-me" ]'
check "source externe sans dossier skills : succès silencieux" 'SKILL_DIRS="$work/ext-a" "$repo/scripts/link-skills.sh" "$work/empty-home"'

[ "$failures" -eq 0 ] && echo "link-skills: tous les cas passent" || { echo "link-skills: $failures cas en échec" >&2; exit 1; }
