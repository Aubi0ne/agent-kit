#!/usr/bin/env node
// Blast radius du kit : même modèle que le Socle, sans copie.
// `core.blastRadius` lance ce script avec `<base> --json` ; templates/project-base/scripts/risk.mjs
// reste la source unique.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = join(dirname(fileURLToPath(import.meta.url)), "../templates/project-base/scripts/risk.mjs");
const result = spawnSync(process.execPath, [target, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? (result.error ? 2 : 1));
