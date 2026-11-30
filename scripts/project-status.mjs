#!/usr/bin/env node
import { evaluateProjectStatus, formatProjectStatus } from "../harness/status.ts";

const USAGE = "usage : scripts/project-status.mjs <nom-ou-chemin> [--home <chemin>] [--fast] [--json]";

const failUsage = (message) => {
  if (message) console.error(`FAIL project-status : ${message}`);
  console.error(USAGE);
  process.exit(1);
};

const args = process.argv.slice(2);
let target;
let home;
let fast = false;
let json = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "-h" || arg === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  if (arg === "--fast") {
    fast = true;
    continue;
  }
  if (arg === "--json") {
    json = true;
    continue;
  }
  if (arg === "--home") {
    const value = args[i + 1];
    if (value === undefined || value.trim() === "" || value.startsWith("-")) {
      failUsage("--home exige un chemin");
    }
    home = value;
    i++;
    continue;
  }
  if (arg.startsWith("--home=")) {
    const value = arg.slice("--home=".length);
    if (value.trim() === "") failUsage("--home exige un chemin");
    home = value;
    continue;
  }
  if (arg.startsWith("-")) {
    failUsage(`option inconnue : ${arg}`);
  }
  if (target !== undefined) {
    failUsage(`argument inattendu : ${arg}`);
  }
  target = arg;
}

if (!target || target.trim() === "") failUsage();

try {
  const status = await evaluateProjectStatus(target, {
    ...(home === undefined ? {} : { home }),
    fast,
    cwd: process.cwd(),
  });
  console.log(json ? JSON.stringify(status, null, 2) : formatProjectStatus(status));
  process.exit(status.ok ? 0 : 1);
} catch (error) {
  console.error(`FAIL project-status : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
