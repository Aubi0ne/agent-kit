#!/usr/bin/env node
// Index généré des ADR (docs/adr/README.md) : numéro, titre, statut, date.
// Usage : adr-index.mjs [racine] [--check]
//   --check : échoue si l'index a dérivé, sans écrire.
// La date vient de l'en-tête de l'ADR (« **Date :** AAAA-MM-JJ », ou une ligne Statut datée) ;
// un ADR antérieur sans date d'en-tête garde la date déjà inscrite dans l'index. Aucun repli
// muet : un ADR sans aucune des deux fait échouer la génération et --check.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ADR_DIR = "docs/adr";
const INDEX = "docs/adr/README.md";

const cell = (value) => value.replaceAll("|", "\\|");

const isIsoDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

// Date explicite dans l'en-tête : ligne « Date : AAAA-MM-JJ » (gras Markdown toléré) ou ligne
// « Statut/Status » datée. Une date de prose (« Le 2026-12-06, … ») ne compte pas.
const dateFromText = (text) => {
  const lines = text.split("\n").map((line) => line.replaceAll("*", "").trim());
  for (const line of lines) {
    const match = /^(?:Date(?: de décision)?|Décision le)\s*:\s*(\S+)\s*$/i.exec(line);
    if (match !== null && isIsoDate(match[1])) return match[1];
  }
  for (const line of lines) {
    const match = /^(?:Status|Statut)\s*:\s*(.+)$/i.exec(line);
    const date = match === null ? undefined : /(\d{4}-\d{2}-\d{2})/.exec(match[1])?.[1];
    if (date !== undefined && isIsoDate(date)) return date;
  }
  return undefined;
};

export const parseAdr = (file, text) => {
  const number = /^(\d{4})-/.exec(file)?.[1];
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  if (number === undefined || title === undefined) return undefined;
  const status =
    /^\*\*\s*(?:Status|Statut)\s*:\s*\*\*\s*(.+)$/im.exec(text)?.[1]?.trim() ??
    /^(?:\*\*)?(?:Status|Statut)(?:\*\*)?\s*:\s*(.+)$/im.exec(text)?.[1]?.trim() ??
    "—";
  return { file, number, title, status, date: dateFromText(text) };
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
    if (files.length > 1) errors.push(`ADR ${number} en double : ${[...files].sort().join(", ")}`);
  }
  return errors;
};

export const findDateErrors = (adrs) =>
  adrs
    .filter((adr) => adr.date === undefined)
    .map((adr) => `${adr.file} n'a pas de date lisible (en-tête « **Date :** AAAA-MM-JJ » ou date de l'index)`);

export const renderIndex = (adrs) => {
  const rows = [...adrs]
    .sort((a, b) => a.number.localeCompare(b.number) || a.file.localeCompare(b.file))
    .map((adr) => `| ${adr.number} | [${cell(adr.title)}](${adr.file}) | ${cell(adr.status)} | ${adr.date} |`);
  return [
    "# Décisions d'architecture",
    "",
    "Index généré par `just adr-index` ; ne pas éditer à la main.",
    "",
    "La date vient de l'en-tête de l'ADR (`**Date :** AAAA-MM-JJ`, ou une ligne `Statut` datée) ;",
    "à défaut, de la date déjà inscrite dans cet index. Aucun repli muet : un ADR sans date échoue.",
    "",
    "| N° | Titre | Statut | Date |",
    "| :--- | :--- | :--- | :--- |",
    ...rows,
    "",
  ].join("\n");
};

export const chooseDate = (headerDate, indexDate) => headerDate ?? indexDate;

// Repli pour les ADR antérieurs : les ADR sans date d'en-tête gardent la date de l'index.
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
  const previous = indexDates(root);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .map((file) => {
      const adr = parseAdr(file, readFileSync(join(dir, file), "utf8"));
      if (adr === undefined) return undefined;
      return { ...adr, date: chooseDate(adr.date, previous.get(file)) };
    })
    .filter((adr) => adr !== undefined);
};

const main = () => {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const root = resolve(args.find((arg) => !arg.startsWith("-")) ?? process.cwd());
  const adrs = readAdrs(root);
  const errors = [...findDuplicateErrors(adrs), ...findDateErrors(adrs)];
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
