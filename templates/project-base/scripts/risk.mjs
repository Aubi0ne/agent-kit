#!/usr/bin/env node
// Blast radius d'un changement : classe les chemins touchés en high / medium / low.
// Fermé par défaut : seul ce qui est explicitement réversible (docs, UI, tests ajoutés) est low ;
// un chemin inconnu est medium. Données, déploiement, dépendances, CI, gate, configs lint/types,
// secrets, auth et tests modifiés ou supprimés sont des portes à sens unique (high). Le diff ajouté
// est aussi inspecté : une suppression inline de type ou de règle de correctness est high, une autre
// suppression de lint est medium (jamais low) ; un fichier non suivi illisible est high.
// Avec `pr.gate: auto` (lu dans harness.json **sur la base**, jamais sur la branche), seul un rayon
// faible ouvre la PR prête : le harness (core.prGateReasons) l'exige, sinon la PR est en brouillon.
// Usage : risk.mjs [base] [--json]. Base par défaut : AGENT_GUARD_BASE, sinon origin/HEAD, sinon main.
// Sorties : 0 = classé ; 2 = base introuvable ou égale à HEAD (RISK: high, AUTO-MERGE: no).
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Tests : même définition que scripts/agent-guard.sh.
const TESTS =
  /(^|\/)(tests?|__tests__|specs?|e2e)\/|(\.|_)(test|spec)s?\.[A-Za-z0-9]+$|(^|\/)test_[^/]*\.py$|Tests?\.(java|kt|cs|swift|php)$/;

// Configs lint / format / types / tests : même liste que `lintcfg` dans scripts/agent-guard.sh.
const LINT_CONFIG = new RegExp(
  [
    String.raw`(^|/)\.?(eslint|oxlint|oxfmt|biome|prettier|stylelint|markdownlint)[^/]*$`,
    String.raw`(^|/)(tsconfig|jsconfig)[^/]*\.json$`,
    String.raw`(^|/)(jest|vitest|playwright|cypress|karma)\.config\.[^/]*$`,
    String.raw`(^|/)(\.?ruff|mypy|pyrightconfig|pytest|tox|setup|\.coveragerc|\.flake8|\.pylintrc)(\.(toml|ini|cfg|json))?$`,
    String.raw`(^|/)\.golangci\.ya?ml$`,
    String.raw`(^|/)\.?(clippy|rustfmt)\.toml$`,
    String.raw`(^|/)(phpstan|psalm|phpunit)[^/]*\.(neon|xml)(\.dist)?$`,
    String.raw`(^|/)\.rubocop[^/]*\.yml$`,
    String.raw`(^|/)\.editorconfig$`,
    String.raw`(^|/)(Directory\.Build\.props|\.globalconfig|detekt[^/]*\.ya?ml)$`,
    String.raw`(^|/)\.?dependency-cruiser[^/]*$`,
    String.raw`(^|/)knip\.jsonc?$`,
    String.raw`(^|/)\.importlinter$`,
  ].join("|"),
);

const GUARD_SCRIPTS =
  /(^|\/)scripts\/(agent-guard|check|canaries|guard|ratchet|drift|conventional|changed-files|legacy-hooks|deploy|promote|release|secrets|risk|guardrail-mine)[^/]*$/;

// Suppressions inline (même esprit que la règle 4 du guard) : le diff ajouté est inspecté, pas les
// chemins. Couper un type ou une règle de correctness est une porte à sens unique (high) ; couper une
// autre règle de lint est levable en review mais jamais low.
const SUPPRESSION =
  /@ts-(?:expect-error|ignore|nocheck)\b|(?:eslint|oxlint)-disable(?:-[a-z-]+)?\b|\bbiome-ignore\b|(?:^|\s)(?:#|\/\/)\s*(?:type:\s*ignore|noqa|pylint:\s*disable|pyright:\s*ignore)\b|\/\/\s*nolint\b|#!?\[allow\(|@SuppressWarnings\b|rubocop:disable\b|phpstan-ignore\b|#pragma\s+warning\s+disable\b/;
const SUPPRESSION_HIGH =
  /@ts-(?:expect-error|ignore|nocheck)\b|\b(?:no-floating-promises|noFloatingPromises|no-unsafe-[a-z-]+|noUnsafe[A-Za-z]*|no-explicit-any|noExplicitAny)\b/;

const GITLEAKS_ALLOW = "gitleaks:" + "allow";

function suppressionRisk({ added = [] }) {
  let worst = null;
  for (const line of added) {
    if (line.includes(GITLEAKS_ALLOW)) {
      return { risk: "high", label: "désactivation inline du scan de secrets" };
    }
    if (!SUPPRESSION.test(line)) continue;
    if (SUPPRESSION_HIGH.test(line)) {
      return { risk: "high", label: "suppression inline d'un type ou d'une règle de correctness" };
    }
    worst = { risk: "medium", label: "suppression inline de lint" };
  }
  return worst;
}

// Ordre = priorité : la première règle qui correspond classe le chemin. `when` restreint aux statuts git.
export const RULES = [
  { risk: "high", label: "schéma ou migration", pattern: /(^|\/)(drizzle|migrations|alembic)\/|(^|\/)db\/migrate/ },
  { risk: "high", label: "stockage (seul écrivain SQL)", pattern: /(^|\/)storage\// },
  {
    risk: "high",
    label: "déploiement ou production",
    pattern: /(^|\/)(deploy|k8s|helm|terraform)\/|(^|\/)(Dockerfile|Containerfile|docker-compose|compose\.ya?ml)[^/]*$/i,
  },
  {
    risk: "high",
    label: "dépendances",
    pattern:
      /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|bun\.lockb?|bunfig\.toml|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|\.npmrc|\.yarnrc(\.yml)?|deno\.lock|uv\.lock|poetry\.lock|Pipfile(\.lock)?|pyproject\.toml|requirements[^/]*\.txt|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?|composer\.(json|lock))$/,
  },
  { risk: "high", label: "CI ou pipeline", pattern: /(^|\/)(\.github|\.gitlab|\.t3)\/|(^|\/)\.gitlab-ci\.ya?ml$/ },
  {
    risk: "high",
    label: "garde-fous ou gate",
    pattern:
      /(^|\/)(justfile|[^/]*\.just|harness\.json|CODEOWNERS|cliff\.toml|lefthook\.ya?ml)$|(^|\/)(harness|canaries|\.githooks|\.husky|\.claude)\/|(^|\/)\.gitleaks(\.toml|ignore)$/,
  },
  { risk: "high", label: "garde-fous ou gate", pattern: GUARD_SCRIPTS },
  { risk: "high", label: "config lint, format ou types", pattern: LINT_CONFIG },
  { risk: "high", label: "test modifié ou supprimé", pattern: TESTS, when: ["M", "D"] },
  {
    risk: "high",
    label: "secrets ou configuration",
    pattern: /(^|\/)\.env[^/]*$|(^|\/)(secrets?|credentials?)(\/|\.|$)|(^|\/)config\.(ts|js|mjs|py)$/i,
  },
  { risk: "high", label: "authentification ou identité", pattern: /(^|\/)(auth|security|identity)\//i },

  { risk: "medium", label: "serveur ou API", pattern: /(^|\/)(server|api)\// },
  { risk: "medium", label: "templates ou standards du kit", pattern: /^(templates\/|standards\/|\.agents\/)/ },
  {
    risk: "medium",
    label: "contrat, cartes de feature ou consignes d'agent",
    pattern: /^docs\/(features|adr)\/|(^|\/)(architecture-contract|ARCHITECTURE|AGENTS|CLAUDE|GLOSSARY)\.md$/,
  },
  { risk: "medium", label: "outillage", pattern: /(^|\/)scripts\// },
  { risk: "medium", label: "seed ou fixtures", pattern: /(^|\/)(seed|fixtures)\// },
  { risk: "medium", label: "shell HTML ou PWA", pattern: /(^|\/)(index\.html|public\/)/ },

  { risk: "low", label: "test ajouté", pattern: TESTS, when: ["A"] },
  { risk: "low", label: "documentation", pattern: /^docs\/|\.md$/ },
  { risk: "low", label: "UI", pattern: /(^|\/)(web|ui|components|styles)\/|\.(css|scss|svg|png|jpe?g|webp|gif|ico)$/i },
];

const UNCLASSIFIED = { risk: "medium", label: "non classé (fermé par défaut)" };
const EMPTY = "diff vide : rien à classer (base mal résolue ?)";
const ORDER = { high: 3, medium: 2, low: 1 };

function entry(file) {
  return typeof file === "string" ? { status: "M", path: file } : file;
}

export function ruleFor({ status, path }) {
  return RULES.find((rule) => (!rule.when || rule.when.includes(status)) && rule.pattern.test(path)) ?? UNCLASSIFIED;
}

export function classify(files) {
  const entries = files.map(entry);
  if (entries.length === 0) {
    return { risk: "high", reasons: [{ rule: EMPTY, paths: [], risk: "high" }], files: [] };
  }
  const reasons = new Map();
  for (const file of entries) {
    const rule = ruleFor(file);
    const reason = reasons.get(rule.label) ?? { risk: rule.risk, paths: [] };
    reason.paths.push(file.status === "M" ? file.path : `${file.path} (${file.status})`);
    reasons.set(rule.label, reason);
    if (file.unreadable) {
      const label = "fichier non suivi illisible (fermé par défaut)";
      const found = reasons.get(label) ?? { risk: "high", paths: [] };
      found.paths.push(file.path);
      reasons.set(label, found);
    }
    const suppression = suppressionRisk(file);
    if (suppression) {
      const found = reasons.get(suppression.label) ?? { risk: suppression.risk, paths: [] };
      found.paths.push(file.path);
      reasons.set(suppression.label, found);
    }
  }
  const risk = [...reasons.values()].reduce(
    (worst, reason) => (ORDER[reason.risk] > ORDER[worst] ? reason.risk : worst),
    "low",
  );
  const sorted = [...reasons.entries()]
    .map(([rule, reason]) => ({ rule, paths: reason.paths, risk: reason.risk }))
    .toSorted((a, b) => ORDER[b.risk] - ORDER[a.risk] || a.rule.localeCompare(b.rule));
  return { risk, reasons: sorted, files: entries.map((file) => file.path) };
}

export function autoMergeable(blast, gate) {
  return gate === "auto" && blast.risk === "low";
}

export function renderBlastRadius(blast, gate, base) {
  const lines = [`RISK: ${blast.risk}`, `AUTO-MERGE: ${autoMergeable(blast, gate) ? "yes" : "no"}`];
  if (base) lines.push(`Base : ${base} (pr.gate lu sur la base : ${gate})`);
  lines.push("Raisons :");
  for (const reason of blast.reasons) {
    const paths = reason.paths.length > 0 ? ` : ${reason.paths.join(", ")}` : "";
    lines.push(`- ${reason.risk} — ${reason.rule}${paths}`);
  }
  return lines.join("\n");
}

function git(cwd, args) {
  const proc = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { ok: proc.status === 0, out: (proc.stdout ?? "").trim(), err: (proc.stderr ?? "").trim() };
}

/** `pr.gate` tel qu'il est sur la base : une branche ne choisit pas son propre gate. */
export function gateAt(base, cwd) {
  const shown = git(cwd, ["show", `${base}:harness.json`]);
  if (!shown.ok) return "human";
  try {
    return JSON.parse(shown.out).pr?.gate === "auto" ? "auto" : "human";
  } catch {
    return "human";
  }
}

export function defaultBase(cwd, env = process.env) {
  if (env.AGENT_GUARD_BASE) return env.AGENT_GUARD_BASE;
  const head = git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  return head.ok && head.out ? head.out : "main";
}

/** origin/<base> s'il existe (comme agent-guard.sh), sinon <base> ; null si introuvable. */
export function resolveBase(requested, cwd) {
  const candidates = requested.includes("/") ? [requested] : [`origin/${requested}`, requested];
  for (const candidate of candidates) {
    if (git(cwd, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]).ok) return candidate;
  }
  return null;
}

/** Lignes ajoutées par fichier depuis la merge-base (diff suivi, sans les métadonnées). */
function addedByFile(cwd, mergeBase) {
  const diff = git(cwd, [
    "-c",
    "core.quotepath=false",
    "diff",
    "-U0",
    "--no-color",
    "--no-ext-diff",
    "--no-renames",
    "--no-prefix",
    mergeBase,
  ]);
  if (!diff.ok) throw new Error(diff.err);
  const added = new Map();
  let current = null;
  let inHunk = false;
  for (const line of diff.out.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = null;
      inHunk = false;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (!inHunk && line.startsWith("+++ ")) {
      const target = (line.slice(4).split("\t")[0] ?? "").trim();
      current = target === "/dev/null" ? null : target;
      if (current !== null && !added.has(current)) added.set(current, []);
    } else if (inHunk && current !== null && line.startsWith("+")) {
      added.get(current).push(line.slice(1));
    }
  }
  return added;
}

/** Contenu d'un fichier non suivi (toutes ses lignes sont ajoutées) ; binaire ou illisible :
 *  lignes vides avec `unreadable`, que `classify` classe high (fermé par défaut). */
function untrackedLines(cwd, path) {
  try {
    const file = join(cwd, path);
    if (!statSync(file).isFile()) return { lines: [], unreadable: true };
    const text = readFileSync(file, "utf8");
    return { lines: text.includes("\0") ? [] : text.split(/\r?\n/), unreadable: false };
  } catch {
    return { lines: [], unreadable: true };
  }
}

/** Fichiers touchés depuis la merge-base, renommages éclatés (source supprimée + destination ajoutée),
 *  changements non commités et fichiers non suivis compris. Chaque entrée porte ses lignes ajoutées. */
export function changed(base, cwd) {
  const mergeBase = git(cwd, ["merge-base", base, "HEAD"]);
  if (!mergeBase.ok) throw new Error(`merge-base ${base} HEAD : ${mergeBase.err}`);
  const diff = git(cwd, ["-c", "core.quotepath=false", "diff", "--name-status", "--no-renames", mergeBase.out]);
  if (!diff.ok) throw new Error(diff.err);
  const added = addedByFile(cwd, mergeBase.out);
  const tracked = diff.out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status = "M", ...path] = line.split("\t");
      const letter = status[0] ?? "M";
      const file = path.join("\t");
      return { status: letter === "A" || letter === "D" ? letter : "M", path: file, added: added.get(file) ?? [] };
    });
  const untracked = git(cwd, ["-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard"])
    .out.split("\n")
    .filter(Boolean)
    .map((path) => {
      const content = untrackedLines(cwd, path);
      return { status: "A", path, added: content.lines, unreadable: content.unreadable };
    });
  return [...tracked, ...untracked];
}

/** Rayon d'impact complet ; `error` non nul = base invalide (risque high, jamais d'auto-merge). */
export function blastRadius(requested, cwd) {
  const base = resolveBase(requested, cwd);
  const refuse = (error) => ({ base: base ?? requested, gate: "human", error, ...classify([]), risk: "high" });
  if (base === null) return refuse(`base « ${requested} » introuvable (git fetch, ou fixer AGENT_GUARD_BASE)`);
  const head = git(cwd, ["rev-parse", "HEAD"]).out;
  if (git(cwd, ["rev-parse", `${base}^{commit}`]).out === head) {
    return refuse(`base « ${base} » égale à HEAD : rien à comparer`);
  }
  return { base, gate: gateAt(base, cwd), error: null, ...classify(changed(base, cwd)) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const cwd = process.cwd();
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const requested = args.find((arg) => !arg.startsWith("--")) || defaultBase(cwd);
  const blast = blastRadius(requested, cwd);
  if (json) {
    const { base, gate, error, risk, reasons, files } = blast;
    console.log(JSON.stringify({ base, gate, error, risk, autoMerge: autoMergeable(blast, gate), reasons, files }));
  } else {
    console.log(renderBlastRadius(blast, blast.gate, blast.base));
    if (blast.error) console.error(`risk : ${blast.error}`);
  }
  process.exit(blast.error ? 2 : 0);
}
