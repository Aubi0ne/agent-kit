#!/usr/bin/env node
// Index généré des ADR (docs/adr/README.md) : numéro, titre, statut, date git.
// Usage : adr-index.mjs [racine] [--check]
//   --check : échoue si l'index a dérivé, sans écrire.
// La date est celle du dernier commit du fichier ; un fichier non commité prend la date du jour.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ADR_DIR = "docs/adr";
const INDEX = "docs/adr/README.md";
// Doublon historique 0022 (fallback / snapshot) : le lot (c) de #198 doit le renuméroter.
const KNOWN_DUPLICATES = new Map([
  ["0022", ["0022-fallback-quota-a-l-execution.md", "0022-workflows-servis-depuis-un-snapshot-immuable.md"]],
]);

const cell = (value) => value.replaceAll("|", "\\|");

export const parseAdr = (file, text) => {
  const number = /^(\d{4})-/.exec(file)?.[1];
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  if (number === undefined || title === undefined) return undefined;
  const status =
    /^\*\*\s*(?:Status|Statut)\s*:\s*\*\*\s*(.+)$/im.exec(text)?.[1]?.trim() ??
    /^(?:\*\*)?(?:Status|Statut)(?:\*\*)?\s*:\s*(.+)$/im.exec(text)?.[1]?.trim() ??
    "—";
  return { file, number, title, status };
};

export const findDuplicateErrors = (adrs) => {
  const byNumber = new Map();
  for (const adr of adrs) {
    const files = byNumber.get(adr.number) ?? [];
    files.push(adr.file);
    byNumber.set(adr.number, files);
  }
  const errors = [];
  for (const [number, files] of byNumber) {
    if (files.length < 2) continue;
    const known = KNOWN_DUPLICATES.get(number);
    const sorted = [...files].sort();
    if (known === undefined || sorted.join("\n") !== [...known].sort().join("\n")) {
      errors.push(`ADR ${number} en double : ${sorted.join(", ")}`);
    }
  }
  return errors;
};

export const renderIndex = (adrs) => {
  const rows = [...adrs]
    .sort((a, b) => a.number.localeCompare(b.number) || a.file.localeCompare(b.file))
    .map((adr) => `| ${adr.number} | [${cell(adr.title)}](${adr.file}) | ${cell(adr.status)} | ${adr.date} |`);
  return [
    "# Décisions d'architecture",
    "",
    "Index généré par `just adr-index` ; ne pas éditer à la main.",
    "",
    "| N° | Titre | Statut | Date |",
    "| :--- | :--- | :--- | :--- |",
    ...rows,
    "",
  ].join("\n");
};

export const chooseDate = (shallow, git, index, today) =>
  (shallow ? index ?? git : git ?? index) ?? today;

const isShallow = (root) => {
  try {
    return execFileSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: root, encoding: "utf8" }).trim() === "true";
  } catch {
    return false;
  }
};

const gitDate = (root, file) => {
  try {
    const date = execFileSync("git", ["log", "-1", "--format=%ad", "--date=short", "--", file], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
  } catch {
    return undefined;
  }
};

// Repli pour les clones superficiels (CI) : les ADR inchangés gardent la date de l'index.
const indexDates = (root) => {
  const target = join(root, INDEX);
  const dates = new Map();
  if (!existsSync(target)) return dates;
  for (const line of readFileSync(target, "utf8").split("\n")) {
    const match = /^\| \d{4} \| \[.*\]\(([^)]+)\) \| [^|]* \| (\d{4}-\d{2}-\d{2}) \|$/.exec(line.trim());
    if (match) dates.set(match[1], match[2]);
  }
  return dates;
};

export const readAdrs = (root) => {
  const dir = join(root, ADR_DIR);
  if (!existsSync(dir)) return [];
  const shallow = isShallow(root);
  const previous = indexDates(root);
  const today = new Date().toISOString().slice(0, 10);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .map((file) => {
      const adr = parseAdr(file, readFileSync(join(dir, file), "utf8"));
      if (adr === undefined) return undefined;
      const date = chooseDate(shallow, gitDate(root, join(ADR_DIR, file)), previous.get(file), today);
      return { ...adr, date };
    })
    .filter((adr) => adr !== undefined);
};

const main = () => {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const root = resolve(args.find((arg) => !arg.startsWith("-")) ?? process.cwd());
  const adrs = readAdrs(root);
  const errors = findDuplicateErrors(adrs);
  if (errors.length > 0) {
    for (const error of errors) console.error(`adr-index : ${error}`);
    process.exit(1);
  }
  const expected = renderIndex(adrs);
  const target = join(root, INDEX);
  if (check) {
    const actual = existsSync(target) ? readFileSync(target, "utf8") : "";
    if (actual !== expected) {
      console.error("adr-index : docs/adr/README.md n'est pas à jour ; lancer just adr-index.");
      process.exit(1);
    }
    return;
  }
  writeFileSync(target, expected);
  console.log(`adr-index : ${adrs.length} ADR écrites dans ${INDEX}`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
