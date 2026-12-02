#!/usr/bin/env node
// `just guardrail-mine` : agrège les findings des runs (Archon et harness T3) pour repérer les
// corrections qui reviennent. Il ne propose pas de règle : il rend le corpus lisible ; l'humain ou
// l'agent choisit l'étage de l'échelle (docs/architecture-contract.md).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Sévérités du harness T3 (`blocker`, harness/core.ts) ; `blocking` et `minor` (Archon) sont normalisés.
const FINDING =
  /^-\s+`([^`]+)`\s+(blocker|blocking|warning|nit|minor)\s+·\s+(.+?)\s+·\s+`([^`]+)`\s+—\s+(.+)$/;
const SEVERITIES = ["blocker", "warning", "nit"];
const ALIASES = { blocking: "blocker", minor: "nit" };

export function axisCode(axis) {
  return axis.split(/\s+/)[0] ?? axis;
}

export function filePath(location) {
  return location.replace(/:\d+(?:-\d+)?$/, "");
}

export function parseFindings(markdown) {
  const findings = [];
  for (const line of markdown.split("\n")) {
    const match = FINDING.exec(line.trim());
    if (!match) continue;
    const [, id, severity, axis, location, description] = match;
    findings.push({
      id,
      severity: ALIASES[severity] ?? severity,
      axis,
      file: filePath(location),
      line: location,
      description,
      occurrences: 1,
    });
  }
  return findings;
}

function dedupeKey(finding) {
  return `${finding.severity}|${finding.axis}|${finding.file}|${finding.description}`;
}

export function mergeFindings(findings) {
  const merged = new Map();
  for (const finding of findings) {
    const key = dedupeKey(finding);
    const previous = merged.get(key);
    merged.set(key, previous ? { ...previous, occurrences: previous.occurrences + 1 } : finding);
  }
  return [...merged.values()];
}

export function groupBy(findings, key) {
  const groups = new Map();
  for (const finding of findings) {
    const value = key(finding);
    const existing = groups.get(value);
    if (existing) existing.push(finding);
    else groups.set(value, [finding]);
  }
  return [...groups.entries()]
    .map(([value, items]) => ({ key: value, findings: items }))
    .toSorted((a, b) => b.findings.length - a.findings.length || a.key.localeCompare(b.key));
}

export function repeated(groups, min = 2) {
  return groups.filter((group) => group.findings.length >= min);
}

function severityCounts(findings) {
  return SEVERITIES.map((severity) => {
    const count = findings.filter((finding) => finding.severity === severity).length;
    return `${count} ${severity}`;
  }).join(", ");
}

function table(groups) {
  return [
    "| Fichier | Findings | Sévérités | Axes |",
    "| --- | --- | --- | --- |",
    ...groups.map(
      (group) =>
        `| \`${group.key}\` | ${group.findings.length} | ${severityCounts(group.findings)} | ${[
          ...new Set(group.findings.map((finding) => axisCode(finding.axis))),
        ].join(", ")} |`,
    ),
  ];
}

function describeGroup(group) {
  const lines = [`### \`${group.key}\``, ""];
  for (const finding of group.findings) {
    lines.push(
      `- [${finding.severity}] ${axisCode(finding.axis)} — ${finding.description} (\`${finding.line}\`, ${finding.occurrences}×)`,
    );
  }
  lines.push("");
  return lines;
}

export function renderReport(findings) {
  const files = groupBy(findings, (finding) => finding.file);
  const axes = groupBy(findings, (finding) => axisCode(finding.axis));
  const hotFiles = repeated(files);
  const hotAxes = repeated(axes);

  return [
    `# Guardrail mining — ${findings.length} finding(s)`,
    "",
    `${severityCounts(findings)}.`,
    "",
    "## Fichiers récurrents",
    "",
    ...(hotFiles.length > 0 ? table(hotFiles) : ["Aucun fichier ne revient deux fois."]),
    "",
    "## Axes récurrents",
    "",
    ...(hotAxes.length > 0
      ? hotAxes.map((group) => `- \`${group.key}\` (${group.findings.length})`)
      : ["Aucun axe ne revient deux fois."]),
    "",
    "## Tous les findings",
    "",
    ...files.flatMap(describeGroup),
    "## Où monter l'échelle",
    "",
    "Pour chaque motif : rendre l'erreur impossible (structure/type), sinon la faire échouer en CI",
    "(lint, seam, test), et **dans le même changement** ajouter un canary et corriger les instances",
    "existantes. Une règle qui reste en review humaine reviendra (docs/architecture-contract.md).",
  ].join("\n");
}

function expand(base, segments) {
  if (segments.length === 0) return existsSync(base) ? [base] : [];
  const [segment, ...rest] = segments;
  if (!segment.includes("*")) return expand(join(base, segment), rest);
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => expand(join(base, entry.name), rest));
}

export function corpusFiles(dir) {
  const patterns = [
    "workspaces/*/*/artifacts/runs/*/pr.md",
    "workspaces/*/*/artifacts/runs/*/pr-body.md",
    "runs/*/pr-body.md",
    "runs/*/pr.md",
  ];
  return [...new Set(patterns.flatMap((pattern) => expand(dir, pattern.split("/"))))].toSorted((a, b) => a.localeCompare(b));
}

function defaultDirs() {
  return [
    process.env.ARCHON_HOME ?? join(homedir(), "data/archon"),
    join(homedir(), ".local/state/home-repo"),
  ];
}

function parseArgs(argv) {
  const dirs = [];
  let out = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--dir" && argv[index + 1]) {
      dirs.push(argv[index + 1]);
      index += 1;
    } else if (argv[index] === "--out" && argv[index + 1]) {
      out = argv[index + 1];
      index += 1;
    }
  }
  return { dirs: dirs.length > 0 ? dirs : defaultDirs(), out };
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const sources = args.dirs.flatMap(corpusFiles);
  if (sources.length === 0) {
    console.log(`Aucun run trouvé dans ${args.dirs.join(", ")}`);
    return 0;
  }
  const findings = mergeFindings(
    sources.flatMap((file) => parseFindings(readFileSync(file, "utf8"))),
  );
  const report = `${renderReport(findings)}\n\n_Sources : ${sources.length} run(s) — ${args.dirs.join(", ")}_\n`;
  if (args.out) {
    writeFileSync(args.out, report);
    console.log(`${findings.length} finding(s) depuis ${sources.length} run(s) → ${resolve(args.out)}`);
  } else {
    console.log(report);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
