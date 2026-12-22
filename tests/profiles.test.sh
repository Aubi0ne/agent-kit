#!/usr/bin/env bash
# Héritage des profils (ADR 0011), sans réseau : compose.sh résout la chaîne `.extends` et ses cas
# limites, et un profil enfant ne diverge pas de son parent sur ce qu'il recopie (versions des outils,
# règles de lint, options strictes, opt-outs). Usage : profiles.test.sh
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0
ok() { printf 'ok   profils : %s\n' "$1"; }
ko() { printf 'FAIL profils : %s\n' "$1"; sed 's/^/     /' "$work/out" | tail -n 15; failures=$((failures + 1)); }

# Règles UI/UX du profil ts-web : preuve rapide de composition, sans réseau (fichier, pointeur, retrofit).
"$repo/tests/ui-rules.test.sh"

# ── Composition réelle : ts-web étend ts ──
"$repo/scripts/compose.sh" ts-web "$work/web" >"$work/out" 2>&1
if [ -f "$work/web/index.html" ] && [ -d "$work/web/canaries/boundary" ] && [ -d "$work/web/canaries/a11y" ] \
  && grep -q jsx-a11y "$work/web/.oxlintrc.json" && [ ! -e "$work/web/.extends" ] && [ ! -e "$work/web/.example-files" ]; then
  ok "ts-web : sa couche prime, celle de ts complète, ni .extends ni .example-files posés"
else ko "composition ts-web"; fi

# ── Chaîne d'approvisionnement pnpm (#280) : délai avant d'adopter une version publiée ──
# 1440 minutes (24 h) dans le profil ts, hérité par ts-web et ts-effect à la composition.
for prof in ts ts-web ts-effect; do
  "$repo/scripts/compose.sh" "$prof" "$work/minage-$prof" >"$work/out" 2>&1
  if grep -qx 'minimumReleaseAge: 1440' "$work/minage-$prof/pnpm-workspace.yaml" 2>/dev/null \
    && grep -q '^#.*minimumReleaseAge' "$work/minage-$prof/pnpm-workspace.yaml"; then
    ok "$prof : minimumReleaseAge 1440 (24 h) commenté dans le profil composé"
  else ko "minimumReleaseAge $prof"; fi
done

"$repo/scripts/compose.sh" --retrofit ts-web "$work/legacy" >"$work/out" 2>&1
if [ ! -e "$work/legacy/src" ] && [ ! -e "$work/legacy/index.html" ] && [ ! -e "$work/legacy/e2e" ] \
  && [ ! -e "$work/legacy/canaries/a11y" ] && [ ! -e "$work/legacy/canaries/boundary" ] \
  && ! ls "$work/legacy/docs/adr/0003-"* >/dev/null 2>&1 && [ -f "$work/legacy/docs/adr/0002-livraison-continue.md" ] \
  && [ -f "$work/legacy/stack.just" ]; then
  ok "ts-web --retrofit : exemples de toute la chaîne retirés, ADR du socle et recettes posées"
else ko "retrofit ts-web"; fi

# ── Contrat de design ts-web (#147) : budgets, sections, DR-n, pose en retrofit ──
design="$work/web/docs/design/DESIGN.md"
review="$work/web/docs/agents/design-review.md"
sections='Avertissements de subjectivité
Aperçu
Couleur
Typographie
Mise en page
Profondeur et surfaces
Mouvement
Iconographie
Écriture
Accessibilité
Tokens
Vérification
Règles nommées / À faire, à éviter'
if [ -f "$design" ] && [ -f "$review" ] \
  && [ "$(wc -l <"$design")" -le 150 ] && [ "$(wc -l <"$review")" -le 60 ] \
  && [ "$(grep -E '^## ' "$design" | sed -E 's/^## //')" = "$sections" ] \
  && grep -q '\[TODO: CUSTOMIZE\]' "$design" \
  && ! grep -q '^---$' "$design" && ! grep -q '```yaml' "$design" \
  && grep -q '^## Bloquant' "$review" && grep -q '^## Angles de jugement' "$review" \
  && grep -Eq 'DR-[0-9]+' "$review" && grep -qi 'clair' "$review" && grep -qi 'sombre' "$review"; then
  ok "contrat de design : DESIGN.md ≤ 150 lignes, sections attendues, marqueurs, sans YAML ; grille ≤ 60 lignes avec DR-n et captures clair/sombre"
else ko "contrat de design"; fi
if [ -f "$work/legacy/docs/design/DESIGN.md" ] && [ -f "$work/legacy/docs/agents/design-review.md" ] \
  && ! grep -q 'docs/design/DESIGN.md\|docs/agents/design-review.md' "$repo/templates/stacks/ts-web/.example-files"; then
  ok "ts-web --retrofit : DESIGN.md et grille posés, hors .example-files"
else ko "contrat de design en retrofit"; fi

# ── Cas limites, sur une copie du kit avec des profils factices ──
kit="$work/kit"
mkdir -p "$kit/scripts" && cp "$repo/scripts/compose.sh" "$kit/scripts/" && cp -r "$repo/templates" "$kit/"
stacks="$kit/templates/stacks"
mkdir -p "$stacks/cyc-a" "$stacks/cyc-b" "$stacks/orphan" "$stacks/bare" "$stacks/two"
echo cyc-b >"$stacks/cyc-a/.extends"
echo cyc-a >"$stacks/cyc-b/.extends"
echo absent >"$stacks/orphan/.extends"
printf '# profil vide, tout vient de ts\nts\n' >"$stacks/bare/.extends"
printf 'ts\npython\n' >"$stacks/two/.extends"

refused() { ! "$kit/scripts/compose.sh" "$1" "$work/x-$2" >"$work/out" 2>&1 && grep -q "$3" "$work/out"; }
if refused cyc-a cyc 'héritage circulaire'; then ok "héritage circulaire refusé"; else ko "cycle"; fi
if refused orphan orphan 'profil inconnu : absent'; then ok "parent inconnu refusé"; else ko "parent inconnu"; fi
if refused ../forges/gitlab dots 'profil inconnu'; then ok "nom de profil hors templates/stacks/ refusé"; else ko "chemin"; fi
if refused two two "n'étend qu'un profil"; then ok ".extends à plusieurs parents refusé"; else ko ".extends multiple"; fi

if "$kit/scripts/compose.sh" --retrofit bare "$work/bare" >"$work/out" 2>&1 && [ -f "$work/bare/stack.just" ] && [ ! -e "$work/bare/src" ]; then
  ok "profil sans fichier propre ni .example-files : commentaire de .extends ignoré, chaîne posée"
else ko "profil vide"; fi

# ── Alignement d'un enfant sur son parent, pour ce qu'il recopie en entier ──
cat >"$work/align.cjs" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
const read = (p, f) => { const file = path.join(root, p, f); return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined; };
const json = (p, f) => { const s = read(p, f); return s === undefined ? undefined : JSON.parse(s); };
const errors = [];
const vitestEntries = (source) => {
  const map = new Map();
  for (const raw of source.split("\n")) {
    const line = raw.replace(/\/\/.*$/, "");
    const match = /^\s*([A-Za-z_$][\w$]*):\s*(.+)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (value.endsWith(",")) value = value.slice(0, -1).trim();
    if (value === "" || value.startsWith("{") || value.endsWith("{") || /[{}]/.test(value)) continue;
    if (value.startsWith("[") && !value.endsWith("]")) continue;
    const set = map.get(key) ?? new Set();
    set.add(value.replace(/[ \t]+/g, " "));
    map.set(key, set);
  }
  return map;
};
const stackSide = (source) => {
  const vars = new Map();
  for (const match of source.matchAll(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:=\s*(.+?)\s*$/gm))
    vars.set(match[1], match[2].replace(/\s+#.*$/, "").trim());
  const recipes = new Map();
  const lines = source.split("\n");
  let current;
  const flush = () => {
    if (!current) return;
    recipes.set(current.name, current.body.join("\n"));
    current = undefined;
  };
  for (const line of lines) {
    const recipe = /^([A-Za-z_][A-Za-z0-9_-]*)(?:[ \t][^:\n]*)?:(?!=)/.exec(line);
    if (recipe) {
      flush();
      current = { name: recipe[1], body: [] };
      continue;
    }
    if (line !== "" && !/^[ \t#]/.test(line)) {
      flush();
      continue;
    }
    if (!current || /^[ \t]*(#.*)?$/.test(line)) continue;
    current.body.push(line.replace(/[ \t]+$/, ""));
  }
  flush();
  return { vars, recipes };
};
const stackOverrides = {
  "ts-web": new Set(["ci-setup", "fix", "integration", "verify", "_targets", "_lint-report"]),
  "ts-effect": new Set(["verify", "_types-report"]),
};
for (const child of fs.readdirSync(root)) {
  const ext = read(child, ".extends");
  if (ext === undefined) continue;
  const parent = ext.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#"));
  const pkg = [json(parent, "package.json"), json(child, "package.json")];
  if (pkg[1]) {
    if (pkg[1].packageManager !== pkg[0].packageManager) errors.push(`${child} : packageManager`);
    if (JSON.stringify(pkg[1].engines) !== JSON.stringify(pkg[0].engines)) errors.push(`${child} : engines`);
    for (const kind of ["dependencies", "devDependencies"])
      for (const [name, v] of Object.entries(pkg[0][kind] ?? {})) {
        const mine = pkg[1].dependencies?.[name] ?? pkg[1].devDependencies?.[name];
        if (mine !== undefined && mine !== v) errors.push(`${child} : ${name} ${mine} ≠ ${parent} ${v}`);
      }
  }
  const lint = [json(parent, ".oxlintrc.json"), json(child, ".oxlintrc.json")];
  if (lint[1])
    for (const [rule, v] of Object.entries(lint[0].rules ?? {})) {
      if (JSON.stringify(lint[1].rules?.[rule]) === JSON.stringify(v)) continue;
      // Une règle du parent ne peut changer dans l'enfant que si l'enfant la documente dans ses
      // opt-outs : c'est une décision locale explicite, pas un héritage silencieusement perdu.
      const doc = read(child, "docs/lint-opt-outs.md") ?? "";
      if (doc.split("\n").some((l) => /^\| \d{4}-/.test(l) && l.includes(rule))) continue;
      errors.push(`${child} : règle oxlint ${rule}`);
    }
  const ts = [json(parent, "tsconfig.json"), json(child, "tsconfig.json")];
  if (ts[1])
    for (const [opt, v] of Object.entries(ts[0].compilerOptions))
      if (!["lib", "types", "jsx"].includes(opt) && JSON.stringify(ts[1].compilerOptions[opt]) !== JSON.stringify(v))
        errors.push(`${child} : tsconfig ${opt}`);
  const knip = [json(parent, "knip.json"), json(child, "knip.json")];
  if (knip[1])
    for (const dep of knip[0].ignoreDependencies ?? [])
      if (!(knip[1].ignoreDependencies ?? []).includes(dep)) errors.push(`${child} : knip ignoreDependencies ${dep}`);
  const optOuts = [read(parent, "docs/lint-opt-outs.md"), read(child, "docs/lint-opt-outs.md")];
  if (optOuts[1])
    for (const row of optOuts[0].split("\n").filter((l) => /^\| \d{4}-/.test(l)))
      if (!optOuts[1].includes(row)) errors.push(`${child} : opt-out absent : ${row.slice(0, 80)}`);

  // biome.json : les clés copiées du parent restent alignées (l'enfant peut étendre files.includes).
  const biome = [json(parent, "biome.json"), json(child, "biome.json")];
  if (biome[1]) {
    for (const [key, value] of Object.entries(biome[0] ?? {})) {
      if (key === "files" && value && typeof value === "object" && !Array.isArray(value)) {
        const files = biome[1].files ?? {};
        for (const [k, v] of Object.entries(value)) {
          if (k === "includes" && Array.isArray(v)) {
            for (const include of v)
              if (!Array.isArray(files.includes) || !files.includes.includes(include))
                errors.push(`${child} : biome files.includes ${include}`);
          } else if (JSON.stringify(files[k]) !== JSON.stringify(v)) errors.push(`${child} : biome files.${k}`);
        }
      } else if (JSON.stringify(biome[1][key]) !== JSON.stringify(value)) {
        errors.push(`${child} : biome ${key}`);
      }
    }
  }

  // vitest.config.ts : clés communes alignées (hors motifs include/exclude spécialisés), retry 0.
  const vitest = [read(parent, "vitest.config.ts"), read(child, "vitest.config.ts")];
  if (vitest[1]) {
    const pv = vitestEntries(vitest[0]);
    const cv = vitestEntries(vitest[1]);
    const specialized = new Set(["include", "exclude", "files"]);
    for (const [key, values] of pv) {
      if (specialized.has(key) || values.size !== 1) continue;
      const expected = [...values][0];
      const got = cv.get(key);
      if (!got || got.size !== 1 || !got.has(expected)) errors.push(`${child} : vitest ${key}`);
    }
    const retry = /^\s*retry:\s*([^,\s]+)/m.exec(vitest[1]);
    if (!retry || retry[1] !== "0") errors.push(`${child} : vitest retry 0 absent`);
  }

  // stack.just : variables et recettes copiées du parent restent alignées (hors spécialisations).
  if (read(child, "stack.just") !== undefined) {
    const stack = [stackSide(read(parent, "stack.just")), stackSide(read(child, "stack.just"))];
    for (const [name, value] of stack[0].vars)
      if (stack[1].vars.get(name) !== value) errors.push(`${child} : stack variable ${name}`);
    for (const [name, body] of stack[0].recipes) {
      if (!stack[1].recipes.has(name)) { errors.push(`${child} : stack recette ${name} absente`); continue; }
      if ((stackOverrides[child] ?? new Set()).has(name)) continue;
      if (stack[1].recipes.get(name) !== body) errors.push(`${child} : stack recette ${name} divergente`);
    }
  }
}
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
EOF
if node "$work/align.cjs" "$repo/templates/stacks" >"$work/out" 2>&1; then ok "enfants alignés sur leur parent (versions, lint, tsconfig, knip, opt-outs, biome, vitest, stack.just)"; else ko "alignement"; fi
# Le contrôle mord : retirer retry: 0 d'un enfant fait échouer l'alignement.
cp -a "$repo/templates/stacks" "$work/stacks-alt"
sed -i '/retry: 0/d' "$work/stacks-alt/ts-web/vitest.config.ts"
if ! node "$work/align.cjs" "$work/stacks-alt" >"$work/out" 2>&1 && grep -q 'vitest retry' "$work/out"; then
  ok "alignement : retrait de retry: 0 d'un enfant refusé"
else ko "canary alignement retry"; fi

# ── Profil ts-effect : diagnostics Effect officiels, opt-outs Promise documentés, canary ──
if node - "$repo/templates/stacks/ts-effect" >"$work/out" 2>&1 <<'EOF'; then ok "ts-effect : language-service configuré, opt-outs Promise documentés, canary posé"; else ko "language-service ts-effect"; fi
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const json = (f) => JSON.parse(read(f));
const errors = [];
const pkg = json("package.json");
for (const dep of ["@effect/language-service", "typescript6"])
  if (!pkg.devDependencies?.[dep]) errors.push(`devDependency absente : ${dep}`);
const ts = json("tsconfig.json");
const languageService = (ts.compilerOptions?.plugins ?? []).find((p) => p.name === "@effect/language-service");
const diagnostics = [
  "floatingEffect",
  "globalDate",
  "globalRandom",
  "globalConsole",
  "nodeBuiltinImport",
  "missingEffectServiceDependency",
  "leakingRequirements",
  "runEffectInsideEffect",
  "tryCatchInEffectGen",
];
if (!languageService) errors.push("@effect/language-service absent de tsconfig.json");
else
  for (const rule of diagnostics)
    if (languageService.diagnosticSeverity?.[rule] !== "error") errors.push(`diagnostic ${rule} non configuré en error`);
const lint = json(".oxlintrc.json");
const optOuts = read("docs/lint-opt-outs.md");
for (const rule of ["typescript/no-floating-promises", "typescript/await-thenable"]) {
  if (lint.rules?.[rule] !== "off") errors.push(`règle ${rule} non coupée`);
  if (!optOuts.includes(rule)) errors.push(`opt-out ${rule} non documenté`);
}
const canary = path.join(root, "canaries/effect-diagnostics");
const canaryFile = (f) => (fs.existsSync(path.join(canary, f)) ? fs.readFileSync(path.join(canary, f), "utf8") : "");
if (canaryFile("expect").trim() !== "typecheck") errors.push("canary : expect typecheck absent");
if (!/globalDate/.test(canaryFile("match"))) errors.push("canary : match globalDate absent");
const files = path.join(canary, "files/src");
if (!fs.existsSync(files) || !fs.readdirSync(files).some((f) => fs.readFileSync(path.join(files, f), "utf8").includes("new Date(")))
  errors.push("canary : new Date() absent");
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
EOF

# ── Frontières : chaque règle interdite nomme sa raison et l'alternative ──
if node - "$repo/templates/stacks/ts/.dependency-cruiser.cjs" "$repo/templates/stacks/ts/.oxlintrc.json" "$repo/templates/stacks/ts-web/.oxlintrc.json" >"$work/out" 2>&1 <<'EOF'; then ok "frontières : comment non vide sur chaque règle, message sur no-restricted-imports"; else ko "frontières"; fi
const fs = require("node:fs");
const [configPath, ...oxlintPaths] = process.argv.slice(2);
const config = require(configPath);
const missing = (config.forbidden ?? []).filter((rule) => typeof rule.comment !== "string" || rule.comment.trim() === "");
if (missing.length) {
  console.error(`règles sans comment : ${missing.map((rule) => rule.name).join(", ")}`);
  process.exit(1);
}
for (const oxlintPath of oxlintPaths) {
  const oxlint = JSON.parse(fs.readFileSync(oxlintPath, "utf8"));
  const restricted = (oxlint.overrides ?? []).flatMap((override) =>
    Object.entries(override.rules ?? {})
      .filter(([id]) => id.endsWith("no-restricted-imports"))
      .map(([, options]) => ({ files: override.files, options })),
  );
  if (restricted.length === 0) {
    console.error(`${oxlintPath} : gabarit no-restricted-imports absent`);
    process.exit(1);
  }
  if (JSON.stringify(restricted[0].files) !== JSON.stringify(["src/**"])) {
    console.error(`${oxlintPath} : no-restricted-imports : files attendu ["src/**"], lu ${JSON.stringify(restricted[0].files)}`);
    process.exit(1);
  }
  const pattern = restricted[0].options[1]?.patterns?.[0];
  if (typeof pattern?.regex !== "string" || typeof pattern.message !== "string" || pattern.message.trim() === "") {
    console.error(`${oxlintPath} : no-restricted-imports : regex et message non vides requis`);
    process.exit(1);
  }
  const forbidden = new RegExp(pattern.regex);
  for (const specifier of ["./modules/greeting/lib/format.ts", "../greeting/lib/format.ts", "../../greeting/lib/format.ts", "src/modules/greeting/lib/format.ts"]) {
    if (!forbidden.test(specifier)) {
      console.error(`${oxlintPath} : no-restricted-imports : import interdit non détecté : ${specifier}`);
      process.exit(1);
    }
  }
  for (const specifier of ["./lib/format.ts", "../lib/shared.ts", "../../lib/shared.ts", "./modules/greeting/index.ts"]) {
    if (forbidden.test(specifier)) {
      console.error(`${oxlintPath} : no-restricted-imports : import autorisé rejeté : ${specifier}`);
      process.exit(1);
    }
  }
}
EOF

retry_ok=1
for prof in ts ts-web ts-effect; do
  grep -q 'retry: 0' "$repo/templates/stacks/$prof/vitest.config.ts" || retry_ok=0
done
if [ "$retry_ok" = 1 ] && ! grep -q 'fakeTimers' "$repo/templates/stacks/ts/vitest.config.ts"; then
  ok "vitest : retry: 0 explicite dans les trois stacks TS, aucun fakeTimers global"
else ko "vitest retry"; fi

# ── Runtime Node 26 (#357) : le kit et les trois profils TS visent la ligne 26 ──
if node - "$repo" >"$work/out" 2>&1 <<'EOF'; then ok "kit : CI GitHub/GitLab et Dockerfile sur Node 26"; else ko "runtime Node 26 du kit"; fi
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const errors = [];
for (const file of [".github/workflows/check.yml", ".github/actions/check-stack/action.yml", "templates/stacks/ts/.github/actions/setup/action.yml"]) {
  const versions = [...read(file).matchAll(/^\s*node-version:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  if (versions.length === 0 || versions.some((version) => version !== "26")) errors.push(`${file} : node-version ${versions.join(", ") || "absent"}`);
}
if (!/^\s*CI_IMAGE:\s*"node:26-bookworm"\s*$/m.test(read(".gitlab-ci.yml"))) errors.push(".gitlab-ci.yml : CI_IMAGE hors Node 26");
if (!/^FROM node:26-alpine AS build$/m.test(read("Dockerfile"))) errors.push("Dockerfile : build hors Node 26");
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
EOF

for prof in ts ts-web ts-effect; do
  "$repo/scripts/compose.sh" "$prof" "$work/node-$prof" >"$work/out" 2>&1
  if node - "$work/node-$prof" >"$work/out" 2>&1 <<'EOF'; then ok "$prof : Node 26 (engines >=26, @types/node 26, setup CI 26)"; else ko "runtime Node 26 $prof"; fi
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const setup = fs.readFileSync(path.join(root, ".github/actions/setup/action.yml"), "utf8");
const errors = [];
if (pkg.engines?.node !== ">=26") errors.push(`engines.node ${pkg.engines?.node} ≠ >=26`);
const types = pkg.devDependencies?.["@types/node"];
if (!/^26\.\d+\.\d+$/.test(types ?? "")) errors.push(`@types/node ${types} hors ligne 26`);
if (!/^\s*node-version:\s*26\s*$/m.test(setup)) errors.push("action setup : node-version 26 absent");
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
EOF
done

[ "$failures" -eq 0 ] && echo "profils : tous les cas passent" || { echo "profils : $failures cas en échec" >&2; exit 1; }
