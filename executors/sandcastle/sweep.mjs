#!/usr/bin/env node
/**
 * `sweep --older-than 7d` (ADR 0019, AC-7) : supprime les clones de runs marqués plus vieux que
 * la durée donnée. Appelé par une tâche planifiée du Home, sur un dossier dédié aux runs.
 * N'utilise ni Docker ni Sandcastle.
 */
import { sweepRuns } from "./lib/lifecycle.mjs";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const root = option("--root") ?? process.env.AGENT_KIT_RUNS;
const olderThan = option("--older-than");

if (root === undefined || olderThan === undefined) {
  console.error("usage : sweep.mjs --root <dossier des runs> --older-than 7d");
  process.exit(2);
}

try {
  const removed = sweepRuns({ root, olderThan });
  console.log(JSON.stringify({ root, olderThan, removed }));
} catch (error) {
  console.error(`sweep : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
