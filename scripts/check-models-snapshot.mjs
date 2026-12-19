#!/usr/bin/env node
// Valide `models.json` d'un Home contre le `harness/models.ts` d'un snapshot du kit (#316).
//
// Le checkout du kit et le snapshot réellement servi par T3 (`~/.t3/workflows` →
// `~/.t3/workflow-releases/<sha>`) peuvent diverger : le premier accepte un rôle que le second
// ignore encore (incident du 2026-12-10, faux vert de `check-home`). Ce module relit donc le
// `models.json` avec le parseur du snapshot visé — déployé pour `check-home`, candidat pour
// `sync-workflows` — et refuse explicitement tout écart avec le checkout, dans les deux sens :
// un rôle (ou une version, une clé) connu d'un seul côté est un écart, jamais un `ok`.
//
// Usage CLI : check-models-snapshot.mjs <dossier-home> <racine-snapshot>
// (utilisé par `sync-workflows` contre le candidat). `models.json` n'est jamais copié dans le
// snapshot : il reste une donnée du Home.
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const expandUser = (value) => (value.startsWith("~/") ? join(homedir(), value.slice(2)) : value);

const samePath = (a, b) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
};

/**
 * Racine du snapshot servi derrière un dossier de workflows (`$T3CODE_WORKFLOWS`), ou `null`
 * quand rien ne pointe vers un snapshot portant `harness/models.ts`. Le dossier servi contient
 * des liens `*.ts` vers `<snapshot>/.t3/workflows/` ; le dossier visé peut aussi être ce dossier
 * lui-même, son `.t3/` ou la racine du snapshot.
 */
export const findSnapshotRoot = (workflowsDir) => {
  if (!workflowsDir) return null;
  const dir = expandUser(workflowsDir);
  if (!existsSync(dir)) return null;
  let realDir;
  try {
    realDir = realpathSync(dir);
    if (!statSync(realDir).isDirectory()) return null;
  } catch {
    return null;
  }
  const roots = [];
  const pushRoot = (root) => {
    if (existsSync(join(root, "harness/models.ts")) && !roots.includes(root)) roots.push(root);
  };
  // Le dossier visé peut être la racine du snapshot, son `.t3/`, ou son `.t3/workflows/`.
  pushRoot(realDir);
  pushRoot(resolve(realDir, ".."));
  pushRoot(resolve(realDir, "..", ".."));
  for (const name of readdirSync(realDir).sort()) {
    if (!name.endsWith(".ts")) continue;
    try {
      pushRoot(resolve(dirname(realpathSync(join(realDir, name))), "..", ".."));
    } catch {
      // Lien mort : il ne prouve aucun snapshot, on passe au suivant.
    }
  }
  return roots[0] ?? null;
};

const validateAgainstModelsTs = async (homeDir, modelsTs) => {
  let parsed;
  try {
    const mod = await import(pathToFileURL(modelsTs).href);
    if (typeof mod.readModelsConfig !== "function") {
      return { ok: false, errors: [`harness/models.ts sans readModelsConfig : ${modelsTs}`] };
    }
    parsed = mod.readModelsConfig(homeDir);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`harness/models.ts illisible (${modelsTs}) : ${message}`] };
  }
  return { ok: parsed.ok === true, errors: [...(parsed.errors ?? [])] };
};

/**
 * Erreurs explicites d'écart entre le snapshot visé et le checkout, ou `[]` quand les deux
 * parseurs acceptent le `models.json` du Home. `label` nomme le snapshot dans les messages
 * (« snapshot déployé » pour `check-home`, « snapshot candidat » pour `sync-workflows`).
 */
export const modelsSnapshotErrors = async (homeDir, snapshotRoot, checkoutRoot = null, label = "snapshot") => {
  const snapshot = resolve(expandUser(snapshotRoot));
  const checkout = checkoutRoot === null ? null : resolve(expandUser(checkoutRoot));
  if (checkout !== null && samePath(snapshot, checkout)) return [];
  const target = checkout === null ? "" : ` alors que le checkout est ${checkout}`;
  const snapshotCheck = await validateAgainstModelsTs(homeDir, join(snapshot, "harness/models.ts"));
  if (!snapshotCheck.ok) {
    return [
      `écart avec le ${label} (${snapshot})${target} : models.json refusé par harness/models.ts du ${label} : ${snapshotCheck.errors.join(" ; ")} — corriger models.json ou aligner le kit déployé sur le checkout`,
    ];
  }
  if (checkout === null) return [];
  const checkoutCheck = await validateAgainstModelsTs(homeDir, join(checkout, "harness/models.ts"));
  if (!checkoutCheck.ok) {
    return [
      `écart avec le ${label} (${snapshot}) : models.json accepté par harness/models.ts du ${label} mais refusé par celui du checkout (${checkout}) : ${checkoutCheck.errors.join(" ; ")} — aligner le checkout (kit_ref) sur le snapshot ou corriger models.json`,
    ];
  }
  return [];
};

const invoked = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (invoked === import.meta.url) {
  const [home, snapshot] = process.argv.slice(2);
  if (!home || !snapshot || process.argv.length > 4) {
    console.error("usage : scripts/check-models-snapshot.mjs <dossier-home> <racine-snapshot>");
    process.exit(2);
  }
  const homeDir = resolve(expandUser(home));
  const errors = await modelsSnapshotErrors(homeDir, resolve(expandUser(snapshot)), null, "snapshot candidat");
  for (const error of errors) console.error(`FAIL models : ${error}`);
  if (errors.length > 0) process.exit(1);
  console.log(`ok   models : models.json accepté par harness/models.ts du snapshot candidat (${resolve(expandUser(snapshot))})`);
}
