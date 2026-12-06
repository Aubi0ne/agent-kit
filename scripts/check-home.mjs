#!/usr/bin/env node
import { validateHome } from "../harness/core.ts";

const target = process.argv[2] || process.env.AGENT_HOME;
const fileName = process.argv[3];
if (!target) {
  console.error("usage : scripts/check-home.mjs <chemin-du-home> [fichier-projets]");
  process.exit(1);
}
const res = validateHome(target, fileName);
for (const w of res.warnings) console.error(`WARN home : ${w}`);
for (const e of res.errors) console.error(`FAIL home : ${e}`);
if (res.ok) {
  const cap = res.machine?.maxRuns === undefined ? "" : `, plafond machine ${res.machine.maxRuns}`;
  console.log(`ok   home : ${res.home} (schéma v${res.schemaVersion ?? "legacy"}, ${res.projects.length} projet(s)${cap})`);
}
process.exit(res.ok ? 0 : 1);
