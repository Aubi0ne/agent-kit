#!/usr/bin/env bash
# Preuve comportementale de scripts/link-global-rules.sh sur des emplacements utilisateur jetables.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
check() { if eval "$2"; then printf 'ok   %s\n' "$1"; else printf 'FAIL %s\n' "$1"; failures=$((failures + 1)); fi; }

mkdir -p "$work/home/global" "$work/claude" "$work/other"
printf '# Règles globales\n' > "$work/home/global/AGENTS.md"
printf 'fichier réel\n' > "$work/claude/CLAUDE.md"
printf 'ailleurs\n' > "$work/elsewhere.md"
ln -s "$work/elsewhere.md" "$work/other/AGENTS.md"

targets="$work/claude/CLAUDE.md $work/other/AGENTS.md $work/codex/AGENTS.md"
GLOBAL_RULE_TARGETS="$targets" "$repo/scripts/link-global-rules.sh" "$work/home/global/AGENTS.md" >"$work/out" 2>&1

expected=$(realpath "$work/home/global/AGENTS.md")
check "crée le dossier parent et lie la cible absente" '[ -L "$work/codex/AGENTS.md" ] && [ "$(readlink "$work/codex/AGENTS.md")" = "$expected" ]'
check "fichier réel existant jamais écrasé" '[ ! -L "$work/claude/CLAUDE.md" ] && [ "$(cat "$work/claude/CLAUDE.md")" = "fichier réel" ]'
check "lien vers ailleurs jamais écrasé" '[ "$(readlink "$work/other/AGENTS.md")" = "$work/elsewhere.md" ]'

GLOBAL_RULE_TARGETS="$targets" "$repo/scripts/link-global-rules.sh" "$work/home/global/AGENTS.md" >"$work/out2" 2>&1
check "idempotent" '[ -L "$work/codex/AGENTS.md" ] && [ "$(readlink "$work/codex/AGENTS.md")" = "$expected" ]'
check "source absente refusée" '! "$repo/scripts/link-global-rules.sh" "$work/absent.md" >/dev/null 2>&1'

[ "$failures" -eq 0 ] && echo "link-global-rules: tous les cas passent" || { echo "link-global-rules: $failures cas en échec" >&2; exit 1; }
