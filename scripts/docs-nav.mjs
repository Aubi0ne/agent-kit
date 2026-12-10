#!/usr/bin/env node
// Index généré des docs vivants (docs/README.md) depuis le manifeste de navigation (docs/nav.json).
// Usage : docs-nav.mjs [racine] [--check]
//   --check : échoue si l'index a dérivé, sans écrire.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const NAV_PATH = "docs/nav.json";
export const INDEX_PATH = "docs/README.md";

const isText = (value) => typeof value === "string" && value.trim() !== "";

export const readNav = (root) => {
  const file = join(root, NAV_PATH);
  if (!existsSync(file)) throw new Error(`${NAV_PATH} absent`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${NAV_PATH} illisible (JSON invalide)`);
  }
};

/** Entrées feuilles du manifeste, sous-groupes aplatis. */
export const navEntries = (nav) => {
  const entries = [];
  const walk = (list) => {
    for (const entry of list ?? []) {
      if (isText(entry?.path)) entries.push(entry);
      if (Array.isArray(entry?.entries)) walk(entry.entries);
    }
  };
  for (const section of nav?.sections ?? []) walk(section?.entries);
  return entries;
};

/** Schéma du manifeste : sections, entrées (chemin + libellé ou sous-groupe), url externe https. */
export const validateNav = (nav) => {
  if (nav === null || typeof nav !== "object" || Array.isArray(nav)) return ["manifeste invalide : objet attendu"];
  const errors = [];
  if (!Array.isArray(nav.sections) || nav.sections.length === 0) {
    errors.push("manifeste invalide : sections absentes");
  }
  const checkPath = (path, where) => {
    if (!isText(path)) errors.push(`${where} : chemin absent`);
    else if (path.startsWith("/") || path.split("/").includes("..")) {
      errors.push(`${where} : chemin non relatif au dépôt (${path})`);
    }
  };
  const walk = (entries, where) => {
    if (!Array.isArray(entries)) {
      errors.push(`${where} : entries absentes`);
      return;
    }
    entries.forEach((entry, index) => {
      const at = `${where}[${index}]`;
      if (!isText(entry?.label)) errors.push(`${at} : libellé absent`);
      if (Array.isArray(entry?.entries)) {
        if (entry.path !== undefined || entry.url !== undefined) {
          errors.push(`${at} : sous-groupe avec chemin ou url`);
        }
        walk(entry.entries, `${at}.entries`);
        return;
      }
      checkPath(entry?.path, at);
      if (entry?.url !== undefined && !/^https:\/\/\S+$/.test(entry.url)) {
        errors.push(`${at} : url externe non https`);
      }
    });
  };
  for (const [index, section] of (Array.isArray(nav.sections) ? nav.sections.entries() : [])) {
    if (!isText(section?.title)) errors.push(`sections[${index}] : titre absent`);
    walk(section?.entries, `sections[${index}].entries`);
  }
  for (const key of ["subIndexes", "archives"]) {
    const list = nav[key] ?? [];
    if (!Array.isArray(list)) {
      errors.push(`manifeste : ${key} doit être une liste`);
      continue;
    }
    list.forEach((path, index) => checkPath(path, `${key}[${index}]`));
  }
  return errors;
};

const link = (entry) => `[${entry.label}](${entry.url ?? posix.relative("docs", entry.path)})`;

/** Rendu Markdown de l'index : sections peuplées, sous-groupes en `###`, archives en pied. */
export const renderIndex = (nav) => {
  const lines = [
    "# Documentation",
    "",
    "Index généré par `just docs-index` depuis `docs/nav.json` ; ne pas éditer à la main. Les specs, spikes et research sont des archives datées ; les ADR ont leur index généré.",
  ];
  for (const section of nav.sections) {
    const entries = section.entries ?? [];
    if (entries.length === 0) continue;
    lines.push("", `## ${section.title}`);
    for (const entry of entries) {
      if (Array.isArray(entry.entries)) {
        if (entry.entries.length === 0) continue;
        lines.push("", `### ${entry.label}`);
        for (const child of entry.entries) lines.push(`- ${link(child)}`);
      } else {
        lines.push(`- ${link(entry)}`);
      }
    }
  }
  const archives = nav.archives ?? [];
  if (archives.length > 0) {
    const links = archives.map((path) => {
      const relative = posix.relative("docs", path);
      return `[${posix.basename(path)}/](${relative}/)`;
    });
    lines.push("", `Archives datées : ${links.join(" · ")}`);
  }
  return `${lines.join("\n")}\n`;
};

const main = () => {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const root = resolve(args.find((arg) => !arg.startsWith("-")) ?? process.cwd());
  let nav;
  try {
    nav = readNav(root);
  } catch (error) {
    console.error(`docs-nav : ${error.message}`);
    process.exit(1);
  }
  const errors = validateNav(nav);
  if (errors.length > 0) {
    for (const error of errors) console.error(`docs-nav : ${error}`);
    process.exit(1);
  }
  const expected = renderIndex(nav);
  const target = join(root, INDEX_PATH);
  if (check) {
    const actual = existsSync(target) ? readFileSync(target, "utf8") : "";
    if (actual !== expected) {
      console.error("docs-nav : docs/README.md désynchronisé ; lancer just docs-index.");
      process.exit(1);
    }
    return;
  }
  writeFileSync(target, expected);
  console.log(`docs-nav : ${INDEX_PATH} écrit depuis ${NAV_PATH}`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
