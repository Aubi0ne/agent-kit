#!/usr/bin/env node
// Vérifie l'index des docs vivants (docs/README.md) et les pointeurs racine.
// Usage : check-docs-index.mjs [racine]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const LINK = /\[[^\]]*\]\(([^)]+)\)/g;
const links = (text) =>
  [...text.matchAll(LINK)]
    .map((match) => match[1].split("#")[0])
    .filter((path) => path !== "" && !path.startsWith("http://") && !path.startsWith("https://") && !path.startsWith("mailto:"));

export const checkDocsIndex = (root) => {
  const errors = [];
  const indexPath = join(root, "docs/README.md");
  if (!existsSync(indexPath)) return ["docs/README.md absent"];
  const indexed = new Set(links(readFileSync(indexPath, "utf8")).map((path) => resolve(root, "docs", path)));
  for (const target of indexed) {
    if (!existsSync(target)) errors.push(`lien cassé dans docs/README.md : ${target.slice(root.length + 1)}`);
  }
  const required = [join(root, "docs/ARCHITECTURE.md"), join(root, "docs/adr/README.md")];
  for (const dir of ["docs/agents", "docs/features"]) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const file of readdirSync(abs).filter((name) => name.endsWith(".md"))) required.push(join(abs, file));
  }
  for (const target of required) {
    if (!indexed.has(target)) errors.push(`doc non indexé dans docs/README.md : ${target.slice(root.length + 1)}`);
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
  return errors;
};

const main = () => {
  const root = resolve(process.argv[2] ?? process.cwd());
  const errors = checkDocsIndex(root);
  if (errors.length > 0) {
    for (const error of errors) console.error(`docs-index : ${error}`);
    process.exit(1);
  }
  console.log("docs-index : OK");
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
