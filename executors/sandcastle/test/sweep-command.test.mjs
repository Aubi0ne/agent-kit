import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const SWEEP = join(HERE, "../sweep.mjs");
const scratch = mkdtempSync(join(tmpdir(), "executor-sweep-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const run = (root, olderThan = "7d") =>
  spawnSync(process.execPath, [SWEEP, "--root", root, "--older-than", olderThan], { encoding: "utf8" });

test("sweep : la commande supprime les runs marqués anciens et rend du JSON", () => {
  const root = join(scratch, "runs");
  mkdirSync(root, { recursive: true });
  const day = 24 * 60 * 60 * 1000;
  for (const [name, age] of [
    ["vieux", 8 * day],
    ["recent", 1 * day],
  ]) {
    const dir = join(root, name);
    mkdirSync(join(dir, "clone"), { recursive: true });
    writeFileSync(
      join(dir, ".agent-kit-run.json"),
      JSON.stringify({ runId: name, status: "failed", createdAt: new Date(Date.now() - age).toISOString() }),
    );
  }
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout.trim());
  assert.deepEqual(report.removed, ["vieux"]);
  assert.equal(existsSync(join(root, "vieux")), false);
  assert.equal(existsSync(join(root, "recent")), true);
});

test("sweep : un âge invalide échoue sans rien supprimer", () => {
  const root = join(scratch, "invalid");
  mkdirSync(join(root, "garde"), { recursive: true });
  writeFileSync(join(root, "garde", ".agent-kit-run.json"), JSON.stringify({ runId: "garde" }));
  const result = run(root, "sept jours");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /âge invalide/);
  assert.equal(existsSync(join(root, "garde")), true);
});

test("sweep : sans argument, la commande explique son usage", () => {
  const result = spawnSync(process.execPath, [SWEEP], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--root/);
});
