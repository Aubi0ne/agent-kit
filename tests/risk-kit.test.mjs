import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const kit = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(kit, "scripts/risk.mjs");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const write = (cwd, path, text) => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), "risk-kit-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "test");
  write(dir, "README.md", "init\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
  return dir;
};
const commit = (dir, path, text) => {
  write(dir, path, text);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", path);
};
const risk = (dir) => {
  const out = spawnSync(process.execPath, [script, "HEAD~1", "--json"], { cwd: dir, encoding: "utf8" });
  return { code: out.status, json: JSON.parse(out.stdout) };
};

test("le wrapper classe un diff docs-only en low", () => {
  const dir = repo();
  try {
    commit(dir, "docs/a.md", "doc\n");
    const result = risk(dir);
    assert.equal(result.code, 0);
    assert.equal(result.json.risk, "low");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("le wrapper classe un diff harness en high", () => {
  const dir = repo();
  try {
    commit(dir, "harness/a.ts", "export const a = 1;\n");
    const result = risk(dir);
    assert.equal(result.code, 0);
    assert.equal(result.json.risk, "high");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
