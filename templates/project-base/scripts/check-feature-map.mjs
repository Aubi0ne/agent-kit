#!/usr/bin/env node
// Cartes de feature (docs/features/*.md) : la version exécutable d'un critère d'acceptation.
// Étape de `just check` : une carte sans section obligatoire ou sans preuve exécutable échoue.
// Un écran du registre E2E sans carte est un avertissement (dette), pas une faute.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const REQUIRED_SECTIONS = [
  "Ce que ça fait",
  "Preuves",
  "Hors périmètre",
  "Risques connus",
];

const RUNNERS = ["just ", "bun ", "npm ", "pnpm ", "yarn ", "uv ", "pytest ", "python ", "make ", "./"];
const SECTION = /^##\s+(.+?)\s*$/;
const BULLET = /^-\s+(.+?)\s*$/;
const BACKTICK = /`([^`]+)`/;
const SEPARATOR = /^\|[\s:|-]+\|$/;

function cells(line) {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function bySection(lines) {
  const sections = new Map();
  let current = "";
  for (const line of lines) {
    const match = SECTION.exec(line);
    if (match?.[1]) {
      current = match[1];
      sections.set(current, []);
      continue;
    }
    if (current) sections.get(current)?.push(line);
  }
  return sections;
}

export function parseFeatureMap(file, markdown) {
  const lines = markdown.split("\n");
  const title = lines.find((line) => line.startsWith("# "))?.slice(2).trim() ?? null;
  const sections = bySection(lines);
  const proofLines = sections.get("Preuves") ?? [];
  const proofs = [];
  for (const line of proofLines) {
    if (!line.trim().startsWith("|") || SEPARATOR.test(line.trim())) continue;
    const row = cells(line.trim());
    if (row[0] === "Critère") continue;
    proofs.push({
      criterion: row[0] ?? "",
      command: BACKTICK.exec(row[1] ?? "")?.[1] ?? row[1] ?? "",
    });
  }
  const screens = (sections.get("Écrans") ?? [])
    .map((line) => BULLET.exec(line.trim())?.[1])
    .filter(Boolean)
    .map((text) => BACKTICK.exec(text)?.[1] ?? text);
  return { file, title, sections: [...sections.keys()], proofs, screens };
}

export function screensFromRegistry(source) {
  return new Set([...source.matchAll(/name:\s*"([^"]+)"/g)].map((match) => match[1]));
}

export function validateFeatureMap(map, world) {
  const problems = [];
  const check = (reason) => {
    if (reason) problems.push({ file: map.file, reason });
  };
  check(map.title ? null : "titre « # Nom » absent");
  for (const section of REQUIRED_SECTIONS) {
    check(map.sections.includes(section) ? null : `section « ## ${section} » absente`);
  }
  check(map.proofs.length > 0 ? null : "aucune preuve dans « ## Preuves »");
  for (const proof of map.proofs) {
    check(proof.criterion ? null : "ligne de preuve sans critère");
    check(
      RUNNERS.some((runner) => proof.command.startsWith(runner))
        ? null
        : `commande non exécutable (just, bun, npm, uv, pytest, make…) : ${proof.command}`,
    );
  }
  for (const screen of map.screens) {
    check(world.screens.has(screen) ? null : `écran inconnu du registre E2E : ${screen}`);
  }
  return problems;
}

function worldFrom(cwd) {
  const registry = join(cwd, "e2e/screens.ts");
  return {
    screens: existsSync(registry) ? screensFromRegistry(readFileSync(registry, "utf8")) : new Set(),
  };
}

export function featureFiles(cwd) {
  const dir = join(cwd, "docs/features");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md") && name !== "_TEMPLATE.md" && name !== "README.md")
    .toSorted((a, b) => a.localeCompare(b));
}

export function main(cwd = process.cwd()) {
  const world = worldFrom(cwd);
  const files = featureFiles(cwd);
  const maps = files.map((file) =>
    parseFeatureMap(file, readFileSync(join(cwd, "docs/features", file), "utf8")),
  );
  const problems = maps.flatMap((map) => validateFeatureMap(map, world));
  const claimed = new Set(maps.flatMap((map) => map.screens));
  const unclaimed = [...world.screens].filter((screen) => !claimed.has(screen));

  for (const problem of problems) console.error(`✘ ${problem.file} : ${problem.reason}`);
  if (unclaimed.length > 0) {
    console.error(`⚠ écran(s) sans carte de feature : ${unclaimed.join(", ")}`);
  }
  const state = problems.length === 0 ? "PASS" : "FAIL";
  console.error(
    `${state} — ${maps.length} carte(s), ${problems.length} problème(s), ${unclaimed.length} écran(s) non couvert(s)`,
  );
  return problems.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
