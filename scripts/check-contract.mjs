#!/usr/bin/env node
import { resolve } from "node:path";
import { CAPABILITIES_FILE, validateProjectContract } from "../harness/capabilities.ts";

const args = process.argv.slice(2);
const json = args.includes("--json");
const rawTarget = args.find((arg) => arg !== "--json")?.trim();
if (!rawTarget) {
  console.error("usage : scripts/check-contract.mjs <chemin-du-depot> [--json]");
  process.exit(1);
}
const target = resolve(rawTarget);
try {
  const res = await validateProjectContract(target);
  if (json) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    for (const w of res.warnings) console.error(`WARN contract : ${w}`);
    for (const e of res.errors) console.error(`FAIL contract : ${e}`);
    if (res.ok) {
      const mode = res.source === "défauts" ? "défauts" : CAPABILITIES_FILE;
      console.log(`ok   contract : ${target} (${mode})`);
    }
  }
  process.exit(res.ok ? 0 : 1);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (json) {
    console.log(JSON.stringify({ ok: false, source: target, errors: [message], warnings: [] }, null, 2));
  } else {
    console.error(`FAIL contract : ${message}`);
  }
  process.exit(1);
}
