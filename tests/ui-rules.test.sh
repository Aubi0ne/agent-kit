#!/usr/bin/env bash
# Preuve rapide (sans réseau) des règles UI/UX du profil ts-web : fichier posé, pointeur conditionnel,
# format citable. Les suites de bout en bout restent tests/stacks.test.sh et tests/retrofit.test.sh.
set -euo pipefail
unset AGENT_GUARD_BASE ALLOW_GUARD_CHANGES AGENT_GUARD_PROTECTED_EXTRA CHANGED_FILES CHANGED_BASE

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   ui-rules : %s\n' "$1"; }
ko() { printf 'FAIL ui-rules : %s\n' "$1"; failures=$((failures + 1)); }

pointer='- Règles UI/UX (`UI-nn`, projets `ts-web`) : `docs/agents/ui-rules.md` — autorité, preuve, pièges ; seule une preuve norme ou mesure peut bloquer.'

"$repo/scripts/compose.sh" ts-web "$work/web" >"$work/out" 2>&1
rules="$work/web/docs/agents/ui-rules.md"
if [ -f "$rules" ] && [ "$(grep -cF -- "$pointer" "$work/web/AGENTS.md")" -eq 1 ] \
  && ! grep -q '>>> ui-rules' "$work/web/AGENTS.md"; then
  ok "ts-web : fichier posé, pointeur unique, marqueurs retirés"
else ko "ts-web compose"; fi

if [ "$(grep -c '^### UI-' "$rules")" -eq 13 ] \
  && [ "$(grep -c '\*\*Autorité\*\*' "$rules")" -eq 13 ] \
  && [ "$(grep -c '\*\*Preuve\*\*' "$rules")" -eq 13 ] \
  && [ "$(grep -c '\*\*Règle\*\*' "$rules")" -eq 13 ] \
  && [ "$(grep -c '\*\*Pièges\*\*' "$rules")" -eq 13 ] \
  && [ "$(grep -c '\*\*Sources\*\*' "$rules")" -eq 13 ]; then
  ok "13 règles, chacune avec autorité, preuve, règle, pièges et sources"
else ko "format des règles"; fi

if ! grep -q 'docs/agents/ui-rules.md' "$repo/templates/stacks/ts-web/.example-files"; then
  ok "hors .example-files (posé aussi en retrofit)"
else ko ".example-files"; fi

"$repo/scripts/compose.sh" --retrofit ts-web "$work/legacy" >/dev/null 2>&1
if [ -f "$work/legacy/docs/agents/ui-rules.md" ] && grep -qF -- "$pointer" "$work/legacy/AGENTS.md"; then
  ok "retrofit ts-web : fichier et pointeur posés"
else ko "retrofit ts-web"; fi

"$repo/scripts/compose.sh" ts "$work/ts" >/dev/null 2>&1
if [ ! -e "$work/ts/docs/agents/ui-rules.md" ] && ! grep -q 'docs/agents/ui-rules.md' "$work/ts/AGENTS.md"; then
  ok "hors ts-web : ni fichier ni pointeur"
else ko "fuite hors ts-web"; fi

[ "$failures" -eq 0 ] && echo "ui-rules : tous les cas passent" || { echo "ui-rules : $failures cas en échec" >&2; exit 1; }
