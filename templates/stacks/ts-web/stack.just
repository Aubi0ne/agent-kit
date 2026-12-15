# Profil TypeScript web (étend ts) : celui de ts + React · Vite (dev, build) · oxlint react/jsx-a11y ·
# Vitest jsdom + Testing Library (composants) · Playwright (parcours réels, dans `integration`, `verify` ·
# captures `shots` pour la passe de design) · tokens CSS (docs/design/tokens.css) et contrôle hors-tokens.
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
    styles=$(printf '%s\n' {{ files }} | grep -E '\.css$' | grep -v '^canaries/' | grep -v '^docs/design/' || true)
    [ -n "{{ files }}" ] || { targets="{{ src }} $([ ! -d {{ e2e }} ] || echo {{ e2e }}) *.ts"; pages=$(ls *.html 2>/dev/null || true); styles=""; }
    [ -z "$targets" ] || {{ x }}oxlint --type-aware --fix --quiet $targets || true
    [ -z "$targets$pages$styles" ] || {{ x }}biome format --write --no-errors-on-unmatched $targets $pages $styles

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

# Budget de bundle du socle (AC-7) : build de production, puis plafond gzip dans
# scripts/bundle-budget.mjs. Appelé par `just check` comme étape optionnelle `contract`.
# Sans SPA à builder (index.html ou script absent, retrofit legacy), l'étape se saute avec
# message plutôt que de rougir un legacy que le socle n'a pas à restructurer.
contract:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -f index.html ] || [ ! -f scripts/bundle-budget.mjs ]; then
      echo "contract: pas de build SPA à plafonner (index.html ou scripts/bundle-budget.mjs absent), budget sauté" >&2
      exit 0
    fi
    {{ x }}vite build --logLevel warn
    node scripts/bundle-budget.mjs

# Adapter Sentry opt-in (#289) : installe @sentry/browser épinglé, copie l'adapter et son test
# de conformité inertes (sentry-adapter/) dans src/, branche le port report() sur le DSN
# VITE_SENTRY_DSN (mode erreurs seulement). `just observe-sentry remove` défait l'installation.
# Sans cette recette, aucun import ni dépendance Sentry n'existe dans le projet.
observe-sentry mode="install":
    @node scripts/observe-sentry.mjs {{ mode }}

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

# Captures pour la passe de design (#150, #296) : écrans du gabarit en clair et en sombre
# (e2e/shots.spec.ts, viewport déclaré là), PNG déterministes dans $SHOTS_DIR — que la Cage
# pose à /run/evidence/shots et récolte — ou `shots/` par défaut (hors git). Jamais dans `just check`.
shots:
    #!/usr/bin/env bash
    set -euo pipefail
    dir="${SHOTS_DIR:-shots}"
    mkdir -p "$dir"
    PLAYWRIGHT_PORT=$(just _free-port) SHOTS_DIR="$dir" {{ x }}playwright test {{ e2e }}/shots.spec.ts
    test -s "$dir/accueil-light.png"
    test -s "$dir/accueil-dark.png"

# Monte le plancher de mutation des fichiers mutés au score atteint (jamais de baisse).
mutate-raise *files:
    @just _mutate raise-subset {{ files }}

# Mutation testing incrémental (StrykerJS) : fichiers modifiés (ou donnés, ou --all), et plancher.
mutate *files:
    @just _mutate check-subset {{ files }}

_mutate action *files:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(just _mutate-targets {{ files }})
    if [ -z "$targets" ]; then
      [ "{{ action }}" != check-subset ] || printf '' | ./scripts/ratchet.sh floor check-subset mutation-floor.tsv
      echo "mutate: aucun fichier source à muter" >&2
      exit 0
    fi
    rm -rf reports/mutation
    list=$(printf '%s\n' "$targets" | paste -sd, -)
    {{ x }}stryker run --mutate "$list"
    just _mutate-report | ./scripts/ratchet.sh floor {{ action }} mutation-floor.tsv

# Cibles source à muter : --all, fichiers donnés, ou modifiés vs base ; un test cible ses imports.
_mutate-targets *files:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "{{ files }}" ]; then
      inputs=$(printf '%s\n' {{ files }})
    else
      inputs=$(./scripts/changed-files.sh 2>/dev/null || true)
    fi
    MUTATE_INPUT="$inputs" node - "{{ src }}" <<'EOF'
    const fs = require("node:fs");
    const path = require("node:path");
    const roots = (process.argv[2] ?? "").trim().split(/\s+/).filter(Boolean).map((r) => path.posix.normalize(r).replace(/\/+$/, "") || ".");
    const lines = (process.env.MUTATE_INPUT ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) process.exit(0);

    const posix = (p) => p.split(path.sep).join("/");
    const inRoot = (p, root) => (root === "." ? !p.startsWith("../") && p !== ".." : p === root || p.startsWith(`${root}/`));
    const inSrc = (p) => roots.some((root) => inRoot(p, root));
    const isTest = (p) => /(\.(test|spec|contract)\.[cm]?[jt]sx?$)|(^|\/)(tests?|__tests__)\//.test(p);
    const isSource = (p) =>
      /\.[cm]?[jt]sx?$/.test(p) &&
      !/\.d\.[cm]?ts$/.test(p) &&
      !isTest(p) &&
      inSrc(p) &&
      fs.existsSync(p) &&
      fs.statSync(p).isFile();

    const walk = (dir, out = []) => {
      if (!fs.existsSync(dir)) return out;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".git", ".stryker-tmp", "coverage", "dist", "reports"].includes(ent.name)) continue;
        const next = posix(path.posix.join(dir, ent.name));
        if (ent.isDirectory()) walk(next, out);
        else if (isSource(next)) out.push(next);
      }
      return out;
    };

    if (lines.length === 1 && lines[0] === "--all") {
      const all = new Set();
      for (const root of roots) for (const f of walk(root)) all.add(f);
      for (const f of [...all].sort()) console.log(f);
      process.exit(0);
    }

    const resolveRel = (fromFile, spec) => {
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
      const cands = [base];
      if (/\.[cm]?jsx?$/.test(base)) {
        cands.push(base.replace(/\.([cm]?)js(x?)$/, ".$1ts$2"), base.replace(/\.jsx?$/, ".tsx"));
      }
      for (const ext of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx"]) cands.push(`${base}${ext}`);
      for (const ext of [".ts", ".tsx", ".mts", ".js", ".jsx"]) cands.push(`${base}/index${ext}`);
      return cands.find((c) => isSource(c));
    };

    const targets = new Set();
    for (const raw of lines) {
      const p = posix(path.posix.normalize(raw));
      if (isSource(p)) {
        targets.add(p);
        continue;
      }
      if (isTest(p) && /\.[cm]?[jt]sx?$/.test(p) && fs.existsSync(p) && fs.statSync(p).isFile()) {
        const text = fs.readFileSync(p, "utf8");
        const re = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["'](\.[^"']+)["']|import\s*\(\s*["'](\.[^"']+)["']\s*\)|require\s*\(\s*["'](\.[^"']+)["']\s*\)/g;
        for (const m of text.matchAll(re)) {
          const hit = resolveRel(p, m[1] || m[2] || m[3]);
          if (hit) targets.add(hit);
        }
        const stem = p.replace(/\.(test|spec|contract)\.[cm]?[jt]sx?$/, "");
        if (stem !== p) {
          for (const ext of [".ts", ".tsx", ".js", ".jsx"]) {
            if (isSource(`${stem}${ext}`)) targets.add(`${stem}${ext}`);
          }
        }
      }
    }
    for (const f of [...targets].sort()) console.log(f);
    EOF

_mutate-report:
    @[ ! -f reports/mutation/mutation.json ] || node -e 'const r = JSON.parse(require("node:fs").readFileSync("reports/mutation/mutation.json", "utf8")); const det = new Set(["Killed", "Timeout"]), undet = new Set(["Survived", "NoCoverage"]); for (const [f, info] of Object.entries(r.files ?? {}).sort()) { let d = 0, u = 0; for (const m of info.mutants ?? []) { if (det.has(m.status)) d++; else if (undet.has(m.status)) u++; } if (d + u > 0) console.log(`${f}\t${(100 * d / (d + u)).toFixed(2)}`); }'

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
# base ; le code, la config, les pages (*.html, format seulement) et les feuilles (*.css du code,
# format seulement ; docs/design/tokens.css en est exempt : ses valeurs [TODO: CUSTOMIZE] ne se
# formatent pas) sinon.
_targets scope="lint":
    #!/usr/bin/env bash
    set -euo pipefail
    files=${CHANGED_FILES:-}
    if [ -z "$files" ] && [ "{{ scope }}" = format ] && [ "{{ format_scope }}" = changed ]; then
      files=$(./scripts/changed-files.sh 2>/dev/null || true)
      [ -n "$files" ] || exit 0
    fi
    ext='\.[cm]?[jt]sx?$'
    [ "{{ scope }}" != format ] || ext='(\.[cm]?[jt]sx?|\.html|\.css)$'
    if [ -z "$files" ]; then
      echo "{{ src }} $([ ! -d {{ e2e }} ] || echo {{ e2e }}) *.ts $([ "{{ scope }}" != format ] || ls *.html 2>/dev/null || true)"
      exit 0
    fi
    printf '%s\n' "$files" | grep -E "$ext" | grep -v '^canaries/' | grep -v '^scripts/recipes/' | grep -v '^docs/design/' | grep -v -E '^scripts/[^/]+\.mjs$' | while read -r f; do [ ! -f "$f" ] || printf '%s ' "$f"; done || true

# Rapport « clé<TAB>règle » : oxlint (fichiers ciblés), dependency-cruiser, knip (projet entier)
# et contrôle hors-tokens (scripts/check-tokens.mjs sur le code livré).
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
    node scripts/check-tokens.mjs {{ src }}

_types-report:
    @{ {{ x }}tsc --noEmit --pretty false || [ $? -le 2 ]; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const l of s.split("\n")) { const m = /^(?:(.+?)\(\d+,\d+\): )?error (TS\d+)/.exec(l); if (m) console.log(`${m[1] ?? "-"}\t${m[2]}`); } });'

_coverage-report:
    @[ ! -f coverage/coverage-summary.json ] || node -e 'const t = JSON.parse(require("node:fs").readFileSync("coverage/coverage-summary.json", "utf8")).total; console.log(`lines\t${t.lines.pct}`); if (t.branches.total) console.log(`branches\t${t.branches.pct}`);'
