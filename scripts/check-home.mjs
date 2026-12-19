#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateHome } from "../harness/core.ts";
import { findSnapshotRoot, modelsSnapshotErrors } from "./check-models-snapshot.mjs";

const target = process.argv[2] || process.env.AGENT_HOME;
const fileName = process.argv[3];
if (!target) {
  console.error("usage : scripts/check-home.mjs <chemin-du-home> [fichier-projets]");
  process.exit(1);
}
const res = validateHome(target, fileName);
const errors = [...res.errors];

// #316 : le checkout n'est pas le harness réellement servi. Si `$T3CODE_WORKFLOWS`
// (défaut `~/.t3/workflows`) pointe vers un snapshot distinct de ce checkout, `models.json`
// est aussi relu par le `harness/models.ts` de ce snapshot et tout écart est refusé.
const kitRoot = resolve(dirname(realpathSync(fileURLToPath(import.meta.url))), "..");
const workflowsDir = process.env.T3CODE_WORKFLOWS?.trim() || join(homedir(), ".t3", "workflows");
const snapshotRoot = findSnapshotRoot(workflowsDir);
if (snapshotRoot !== null && realpathSync(snapshotRoot) !== realpathSync(kitRoot)) {
  errors.push(...(await modelsSnapshotErrors(res.home, snapshotRoot, kitRoot, "snapshot déployé")));
}
const ok = errors.length === 0;
for (const w of res.warnings) console.error(`WARN home : ${w}`);
for (const e of errors) console.error(`FAIL home : ${e}`);
if (ok) {
  const cap = res.machine?.maxRuns === undefined ? "" : `, plafond machine ${res.machine.maxRuns}`;
  console.log(`ok   home : ${res.home} (schéma v${res.schemaVersion ?? "legacy"}, ${res.projects.length} projet(s)${cap})`);
}
process.exit(ok ? 0 : 1);
