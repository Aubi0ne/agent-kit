#!/usr/bin/env node
// Génère la matrice de délégation et de modèles (models.json -> global/AGENTS.md).
// Usage : render-models.mjs [home] [--target <fichier>] [--check] [--stdout]
//   home     racine du Home Repo (défaut : AGENT_HOME, sinon le dossier courant)
//   --target fichier à mettre à jour, relatif au home (défaut : global/AGENTS.md)
//   --check  échoue si le bloc généré a dérivé, sans écrire
//   --stdout imprime le rendu, sans toucher au fichier
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { MODELS_FILE, MODELS_VERSION, readModelsConfig, renderModelsMarkdown } from "../harness/models.ts";

const START = "<!-- models:start -->";
const END = "<!-- models:end -->";

const usage = (message) => {
  console.error(`render-models : ${message}`);
  console.error("usage : render-models.mjs [home] [--target <fichier>] [--check] [--stdout]");
  process.exit(2);
};

const args = process.argv.slice(2);
let home;
let target = "global/AGENTS.md";
let check = false;
let stdout = false;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === "--check") check = true;
  else if (arg === "--stdout") stdout = true;
  else if (arg === "--target") {
    const value = args[index + 1];
    if (value === undefined || value.startsWith("-")) usage("--target attend un fichier");
    target = value;
    index += 1;
  } else if (arg.startsWith("--target=")) {
    target = arg.slice("--target=".length);
    if (target.length === 0) usage("--target attend un fichier");
  } else if (arg.startsWith("-")) usage(`option inconnue : ${arg}`);
  else if (home === undefined) home = arg;
  else usage(`argument en trop : ${arg}`);
}

const homeDir = resolve(home ?? process.env.AGENT_HOME ?? process.cwd());
const checkResult = readModelsConfig(homeDir);
if (!checkResult.ok) {
  console.error(checkResult.errors.join("\n"));
  process.exit(1);
}
if (checkResult.config === undefined) {
  console.error(`${MODELS_FILE} absent dans ${homeDir} : rien à rendre`);
  process.exit(1);
}
const markdown = renderModelsMarkdown(checkResult.config);
if (stdout) {
  process.stdout.write(`${markdown}\n`);
  process.exit(0);
}

const file = isAbsolute(target) ? target : join(homeDir, target);
if (!existsSync(file)) {
  console.error(`fichier cible absent : ${file}`);
  process.exit(1);
}
const document = readFileSync(file, "utf8");
const start = document.indexOf(START);
const end = start < 0 ? -1 : document.indexOf(END, start + START.length);
if (start < 0 || end < 0) {
  console.error(`${file} : marqueurs ${START} … ${END} absents`);
  process.exit(1);
}
const block = `${START}\n${markdown}\n${END}`;
const next = `${document.slice(0, start)}${block}${document.slice(end + END.length)}`;
if (check) {
  if (next !== document) {
    console.error(`${file} désynchronisé de ${MODELS_FILE} : lancer le rendu sans --check (just models <home>)`);
    process.exit(1);
  }
  console.log(`${file} : matrice à jour (models.json v${checkResult.config.version}, kit v${MODELS_VERSION})`);
  process.exit(0);
}
writeFileSync(file, next);
console.log(`${file} : matrice générée depuis ${MODELS_FILE} (v${checkResult.config.version})`);
