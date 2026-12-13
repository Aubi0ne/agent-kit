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
  && [ "$(grep -F 'docs/design/DESIGN.md' "$work/web/AGENTS.md" | grep -cF 'docs/design/tokens.css')" -eq 1 ] \
  && [ "$(grep -F 'docs/design/DESIGN.md' "$work/web/AGENTS.md" | grep -cF 'src/ui/README.md')" -eq 1 ] \
  && [ "$(wc -l <"$work/web/AGENTS.md")" -le 119 ] \
  && ! grep -q '>>> design' "$work/web/AGENTS.md"; then
  ok "ts-web : pointeur design en une ligne (DESIGN.md, tokens.css, index src/ui/, grille), marqueurs retirés, AGENTS.md ≤ 119 lignes"
else ko "pointeur design ts-web"; fi

# ── Recette shots (#296 AC-1) : recette just, captures clair/sombre, contrat cohérent ──
if grep -q '^shots:' "$work/web/stack.just" \
  && grep -q 'e2e/shots\.spec\.ts' "$work/web/stack.just" \
  && [ -f "$work/web/e2e/shots.spec.ts" ] \
  && grep -q 'SHOTS_DIR' "$work/web/e2e/shots.spec.ts" \
  && grep -q 'accueil-light\.png' "$work/web/e2e/shots.spec.ts" \
  && grep -q 'accueil-dark\.png' "$work/web/e2e/shots.spec.ts"; then
  ok "recette shots : la recette just et les captures clair/sombre sont posées"
else ko "recette shots"; fi

if node - "$work/web/harness.json" >"$work/out" 2>&1 <<'EOF'
const fs = require("node:fs");
const h = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const errors = [];
if (h.shots?.kind !== "recipe") errors.push("shots.kind");
if (h.shots?.run !== "shots") errors.push("shots.run");
if (!Array.isArray(h.shots?.uiPaths) || h.shots.uiPaths.length === 0) errors.push("shots.uiPaths vide");
for (const glob of h.shots?.uiPaths ?? [])
  if (typeof glob !== "string" || glob.trim() === "") errors.push("shots.uiPaths entrée vide");
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
EOF
then ok "harness.json ts-web : shots recipe déclaré avec uiPaths"
else ko "harness.json ts-web (shots)"; fi

if (cd "$work/web" && node "$repo/scripts/check-contract.mjs" . >"$work/out" 2>&1) \
  && ! grep -q 'shots\.uiPaths' "$work/out"; then
  ok "harness.json ts-web : just check-contract vert, sans warning uiPaths"
else ko "check-contract ts-web"; sed 's/^/     /' "$work/out"; fi

# ── Tokens exécutables (#296 AC-2) : TODO, aucune valeur imposée, contrôle mordant ──
tokens="$work/web/docs/design/tokens.css"
if [ -f "$tokens" ] \
  && grep -q '\[TODO: CUSTOMIZE\]' "$tokens" \
  && grep -q -- '--color-' "$tokens" \
  && grep -q -- '--radius-' "$tokens" \
  && grep -q -- '--spacing-' "$tokens" \
  && ! grep -Eq '#[0-9a-fA-F]{3,8}\b|[0-9]+(\.[0-9]+)?(px|rem|em)\b' "$tokens"; then
  ok "tokens.css : familles couleur/rayon/espacement en [TODO: CUSTOMIZE], aucune valeur littérale"
else ko "tokens.css"; fi

# Régressions R1-4/R2-1/R2-2, cumulées (STD-034) : un cas camelCase isolé par famille en TSX
# (borderRadius, marginTop/paddingLeft numérique, backgroundColor nommé), un cas hex en TSX
# et le cas CSS complet (hex, border-radius, margin) — chacun doit sortir sa règle.
printf 'export function CanaryRadius() {\n  return <p style={{ borderRadius: "12px" }}>x</p>;\n}\n' \
  >"$work/web/src/app/CanaryRadius.tsx"
printf 'export function CanarySpacing() {\n  return <p style={{ marginTop: "13px", paddingLeft: 8 }}>x</p>;\n}\n' \
  >"$work/web/src/app/CanarySpacing.tsx"
printf 'export function CanaryColor() {\n  return <p style={{ backgroundColor: "red" }}>x</p>;\n}\n' \
  >"$work/web/src/app/CanaryColor.tsx"
printf 'export function CanaryHex() {\n  return <p style={{ color: "#ff0000" }}>x</p>;\n}\n' \
  >"$work/web/src/app/CanaryHex.tsx"
printf '.canary { background-color: #00ff00; border-radius: 9px; margin: 7px; }\n' >"$work/web/src/app/canary-tokens.css"
tokens_out=$(node "$work/web/scripts/check-tokens.mjs" "$work/web/src" 2>&1 || true)
rm -f "$work/web/src/app/CanaryRadius.tsx" "$work/web/src/app/CanarySpacing.tsx" "$work/web/src/app/CanaryColor.tsx" \
  "$work/web/src/app/CanaryHex.tsx" "$work/web/src/app/canary-tokens.css"
tokens_clean=$(node "$work/web/scripts/check-tokens.mjs" "$work/web/src" 2>&1 || true)
if printf '%s' "$tokens_out" | grep -q 'CanaryRadius\.tsx.*no-hardcoded-radius' \
  && printf '%s' "$tokens_out" | grep -q 'CanarySpacing\.tsx.*no-hardcoded-spacing' \
  && printf '%s' "$tokens_out" | grep -q 'CanaryColor\.tsx.*no-hardcoded-color' \
  && printf '%s' "$tokens_out" | grep -q 'CanaryHex\.tsx.*no-hardcoded-color' \
  && printf '%s' "$tokens_out" | grep -q 'canary-tokens\.css.*no-hardcoded-color' \
  && printf '%s' "$tokens_out" | grep -q 'canary-tokens\.css.*no-hardcoded-radius' \
  && printf '%s' "$tokens_out" | grep -q 'canary-tokens\.css.*no-hardcoded-spacing' \
  && [ -z "$tokens_clean" ] \
  && grep -q 'check-tokens\.mjs' "$work/web/stack.just"; then
  ok "contrôle hors-tokens : couleur, rayon et espacement littéraux refusés dans src/, propre sinon, branché dans stack.just"
else ko "contrôle hors-tokens"; printf '%s\n' "$tokens_out" >&2; fi

# ── Composants partagés (#296 AC-3, AC-4) : src/ui/, index, CSS dans les cibles, exemples ──
if [ -f "$work/web/src/ui/README.md" ] \
  && grep -Eq '^\|[[:space:]]*Nom[[:space:]]*\|[[:space:]]*Rôle' "$work/web/src/ui/README.md" \
  && grep -q 'TextField' "$work/web/src/ui/README.md" \
  && ls "$work/web/src/ui/"*.tsx >/dev/null 2>&1 \
  && ls "$work/web/src/ui/"*.css >/dev/null 2>&1 \
  && grep -q 'ui-may-not-depend-on-app' "$repo/templates/stacks/ts/.dependency-cruiser.cjs" \
  && [ -f "$repo/templates/stacks/ts-web/canaries/hardcoded-token-color/expect" ] \
  && [ -f "$repo/templates/stacks/ts-web/canaries/hardcoded-token-hex/expect" ] \
  && [ -f "$repo/templates/stacks/ts-web/canaries/hardcoded-token-css/expect" ] \
  && [ -f "$repo/templates/stacks/ts-web/canaries/hardcoded-token-radius/expect" ] \
  && [ -f "$repo/templates/stacks/ts-web/canaries/hardcoded-token-spacing/expect" ] \
  && [ -f "$repo/templates/stacks/ts-web/canaries/ui-boundary/expect" ]; then
  ok "src/ui/ : composant et son CSS posés, index nom → rôle, frontière dependency-cruiser, canaries"
else ko "src/ui/ (AC-3/AC-4)"; fi

if grep -q '\\\.css' "$work/web/stack.just" \
  && grep -qx 'src/ui/' "$repo/templates/stacks/ts-web/.example-files" \
  && grep -q 'hardcoded-token' "$repo/templates/stacks/ts-web/.example-files" \
  && grep -q 'ui-boundary' "$repo/templates/stacks/ts-web/.example-files" \
  && ! grep -q 'tokens\.css' "$repo/templates/stacks/ts-web/.example-files" \
  && ! grep -q 'check-tokens' "$repo/templates/stacks/ts-web/.example-files"; then
  ok ".css et src/ui/ pris en compte (stack.just, .example-files) ; tokens et contrôle posés en retrofit"
else ko ".css/src/ui dans stack.just et .example-files"; fi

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

if [ -f "$work/legacy/docs/design/tokens.css" ] \
  && [ -f "$work/legacy/scripts/check-tokens.mjs" ] \
  && grep -q '^shots:' "$work/legacy/stack.just" \
  && [ ! -e "$work/legacy/src/ui" ] \
  && [ ! -e "$work/legacy/e2e/shots.spec.ts" ]; then
  ok "retrofit ts-web : tokens, contrôle et recette shots posés, exemples src/ui/ et e2e/ retirés"
else ko "retrofit ts-web (tokens/shots/src/ui)"; fi

"$repo/scripts/compose.sh" ts "$work/ts" >/dev/null 2>&1
if [ ! -e "$work/ts/docs/agents/ui-rules.md" ] \
  && [ ! -e "$work/ts/docs/agents/ui-references" ] \
  && [ ! -e "$work/ts/docs/design/tokens.css" ] \
  && [ ! -e "$work/ts/src/ui" ] \
  && [ ! -e "$work/ts/harness.json" ] \
  && ! grep -q 'docs/agents/ui-rules.md' "$work/ts/AGENTS.md"; then
  ok "hors ts-web : ni fichier ni référence ni pointeur, ni tokens ni src/ui ni harness shots"
else ko "fuite hors ts-web"; fi

if ! grep -q 'docs/design/DESIGN.md' "$work/ts/AGENTS.md" \
  && ! grep -q 'docs/agents/design-review.md' "$work/ts/AGENTS.md"; then
  ok "hors ts-web : aucun pointeur design"
else ko "fuite du pointeur design"; fi

[ "$failures" -eq 0 ] && echo "ui-rules : tous les cas passent" || { echo "ui-rules : $failures cas en échec" >&2; exit 1; }
