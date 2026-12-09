#!/usr/bin/env node
// Outils retirés : `docs/agents/retired-tools.md` est la liste noire versionnée. Toute mention d'un
// outil listé, hors ADR, specs et archives datées, fait échouer `just check` : le nom ne revient pas
// par une proposition d'agent (subtract-before-you-add).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const BLACKLIST_FILE = "docs/agents/retired-tools.md";

/** Chemins où un nom retiré reste légitime : décisions, specs et archives datées, historique. */
const HISTORICAL = [
  /(^|\/)docs\/adr\//,
  /(^|\/)docs\/specs\//,
  /(^|\/)docs\/spikes\//,
  /(^|\/)docs\/research\//,
  /(^|\/)docs\/tickets\//,
  /(^|\/)docs\/agents\/retired-tools\.md$/,
  /(^|\/)CHANGELOG\.md$/,
];

/** Noms listés dans la page : une ligne `- \`nom\`` sous n'importe quelle section. */
export function parseRetiredTools(markdown) {
  return [...markdown.matchAll(/^-\s+`([^`]+)`/gm)]
    .map((match) => match[1].trim())
    .filter((term) => term !== "");
}

const escape = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Mention entière : frontière non alphanumérique, donc un préfixe ou suffixe de mot ne compte pas. */
export function mentionPattern(term) {
  return new RegExp(`(^|[^a-z0-9])${escape(term)}([^a-z0-9]|$)`, "i");
}

/** Fichiers suivis par git, relatifs à `root`. */
export function trackedFiles(root) {
  return execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((file) => file !== "");
}

export function findMentions(root, files, terms) {
  const patterns = terms.map((term) => ({ term, pattern: mentionPattern(term) }));
  const errors = [];
  for (const file of files) {
    if (HISTORICAL.some((pattern) => pattern.test(file))) continue;
    let buffer;
    try {
      buffer = readFileSync(join(root, file));
    } catch {
      continue; // fichier supprimé entre `ls-files` et la lecture : aucune mention à signaler
    }
    if (buffer.includes(0)) continue; // binaire
    buffer.toString("utf8").split(/\r?\n/).forEach((line, index) => {
      for (const { term, pattern } of patterns) {
        if (!pattern.test(line)) continue;
        errors.push(`${file}:${index + 1} : outil retiré « ${term} » (${BLACKLIST_FILE})`);
      }
    });
  }
  return errors;
}

export function checkRetiredTools(root = process.cwd()) {
  const dir = resolve(root);
  const blacklist = join(dir, BLACKLIST_FILE);
  if (!existsSync(blacklist)) return { terms: [], errors: [`liste noire absente : ${BLACKLIST_FILE}`] };
  const terms = parseRetiredTools(readFileSync(blacklist, "utf8"));
  if (terms.length === 0) return { terms, errors: [`liste noire vide : ${BLACKLIST_FILE}`] };
  return { terms, errors: findMentions(dir, trackedFiles(dir), terms) };
}

export function main(root = process.cwd()) {
  const { terms, errors } = checkRetiredTools(root);
  for (const error of errors) console.error(`✘ ${error}`);
  if (errors.length > 0) {
    console.error(`FAIL — ${errors.length} mention(s) d'outil(s) retiré(s) hors historique`);
    return 1;
  }
  console.log(`check-retired-tools : ${terms.length} outil(s) retiré(s), aucune mention hors historique`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
