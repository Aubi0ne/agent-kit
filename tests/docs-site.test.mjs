import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const kit = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(kit, "scripts/docs-site.mjs");

const write = (root, path, text) => {
  const abs = join(root, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "docs-site-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "test"], { cwd: root });
  write(root, "README.md", "# Kit\n");
  write(
    root,
    "docs/README.md",
    "# Documentation\n\n## Comprendre\n\n- [Architecture](ARCHITECTURE.md)\n\n## Contrats agents\n\n- [workflows](agents/workflows.md)\n",
  );
  write(root, "docs/ARCHITECTURE.md", "# Architecture\n");
  write(root, "docs/agents/workflows.md", "# Workflows\n");
  write(root, "site/index.html", "<!doctype html><title>test</title>\n");
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["commit", "-qm", "init"], { cwd: root });
  write(root, ".scratch/secret.md", "secret\n");
  write(root, "node_modules/x/index.js", "x\n");
  return root;
};

test("le site est une archive filtrée avec une sidebar générée", () => {
  const root = fixture();
  const out = join(root, "dist");
  try {
    const result = spawnSync(process.execPath, [script, "--root", root, "--out", out], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(out, "index.html")));
    assert.ok(existsSync(join(out, "_sidebar.md")));
    assert.ok(existsSync(join(out, "docs/ARCHITECTURE.md")));
    assert.ok(!existsSync(join(out, ".git")));
    assert.ok(!existsSync(join(out, ".scratch")));
    assert.ok(!existsSync(join(out, "node_modules")));
    const sidebar = readFileSync(join(out, "_sidebar.md"), "utf8");
    assert.match(sidebar, /docs\/ARCHITECTURE\.md/);
    assert.match(sidebar, /docs\/agents\/workflows\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--check passe sur la fixture", () => {
  const root = fixture();
  try {
    const result = spawnSync(process.execPath, [script, "--root", root, "--check"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
