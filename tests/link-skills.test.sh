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

[ "$failures" -eq 0 ] && echo "link-skills: tous les cas passent" || { echo "link-skills: $failures cas en échec" >&2; exit 1; }
