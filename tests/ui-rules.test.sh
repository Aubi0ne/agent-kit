#!/usr/bin/env bash
# Preuve rapide (sans réseau) de composition des règles UI/UX du profil ts-web : fichiers posés,
# pointeur conditionnel et non-fuite hors ts-web. Le format, la sévérité et les budgets sont
# vérifiés par tests/guardrails.test.mjs ; les suites complètes restent stacks.test.sh et retrofit.test.sh.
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
if [ -f "$work/web/docs/agents/ui-rules.md" ] \
  && [ -f "$work/web/docs/agents/ui-references/consensus-interaction.md" ] \
  && [ -f "$work/web/docs/agents/ui-references/ab-witness.md" ] \
  && [ "$(grep -cF -- "$pointer" "$work/web/AGENTS.md")" -eq 1 ] \
  && ! grep -q '>>> ui-rules' "$work/web/AGENTS.md"; then
  ok "ts-web : fichiers et références posés, pointeur unique, marqueurs retirés"
else ko "ts-web compose"; fi

if [ "$(grep -F 'docs/design/DESIGN.md' "$work/web/AGENTS.md" | grep -cF 'docs/agents/design-review.md')" -eq 1 ] \
  && [ "$(wc -l <"$work/web/AGENTS.md")" -le 119 ] \
  && ! grep -q '>>> design' "$work/web/AGENTS.md"; then
  ok "ts-web : pointeur design en une ligne (DESIGN.md + grille), marqueurs retirés, AGENTS.md ≤ 119 lignes"
else ko "pointeur design ts-web"; fi

if ! grep -q 'docs/agents/ui-rules.md' "$repo/templates/stacks/ts-web/.example-files" \
  && ! grep -q 'docs/agents/ui-references/' "$repo/templates/stacks/ts-web/.example-files"; then
  ok "hors .example-files (posé aussi en retrofit)"
else ko ".example-files"; fi

"$repo/scripts/compose.sh" --retrofit ts-web "$work/legacy" >/dev/null 2>&1
if [ -f "$work/legacy/docs/agents/ui-rules.md" ] \
  && [ -f "$work/legacy/docs/agents/ui-references/consensus-interaction.md" ] \
  && [ -f "$work/legacy/docs/agents/ui-references/ab-witness.md" ] \
  && grep -qF -- "$pointer" "$work/legacy/AGENTS.md"; then
  ok "retrofit ts-web : fichiers, références et pointeur posés"
else ko "retrofit ts-web"; fi

if grep -F 'docs/design/DESIGN.md' "$work/legacy/AGENTS.md" | grep -qF 'docs/agents/design-review.md'; then
  ok "retrofit ts-web : pointeur design en une ligne posé avec DESIGN.md"
else ko "pointeur design en retrofit"; fi

"$repo/scripts/compose.sh" ts "$work/ts" >/dev/null 2>&1
if [ ! -e "$work/ts/docs/agents/ui-rules.md" ] \
  && [ ! -e "$work/ts/docs/agents/ui-references" ] \
  && ! grep -q 'docs/agents/ui-rules.md' "$work/ts/AGENTS.md"; then
  ok "hors ts-web : ni fichier ni référence ni pointeur"
else ko "fuite hors ts-web"; fi

if ! grep -q 'docs/design/DESIGN.md' "$work/ts/AGENTS.md" \
  && ! grep -q 'docs/agents/design-review.md' "$work/ts/AGENTS.md"; then
  ok "hors ts-web : aucun pointeur design"
else ko "fuite du pointeur design"; fi

[ "$failures" -eq 0 ] && echo "ui-rules : tous les cas passent" || { echo "ui-rules : $failures cas en échec" >&2; exit 1; }
