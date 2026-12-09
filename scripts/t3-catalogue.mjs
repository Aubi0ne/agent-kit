#!/usr/bin/env node
// Génère le catalogue T3 hors-ligne (harness/t3-catalogue.json) depuis une ou plusieurs réponses
// capacités T3. Fusionner plusieurs réponses quand T3 en omet (champ
// `omittedModels`) : relancer la recherche sur un préfixe puis passer chaque fichier en --from.
// Usage : t3-catalogue.mjs [--from <fichier>]... [--out <fichier>] [--check]
//   --from   réponse JSON de capacités T3 (répétable ; défaut : stdin)
//   --out    manifeste à écrire (défaut : harness/t3-catalogue.json du kit)
//   --check  échoue si le manifeste sur disque diffère de la génération, sans écrire
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { T3_CATALOGUE_FILE, buildT3Catalogue } from "../harness/catalogue.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const usage = (message) => {
  console.error(`t3-catalogue : ${message}`);
  console.error("usage : t3-catalogue.mjs [--from <fichier>]... [--out <fichier>] [--check]");
  process.exit(2);
};

const args = process.argv.slice(2);
const inputs = [];
let output = resolve(scriptDir, "..", "harness", T3_CATALOGUE_FILE);
let check = false;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === "--check") check = true;
  else if (arg === "--from") {
    const value = args[index + 1];
    if (value === undefined || value.startsWith("-")) usage("--from attend un fichier");
    inputs.push(value);
    index += 1;
  } else if (arg.startsWith("--from=")) {
    const value = arg.slice("--from=".length);
    if (value.length === 0) usage("--from attend un fichier");
    inputs.push(value);
  } else if (arg === "--out") {
    const value = args[index + 1];
    if (value === undefined || value.startsWith("-")) usage("--out attend un fichier");
    output = isAbsolute(value) ? value : resolve(value);
    index += 1;
  } else if (arg.startsWith("--out=")) {
    const value = arg.slice("--out=".length);
    if (value.length === 0) usage("--out attend un fichier");
    output = isAbsolute(value) ? value : resolve(value);
  } else if (arg === "--help" || arg === "-h") {
    usage("aide");
  } else {
    usage(`option inconnue : ${arg}`);
  }
}

const readPayloads = () => {
  if (inputs.length === 0) {
    const raw = readFileSync(0, "utf8");
    if (raw.trim().length === 0) usage("aucune réponse de capacités T3 sur stdin");
    return [JSON.parse(raw)];
  }
  const payloads = [];
  for (const input of inputs) {
    if (!existsSync(input)) usage(`fichier introuvable : ${input}`);
    const parsed = JSON.parse(readFileSync(input, "utf8"));
    if (Array.isArray(parsed)) payloads.push(...parsed);
    else payloads.push(parsed);
  }
  return payloads;
};

let payloads;
try {
  payloads = readPayloads();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`t3-catalogue : JSON illisible : ${message}`);
  process.exit(1);
}

for (const payload of payloads) {
  if (typeof payload !== "object" || payload === null || !Array.isArray(payload.providers)) continue;
  for (const provider of payload.providers) {
    if (typeof provider !== "object" || provider === null) continue;
    if (typeof provider.omittedModels === "number" && provider.omittedModels > 0) {
      console.error(
        `attention : ${String(provider.providerInstanceId ?? "?")} omet ${provider.omittedModels} modèle(s) dans cette réponse ; ajouter une réponse --from avec search pour compléter le catalogue`,
      );
    }
  }
}

const built = buildT3Catalogue(payloads);
if (!built.ok || built.catalogue === undefined) {
  console.error(built.errors.join("\n"));
  process.exit(1);
}

const content = `${JSON.stringify(built.catalogue, null, 2)}\n`;
if (check) {
  if (!existsSync(output)) {
    console.error(`manifeste absent : ${output} ; lancer sans --check`);
    process.exit(1);
  }
  if (readFileSync(output, "utf8") !== content) {
    console.error(`${output} désynchronisé des capacités T3 : le régénérer sans --check`);
    process.exit(1);
  }
  const providers = Object.keys(built.catalogue.providers).length;
  const models = Object.values(built.catalogue.providers).reduce((total, list) => total + list.length, 0);
  console.log(`${output} : catalogue à jour (${providers} provider(s), ${models} modèle(s))`);
  process.exit(0);
}
writeFileSync(output, content);
console.log(`${output} : catalogue généré depuis les capacités T3`);
