# Profil TypeScript web (étend ts) : celui de ts + React · Vite (dev, build) · oxlint react/jsx-a11y ·
# Vitest jsdom + Testing Library (composants) · Playwright (parcours réels, dans `integration` et `verify`).
# Protégé par le guard.
# Tout contrôle passe par le ratchet (scripts/ratchet.sh) : lint, frontières et code mort dans
# lint-baseline.tsv, types dans typecheck-baseline.tsv, couverture dans coverage-floor.tsv.
# La dette enregistrée peut baisser, jamais monter. lint et unit se limitent à $CHANGED_FILES s'il est défini.

# ── À adapter dans un dépôt existant (retrofit) ──────────────────────────────────
src := "src"           # dossier du code (dependency-cruiser, cibles du lint et du format)
e2e := "e2e"           # tests navigateur (Playwright), lintés comme le code
format_scope := "all"  # "changed" : format vérifié sur les seuls fichiers modifiés (legacy non reformaté)

x := "node_modules/.bin/"

# CI (toutes forges) : installation verrouillée des dépendances, puis Chromium pour les parcours
# Playwright (paquets système compris : root, ou sudo sans mot de passe, requis).
ci-setup:
    pnpm install --frozen-lockfile
    [ ! -d {{ e2e }} ] || {{ x }}playwright install --with-deps chromium

# Corrections automatiques des fichiers donnés (tout le code sinon). Lancé par le pre-commit.
fix *files:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(printf '%s\n' {{ files }} | grep -E '\.[cm]?[jt]sx?$' | grep -v '^canaries/' | grep -v '^scripts/recipes/' | grep -v -E '^scripts/[^/]+\.mjs$' || true)
    pages=$(printf '%s\n' {{ files }} | grep -E '\.html$' | grep -v '^canaries/' || true)
    [ -n "{{ files }}" ] || { targets="{{ src }} $([ ! -d {{ e2e }} ] || echo {{ e2e }}) *.ts"; pages=$(ls *.html 2>/dev/null || true); }
    [ -z "$targets" ] || {{ x }}oxlint --type-aware --fix --quiet $targets || true
    [ -z "$targets$pages" ] || {{ x }}biome format --write --no-errors-on-unmatched $targets $pages

lint:
    #!/usr/bin/env bash
    set -euo pipefail
    just _lint-report | ./scripts/ratchet.sh debt check lint-baseline.tsv
    targets=$(just _targets format)
    [ -z "$targets" ] || {{ x }}biome format --no-errors-on-unmatched $targets

typecheck:
    @just _types-report | ./scripts/ratchet.sh debt check typecheck-baseline.tsv

unit:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "${CHANGED_FILES:-}" ]; then
      {{ x }}vitest run --project unit --changed "$CHANGED_BASE" --passWithNoTests
      exit 0
    fi
    rm -rf coverage
    {{ x }}vitest run --project unit --coverage --passWithNoTests
    just _coverage-report | ./scripts/ratchet.sh floor check coverage-floor.tsv

# Tests d'intégration Vitest, puis parcours Playwright sur le build de production (s'il y a un e2e/).
integration:
    #!/usr/bin/env bash
    set -euo pipefail
    {{ x }}vitest run --project integration --passWithNoTests
    [ ! -d {{ e2e }} ] || PLAYWRIGHT_PORT=$(just _free-port) {{ x }}playwright test

# Contrats contre les vrais services ou leurs sandbox (STD-037, projet Vitest `live`) : hors `check`
# et `test`, à lancer à la main ou en CI planifiée avec les variables du service. Échoue sans elles.
integration-live:
    @{{ x }}vitest run --project live --passWithNoTests

# Serveur de développement (rechargement à chaud).
dev:
    @{{ x }}vite

# [TODO: CUSTOMIZE] scénario réel de .agents/skills/verify/SKILL.md ; celui-ci joue les parcours e2e/
# sur le build de production et dépose journal et capture d'écran dans VERIFY_ARTIFACTS_DIR.
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    dir=$(realpath -m "${VERIFY_ARTIFACTS_DIR:-/tmp/verify}")
    mkdir -p "$dir"
    PLAYWRIGHT_PORT=$(just _free-port) VERIFY_ARTIFACTS_DIR="$dir" {{ x }}playwright test --output "$dir/playwright" 2>&1 | tee "$dir/scenario.log"
    [ -s "$dir/accueil.png" ]

# Monte le plancher de couverture au niveau atteint (jamais de baisse).
coverage-raise:
    @rm -rf coverage
    @{{ x }}vitest run --project unit --coverage --passWithNoTests
    @just _coverage-report | ./scripts/ratchet.sh floor raise coverage-floor.tsv

# Abaisse les baselines de dette au niveau atteint (jamais de hausse).
debt-update:
    @just _lint-report | ./scripts/ratchet.sh debt update lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt update typecheck-baseline.tsv

# Retrofit : enregistre la dette existante. Décision humaine (commit avec ALLOW_GUARD_CHANGES=1).
debt-init:
    @just _lint-report | ./scripts/ratchet.sh debt init lint-baseline.tsv
    @just _types-report | ./scripts/ratchet.sh debt init typecheck-baseline.tsv

# Port TCP libre sur 127.0.0.1 : chaque lancement Playwright a son propre `vite preview`
# (worktrees en parallèle, jamais un serveur d'un autre build réutilisé).
_free-port:
    @node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })'

# Fichiers ciblés : $CHANGED_FILES s'il est défini (hors canaries/ et recettes livrées
# scripts/recipes/) ; pour le format avec format_scope=changed, les fichiers modifiés depuis la
# base ; le code, la config et les pages (*.html, format seulement) sinon.
_targets scope="lint":
    #!/usr/bin/env bash
    set -euo pipefail
    files=${CHANGED_FILES:-}
    if [ -z "$files" ] && [ "{{ scope }}" = format ] && [ "{{ format_scope }}" = changed ]; then
      files=$(./scripts/changed-files.sh 2>/dev/null || true)
      [ -n "$files" ] || exit 0
    fi
    ext='\.[cm]?[jt]sx?$'
    [ "{{ scope }}" != format ] || ext='(\.[cm]?[jt]sx?|\.html)$'
    if [ -z "$files" ]; then
      echo "{{ src }} $([ ! -d {{ e2e }} ] || echo {{ e2e }}) *.ts $([ "{{ scope }}" != format ] || ls *.html 2>/dev/null || true)"
      exit 0
    fi
    printf '%s\n' "$files" | grep -E "$ext" | grep -v '^canaries/' | grep -v '^scripts/recipes/' | grep -v -E '^scripts/[^/]+\.mjs$' | while read -r f; do [ ! -f "$f" ] || printf '%s ' "$f"; done || true

# Rapport « clé<TAB>règle » : oxlint (fichiers ciblés), dependency-cruiser et knip (projet entier).
# Une sortie JSON illisible (outil absent ou planté) fait échouer le rapport : jamais de faux vert.
_lint-report:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(just _targets)
    if [ -n "$targets" ]; then
      { {{ x }}oxlint --type-aware --format json $targets || [ $? -eq 1 ]; } \
        | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const d of JSON.parse(s).diagnostics) console.log(`${d.filename}\t${d.code}`); });'
    fi
    { {{ x }}depcruise {{ src }} --config .dependency-cruiser.cjs --output-type json || true; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const v of JSON.parse(s).summary.violations) console.log(`${v.from} -> ${v.to}\tdepcruise:${v.rule.name}`); });'
    { {{ x }}knip --no-progress --reporter json || true; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const i of JSON.parse(s).issues) for (const [kind, items] of Object.entries(i)) if (Array.isArray(items)) for (const it of items) console.log(`${i.file}\tknip:${kind}:${it.name ?? it}`); });'

_types-report:
    @{ {{ x }}tsc --noEmit --pretty false || [ $? -le 2 ]; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const l of s.split("\n")) { const m = /^(?:(.+?)\(\d+,\d+\): )?error (TS\d+)/.exec(l); if (m) console.log(`${m[1] ?? "-"}\t${m[2]}`); } });'

_coverage-report:
    @[ ! -f coverage/coverage-summary.json ] || node -e 'const t = JSON.parse(require("node:fs").readFileSync("coverage/coverage-summary.json", "utf8")).total; console.log(`lines\t${t.lines.pct}`); if (t.branches.total) console.log(`branches\t${t.branches.pct}`);'
