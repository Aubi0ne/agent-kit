#!/usr/bin/env node
import { resolve } from "node:path";
import { CAPABILITIES_FILE, validateProjectContract } from "../harness/capabilities.ts";

const rawTarget = process.argv[2]?.trim();
if (!rawTarget) {
  console.error("usage : scripts/check-contract.mjs <chemin-du-depot>");
  process.exit(1);
}
const target = resolve(rawTarget);
try {
  const res = await validateProjectContract(target);
  for (const e of res.errors) console.error(`FAIL contract : ${e}`);
  if (res.ok) {
    const mode = res.source === "défauts" ? "défauts" : CAPABILITIES_FILE;
    console.log(`ok   contract : ${target} (${mode})`);
  }
  process.exit(res.ok ? 0 : 1);
} catch (error) {
  console.error(`FAIL contract : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
