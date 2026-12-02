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

_types-report:
    @{ {{ x }}tsc --noEmit --pretty false || [ $? -le 2 ]; } \
      | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { for (const l of s.split("\n")) { const m = /^(?:(.+?)\(\d+,\d+\): )?error (TS\d+)/.exec(l); if (m) console.log(`${m[1] ?? "-"}\t${m[2]}`); } });'

_coverage-report:
    @[ ! -f coverage/coverage-summary.json ] || node -e 'const t = JSON.parse(require("node:fs").readFileSync("coverage/coverage-summary.json", "utf8")).total; console.log(`lines\t${t.lines.pct}`); if (t.branches.total) console.log(`branches\t${t.branches.pct}`);'
