#!/usr/bin/env node
// Vérifie la navigation des docs : manifeste, classes (barre latérale, sous-index, archives),
// liens de l'index généré et pointeurs racine.
// Usage : check-docs-index.mjs [racine]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { INDEX_PATH, NAV_PATH, navEntries, readNav, validateNav } from "./docs-nav.mjs";

const LINK = /\[[^\]]*\]\(([^)]+)\)/g;
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|\/\/)/i;
// Périmètre classifié par la navigation (docs-site.mjs applique la même règle aux pages du
// site, sauf AGENTS.md qu'il exclut du site : ici AGENTS.md reste classé via son lien externe).
const PUBLISHED = /^(README\.md|AGENTS\.md|GLOSSARY\.md|docs\/.+|standards\/.+)$/;
const ARCHIVES_HINT = "barre latérale, sous-index ou archives";

const links = (text) =>
  [...text.matchAll(LINK)]
    .map((match) => match[1])
    .filter((href) => href !== "" && !EXTERNAL.test(href))
    .map((href) => href.split("#")[0])
    .filter((path) => path !== "");

const publishedFiles = (root) => {
  const files = [];
  for (const dir of ["docs", "standards"]) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const entry of readdirSync(abs, { recursive: true })) {
      const path = String(entry).split(sep).join("/");
      if (path.endsWith(".md")) files.push(`${dir}/${path}`);
    }
  }
  for (const file of ["README.md", "AGENTS.md", "GLOSSARY.md"]) {
    if (existsSync(join(root, file))) files.push(file);
  }
  return files;
};

const underArchive = (path, archives) => {
  const normalized = path.replace(/\/+$/, "");
  return archives.some((archive) => normalized === archive || normalized.startsWith(`${archive}/`));
};

export const checkDocsIndex = (root) => {
  const errors = [];
  const indexPath = join(root, "docs/README.md");
  if (!existsSync(indexPath)) return ["docs/README.md absent"];
  const indexed = new Set(links(readFileSync(indexPath, "utf8")).map((path) => resolve(root, "docs", path)));
  for (const target of indexed) {
    if (!existsSync(target)) errors.push(`lien cassé dans docs/README.md : ${target.slice(root.length + 1)}`);
  }
  for (const file of ["README.md", "AGENTS.md"]) {
    const abs = join(root, file);
    if (!existsSync(abs)) {
      errors.push(`${file} absent`);
      continue;
    }
    const points = links(readFileSync(abs, "utf8")).some((path) => resolve(root, path) === indexPath);
    if (!points) errors.push(`${file} ne pointe pas vers docs/README.md`);
  }

  let nav;
  try {
    nav = readNav(root);
  } catch (error) {
    errors.push(error.message);
    return errors;
  }
  const schemaErrors = validateNav(nav);
  if (schemaErrors.length > 0) {
    errors.push(...schemaErrors);
    return errors;
  }

  const absolute = (path) => resolve(root, path);
  const entries = navEntries(nav);
  for (const entry of entries) {
    if (!existsSync(absolute(entry.path))) {
      errors.push(`entrée du manifeste introuvable : ${entry.path}`);
    }
  }

  const classified = new Set([absolute(INDEX_PATH)]);
  for (const entry of entries) classified.add(absolute(entry.path));
  for (const index of nav.subIndexes ?? []) {
    const abs = absolute(index);
    if (!existsSync(abs)) {
      errors.push(`sous-index absent : ${index}`);
      continue;
    }
    classified.add(abs);
    for (const target of links(readFileSync(abs, "utf8"))) {
      const page = resolve(dirname(abs), target);
      if (existsSync(page) && statSync(page).isFile()) classified.add(page);
    }
  }
  const archives = nav.archives ?? [];
  for (const archive of archives) {
    const abs = join(root, archive);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      errors.push(`dossier d'archives absent : ${archive}`);
    }
  }

  const published = publishedFiles(root);
  for (const entry of entries) {
    if (entry.path.endsWith(".md") && !entry.path.startsWith("docs/")) published.push(entry.path);
  }
  for (const path of new Set(published)) {
    if (!PUBLISHED.test(path) || path === INDEX_PATH) continue;
    const abs = absolute(path);
    if (classified.has(abs) || underArchive(path, archives)) continue;
    errors.push(`page non classée : ${path} (${ARCHIVES_HINT})`);
  }
  return errors;
};

const main = () => {
  const root = resolve(process.argv[2] ?? process.cwd());
  const errors = checkDocsIndex(root);
  if (errors.length > 0) {
    for (const error of errors) console.error(`docs-index : ${error}`);
    process.exit(1);
  }
  console.log(`docs-index : OK (${NAV_PATH})`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
