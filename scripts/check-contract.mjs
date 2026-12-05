#!/usr/bin/env node
import { resolve } from "node:path";
import { CAPABILITIES_FILE, validateProjectContract } from "../harness/capabilities.ts";
import { POOL_CONCURRENCY } from "../harness/pool.ts";

const USAGE = "usage : scripts/check-contract.mjs <chemin-du-depot> [--json]";

const failUsage = (message) => {
  if (message) console.error(`FAIL check-contract : ${message}`);
  console.error(USAGE);
  process.exit(1);
};

const args = process.argv.slice(2);
let rawTarget;
let json = false;

for (const arg of args) {
  if (arg === "-h" || arg === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  if (arg === "--json") {
    json = true;
    continue;
  }
  if (arg.startsWith("-")) failUsage(`option inconnue : ${arg}`);
  if (rawTarget !== undefined) failUsage(`argument inattendu : ${arg}`);
  rawTarget = arg.trim();
}

if (!rawTarget) failUsage();
const target = resolve(rawTarget);
try {
  const res = await validateProjectContract(target);
  // Le pool `ticket-to-pr` est commun à tous les projets : un projet ne peut pas réclamer plus de
  // places que le plafond du harnais (le dispatch ne les obtiendrait jamais et resterait bloqué).
  const wip = res.capabilities?.dispatch?.wip;
  if (wip !== undefined && wip > POOL_CONCURRENCY) {
    res.errors.push(`harness.json : dispatch.wip ${wip} > POOL_CONCURRENCY ${POOL_CONCURRENCY} (plafond du pool, tous projets)`);
    res.ok = false;
  }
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
