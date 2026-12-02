#!/usr/bin/env node
// Blast radius d'un changement : classe les chemins touchés en high / medium / low.
// Données, déploiement, dépendances, CI, gate et authentification sont des portes à sens unique ;
// UI, docs et tests sont réversibles. Avec `pr.gate: auto` dans harness.json, seul un rayon faible
// peut être auto-mergé (une fois la CI verte et la review convergée).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const RULES = [
  { risk: "high", label: "schéma ou migration", pattern: /^(drizzle\/|migrations\/|alembic\/|db\/migrate)/ },
  { risk: "high", label: "stockage (seul écrivain SQL)", pattern: /(^|\/)storage\// },
  { risk: "high", label: "déploiement ou production", pattern: /^(deploy\/|Dockerfile|docker-compose|compose\.ya?ml)/ },
  { risk: "high", label: "dépendances", pattern: /^(package\.json|bun\.lock|pnpm-lock\.yaml|uv\.lock|pyproject\.toml|requirements.*\.txt)$/ },
  { risk: "high", label: "CI ou pipeline", pattern: /^(\.github\/workflows\/|\.gitlab-ci\.yml|\.archon\/)/ },
  { risk: "high", label: "garde-fous ou gate", pattern: /^(scripts\/(agent-guard|check|canaries|guard)\.(sh|mjs)|canaries\/|\.githooks\/|justfile$|harness\/|templates\/project-base\/(justfile$|\.githooks\/|scripts\/(agent-guard|check|canaries|guard)))/ },
  { risk: "high", label: "secrets ou configuration", pattern: /^(\.env|.*\/config\.(ts|py)$)/ },
  { risk: "high", label: "authentification ou identité", pattern: /(^|\/)(auth|security|identity)\// },

  { risk: "medium", label: "serveur ou API", pattern: /(^|\/)(server|api)\// },
  { risk: "medium", label: "templates ou standards du kit", pattern: /^(templates\/|standards\/|\.agents\/skills\/)/ },
  { risk: "medium", label: "outillage", pattern: /^scripts\// },
  { risk: "medium", label: "preuves ou seed", pattern: /^(e2e\/|tests\/integration|.*\/(seed|fixtures)\/)/ },
  { risk: "medium", label: "shell HTML ou PWA", pattern: /^(index\.html|public\/)/ },
];

const ORDER = { high: 3, medium: 2, low: 1 };

export function classify(files) {
  const reasons = new Map();
  for (const file of files) {
    const rule = RULES.find((candidate) => candidate.pattern.test(file));
    if (!rule) continue;
    const entry = reasons.get(rule.label) ?? { risk: rule.risk, paths: [] };
    entry.paths.push(file);
    reasons.set(rule.label, entry);
  }
  const risk = [...reasons.values()].reduce(
    (worst, reason) => (ORDER[reason.risk] > ORDER[worst] ? reason.risk : worst),
    "low",
  );
  const sorted = [...reasons.entries()]
    .map(([rule, reason]) => ({ rule, paths: reason.paths, risk: reason.risk }))
    .toSorted((a, b) => ORDER[b.risk] - ORDER[a.risk] || a.rule.localeCompare(b.rule));
  return { risk, reasons: sorted, files };
}

export function autoMergeable(blast, gate) {
  return gate === "auto" && blast.risk === "low";
}

export function renderBlastRadius(blast, gate) {
  const lines = [`RISK: ${blast.risk}`, `AUTO-MERGE: ${autoMergeable(blast, gate) ? "yes" : "no"}`];
  if (blast.reasons.length === 0) {
    lines.push("Raisons : aucun chemin à risque (documentation, UI, tests).");
  } else {
    lines.push("Raisons :");
    for (const reason of blast.reasons) {
      lines.push(`- ${reason.risk} — ${reason.rule} : ${reason.paths.join(", ")}`);
    }
  }
  return lines.join("\n");
}

function gate(cwd) {
  try {
    const harness = JSON.parse(readFileSync(`${cwd}/harness.json`, "utf8"));
    return harness.pr?.gate === "auto" ? "auto" : "human";
  } catch {
    return "human";
  }
}

function changed(base, cwd) {
  const proc = spawnSync("git", ["diff", "--name-only", `${base}...HEAD`], {
    cwd,
    encoding: "utf8",
  });
  if (proc.status !== 0) throw new Error(proc.stderr.trim());
  return proc.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function resolveBase(requested, cwd) {
  const remote = requested.includes("/") ? requested : `origin/${requested}`;
  const probe = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${remote}^{commit}`], { cwd });
  return probe.status === 0 ? remote : requested;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const cwd = process.cwd();
  const base = resolveBase(process.argv[2] ?? "main", cwd);
  console.log(renderBlastRadius(classify(changed(base, cwd)), gate(cwd)));
}
