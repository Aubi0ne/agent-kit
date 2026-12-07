/**
 * `just check-executor` rend le code réservé 69 (EX_UNAVAILABLE) quand Sandcastle manque, jamais 1 :
 * une panne d'environnement n'est pas un défaut du code à corriger (ticket #181, ADR 0023).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const KIT = join(ROOT, "../..");

test("check-executor : node_modules retiré (Sandcastle absent) → code 69, prérequis d'environnement", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ak-check-executor-env-"));
  try {
    mkdirSync(join(scratch, "executors/sandcastle"), { recursive: true });
    cpSync(join(ROOT, "scripts"), join(scratch, "executors/sandcastle/scripts"), { recursive: true });
    cpSync(join(ROOT, "lib"), join(scratch, "executors/sandcastle/lib"), { recursive: true });
    mkdirSync(join(scratch, "harness"), { recursive: true });
    cpSync(join(KIT, "harness/sandbox.ts"), join(scratch, "harness/sandbox.ts"));
    cpSync(join(KIT, "harness/exit-codes.ts"), join(scratch, "harness/exit-codes.ts"));
    const run = spawnSync(process.execPath, [join(scratch, "executors/sandcastle/scripts/check-executor.mjs")], {
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, AGENT_KIT_CAGE: "1" },
    });
    assert.equal(run.status, 69, run.stderr);
    assert.match(run.stderr, /Sandcastle absent/);
    assert.match(run.stderr, /prérequis d'environnement absent/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("check-cage : AGENT_KIT_CAGE=1 ne saute aucun contrôle (Docker absent → code 69)", () => {
  const run = spawnSync(process.execPath, [join(KIT, "harness/check-cage.ts")], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, PATH: "", AGENT_KIT_CAGE: "1" },
  });
  assert.equal(run.status, 69, run.stderr);
  assert.match(run.stderr, /prérequis d'environnement absent : Docker/);
});
