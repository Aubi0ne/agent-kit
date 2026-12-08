# Profil TypeScript Effect (étend ts), EXPÉRIMENTAL : celui de ts + Effect 4 de bout en bout. Serveur
# Effect HttpApi (Node), page Effect UI (Vite ; preview, installé depuis pkg.pr.new), un seul contrat
# typé entre les deux ; tests @effect/vitest, Story et Scene. Protégé par le guard.
# Tout contrôle passe par le ratchet (scripts/ratchet.sh) : lint, frontières et code mort dans
# lint-baseline.tsv, types dans typecheck-baseline.tsv, couverture dans coverage-floor.tsv.
# La dette enregistrée peut baisser, jamais monter. lint et unit se limitent à $CHANGED_FILES s'il est défini.

# ── À adapter dans un dépôt existant (retrofit) ──────────────────────────────────
src := "src"           # dossier du code (dependency-cruiser, cibles du lint et du format)
format_scope := "all"  # "changed" : format vérifié sur les seuls fichiers modifiés (legacy non reformaté)

x := "node_modules/.bin/"

# CI (toutes forges) : installation verrouillée des dépendances, après la toolchain.
ci-setup:
    pnpm install --frozen-lockfile

# Corrections automatiques des fichiers donnés (tout le code sinon). Lancé par le pre-commit.
fix *files:
    #!/usr/bin/env bash
    set -euo pipefail
    targets=$(printf '%s\n' {{ files }} | grep -E '\.[cm]?[jt]sx?$' | grep -v '^canaries/' | grep -v '^scripts/recipes/' | grep -v -E '^scripts/[^/]+\.mjs$' || true)
    [ -n "{{ files }}" ] || targets='{{ src }} *.ts'
    [ -n "$targets" ] || exit 0
    {{ x }}oxlint --type-aware --fix --quiet $targets || true
    {{ x }}biome format --write --no-errors-on-unmatched $targets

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

integration:
    @{{ x }}vitest run --project integration --passWithNoTests

# Contrats contre les vrais services ou leurs sandbox (STD-037, projet Vitest `live`) : hors `check`
# et `test`, à lancer à la main ou en CI planifiée avec les variables du service. Échoue sans elles.
integration-live:
    @{{ x }}vitest run --project live --passWithNoTests

# Serveur Effect (rechargé à chaque modification) et page Vite qui relaie /api vers lui.
# Un seul port d'API (API_PORT, défaut 3001) pour le serveur et le relais ; Ctrl-C arrête les deux.
dev:
    #!/usr/bin/env bash
    set -euo pipefail
    port=${API_PORT:-3001}
    PORT=$port node --watch {{ src }}/server/main.ts & server=$!
    API_PORT=$port {{ x }}vite & page=$!
    trap 'kill "$server" "$page" 2>/dev/null || true; wait 2>/dev/null || true' EXIT INT TERM
    wait -n

# [TODO: CUSTOMIZE] scénario réel de .agents/skills/verify/SKILL.md ; celui-ci démarre le vrai serveur,
# interroge l'API par HTTP (succès et erreur typée), puis construit la page.
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    dir=$(realpath -m "${VERIFY_ARTIFACTS_DIR:-/tmp/verify}")
    mkdir -p "$dir"
    port=$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
    PORT=$port node {{ src }}/server/main.ts >"$dir/server.log" 2>&1 & server=$!
    trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true' EXIT
    ready=0
    for _ in $(seq 100); do
      kill -0 "$server" 2>/dev/null || break
      if curl -sf -o /dev/null "http://127.0.0.1:$port/api/greeting?name=x"; then ready=1; break; fi
      sleep 0.1
    done
    [ "$ready" = 1 ] || { echo "serveur injoignable sur le port $port :" >&2; cat "$dir/server.log" >&2; exit 1; }
    {
      curl -sS -w ' %{http_code}' "http://127.0.0.1:$port/api/greeting?name=Ada"; echo
      curl -sS -w ' %{http_code}' "http://127.0.0.1:$port/api/greeting?name=$(printf 'x%.0s' $(seq 41))"; echo
    } | tee "$dir/scenario.log"
    grep -q '"message":"Bonjour, Ada !"} 200$' "$dir/scenario.log"
    grep -q '"_tag":"NameTooLong".* 422$' "$dir/scenario.log"
    {{ x }}vite build --logLevel warn --emptyOutDir --outDir "$dir/dist"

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

# Fichiers ciblés : $CHANGED_FILES s'il est défini (hors canaries/ et recettes livrées
# scripts/recipes/) ; pour le format avec format_scope=changed, les fichiers modifiés depuis la
# base ; le code et la config sinon.
_targets scope="lint":
    #!/usr/bin/env bash
    set -euo pipefail
    files=${CHANGED_FILES:-}
    if [ -z "$files" ] && [ "{{ scope }}" = format ] && [ "{{ format_scope }}" = changed ]; then
      files=$(./scripts/changed-files.sh 2>/dev/null || true)
      [ -n "$files" ] || exit 0
    fi
    if [ -z "$files" ]; then echo '{{ src }} *.ts'; exit 0; fi
    printf '%s\n' "$files" | grep -E '\.[cm]?[jt]sx?$' | grep -v '^canaries/' | grep -v '^scripts/recipes/' | grep -v -E '^scripts/[^/]+\.mjs$' | while read -r f; do [ ! -f "$f" ] || printf '%s ' "$f"; done || true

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

# Types : tsc (TypeScript 7) + diagnostics Effect. Ces derniers viennent du CLI de
# @effect/language-service, qui exige TypeScript 5/6 (tsgo n'expose pas l'API du language service) :
# il tourne sur la copie `typescript6` installée en side-by-side, depuis un dossier dont le
# `node_modules/typescript` pointe dessus. Rapport « fichier<TAB>effect(règle) » pour les erreurs
# seulement, injecté dans typecheck-baseline.tsv : la dette enregistrée peut baisser, jamais monter.
_types-report:
    #!/usr/bin/env bash
    set -euo pipefail
    { {{ x }}tsc --noEmit --pretty false || [ $? -le 2 ]; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const l of s.split("\n")) { const m = /^(?:(.+?)\(\d+,\d+\): )?error (TS\d+)/.exec(l); if (m) console.log(`${m[1] ?? "-"}\t${m[2]}`); } });'
    just _effect-diagnostics

_effect-diagnostics:
    #!/usr/bin/env bash
    set -euo pipefail
    root=$PWD
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    mkdir -p "$tmp/node_modules/@effect/language-service"
    cp node_modules/@effect/language-service/cli.js node_modules/@effect/language-service/package.json \
      "$tmp/node_modules/@effect/language-service/"
    ln -s "$root/node_modules/typescript6" "$tmp/node_modules/typescript"
    status=0
    (cd "$tmp" && node node_modules/@effect/language-service/cli.js diagnostics \
      --project "$root/tsconfig.json" --format json >"$tmp/diagnostics.json") || status=$?
    if [ ! -s "$tmp/diagnostics.json" ]; then
      echo "effect-language-service : aucune sortie JSON (code $status)" >&2
      exit 1
    fi
    # Code 1 = diagnostics présents, déjà dans le JSON ; 0 = aucun. Tout autre code est un défaut.
    [ "$status" -le 1 ] || { cat "$tmp/diagnostics.json" >&2; exit "$status"; }
    node -e 'const fs = require("node:fs"); const path = require("node:path"); const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); for (const d of r.diagnostics ?? []) if (d.severity === "error") console.log(`${path.relative(process.argv[2], d.file)}\teffect(${d.name})`);' \
      "$tmp/diagnostics.json" "$root"

_coverage-report:
    @[ ! -f coverage/coverage-summary.json ] || node -e 'const t = JSON.parse(require("node:fs").readFileSync("coverage/coverage-summary.json", "utf8")).total; console.log(`lines\t${t.lines.pct}`); if (t.branches.total) console.log(`branches\t${t.branches.pct}`);'
