#!/usr/bin/env node
// Cartes de feature (docs/features/*.md) : la version exécutable d'un critère d'acceptation.
// Étape de `just check` : une carte sans section obligatoire ou sans preuve exécutable échoue.
// Une preuve doit désigner une recette du justfile et des chemins qui existent (sans exécuter la
// commande) ; `just --summary` indisponible échoue plutôt que de laisser passer une preuve.
// Un écran du registre E2E sans carte est un avertissement (dette), pas une faute.
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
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
const TOKEN = /"([^"]*)"|'([^']*)'|(\S+)/g;
const OPTION = /^-/;
const GLOB = /[*?[\]{}]/;
const FILE_EXTENSION =
  /\.(test|spec)\.[a-z0-9]+$|\.(py|sh|bash|mjs|cjs|js|jsx|ts|tsx|json|jsonc|md|toml|ya?ml|sql|html?|css|scss|go|rs|rb|php|java|kt|kts|c|cc|cpp|h|hpp|swift|cs|dart|lua|ex|exs|erl|hs|scala|clj|vue|svelte|astro|txt|csv|tsv|lock)$/i;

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

function words(command) {
  return [...command.matchAll(TOKEN)].map((match) => match[1] ?? match[2] ?? match[3]);
}

function missingPath(token, fileExists) {
  if (OPTION.test(token)) return null;
  if (!token.includes("/") && !FILE_EXTENSION.test(token)) return null;
  return fileExists(token) ? null : `chemin de preuve introuvable : ${token}`;
}

function proofReasons(command, world) {
  const tokens = words(command);
  const problems = [];
  let recipeIndex = -1;
  if (tokens[0] === "just") {
    recipeIndex = tokens.findIndex((token, index) => index > 0 && !OPTION.test(token));
    const recipe = tokens[recipeIndex];
    if (!recipe) {
      problems.push(`recette just absente : ${command}`);
    } else if (world.justRecipes === null) {
      problems.push(`recette just non vérifiable : ${recipe} (just --summary a échoué)`);
    } else if (!world.justRecipes.has(recipe)) {
      problems.push(`recette just inconnue : ${recipe}`);
    }
  }
  tokens.forEach((token, index) => {
    if (index === recipeIndex) return;
    const problem = missingPath(token, world.fileExists);
    if (problem) problems.push(problem);
  });
  return problems;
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
    for (const reason of proofReasons(proof.command, world)) check(reason);
  }
  for (const screen of map.screens) {
    check(world.screens.has(screen) ? null : `écran inconnu du registre E2E : ${screen}`);
  }
  return problems;
}

function justRecipesIn(cwd) {
  const run = spawnSync("just", ["--summary"], { cwd, encoding: "utf8" });
  if (run.error || run.status !== 0) return null;
  return new Set(run.stdout.trim().split(/\s+/).filter(Boolean));
}

function fileExistsIn(cwd) {
  return (path) =>
    existsSync(resolve(cwd, path)) || (GLOB.test(path) && globSync(path, { cwd }).length > 0);
}

function worldFrom(cwd) {
  const registry = join(cwd, "e2e/screens.ts");
  return {
    screens: existsSync(registry) ? screensFromRegistry(readFileSync(registry, "utf8")) : new Set(),
    justRecipes: justRecipesIn(cwd),
    fileExists: fileExistsIn(cwd),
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
